// Domains: a center node and its member nodes (CONTEXT.md, Domain). A node's
// series are the subjects named in its article's "Part of a series on" sidebars;
// a member whose series leave out the domain's center is a boundary node.

import { randomUUID } from 'node:crypto'
import { and, eq } from 'drizzle-orm'
import type { Domain } from '../shared/types.ts'
import { displayTitle } from './articleLinks.ts'
import { db } from './db.ts'
import { articles, domainMembers, domains, nodes } from './schema.ts'
import { normalizeTitle } from './wikipedia.ts'

// Display titles linked from each sidebar's title cell, e.g. ["Classical mechanics"]
// for Work (physics). Wikipedia renders the series sidebar as a table whose
// <th class="sidebar-title"> (or "sidebar-title-with-pretitle") links the subject.
export function articleSeries(html: string): Array<string> {
  const out: Array<string> = []
  for (const [, cell] of html.matchAll(/<th class="sidebar-title[^"]*"[^>]*>([\s\S]*?)<\/th>/g)) {
    const href = /href="\.\/([^"#?]+)"/.exec(cell)?.[1]
    if (!href || href.startsWith('File:')) { continue }
    const title = displayTitle(decodeURIComponent(href))
    if (!out.includes(title)) { out.push(title) }
  }
  return out
}

const seriesCache = new Map<string, { fetchedAt: string; series: Array<string> }>()

// Series of a cached article. Empty when the article is not cached or has no sidebar.
function seriesOf(articleTitle: string | null): Array<string> {
  if (!articleTitle) { return [] }
  const title = normalizeTitle(articleTitle)
  const row = db
    .select({ html: articles.html, fetchedAt: articles.fetchedAt })
    .from(articles)
    .where(eq(articles.title, title))
    .get()
  if (!row) { return [] }
  const hit = seriesCache.get(title)
  if (hit?.fetchedAt === row.fetchedAt) { return hit.series }
  const series = articleSeries(row.html)
  seriesCache.set(title, { fetchedAt: row.fetchedAt, series })
  return series
}

export function listDomains(): Array<Domain> {
  const allNodes = new Map(
    db
      .select()
      .from(nodes)
      .all()
      .map((n) => [n.id, n]),
  )
  const members = db.select().from(domainMembers).all()
  return db
    .select()
    .from(domains)
    .all()
    .flatMap((d) => {
      const center = allNodes.get(d.centerNodeId)
      if (!center) { return [] }
      const name = center.articleTitle ? displayTitle(center.articleTitle) : center.term
      const memberIds = members.filter((m) => m.domainId === d.id).map((m) => m.nodeId)
      const boundary: Record<string, Array<string>> = {}
      for (const id of memberIds) {
        if (id === center.id) { continue }
        const series = seriesOf(allNodes.get(id)?.articleTitle ?? null)
        if (series.length && !series.includes(name)) { boundary[id] = series }
      }
      return [{ id: d.id, centerId: center.id, name, memberIds, boundary }]
    })
}

// The center plus every node whose article is part of the center's series.
// Returns null when the center node does not exist or is already a domain's center.
export function createDomain(centerId: string): Domain | null {
  const center = db.select().from(nodes).where(eq(nodes.id, centerId)).get()
  if (!center) { return null }
  if (db.select().from(domains).where(eq(domains.centerNodeId, centerId)).get()) { return null }
  const name = center.articleTitle ? displayTitle(center.articleTitle) : center.term
  const id = randomUUID()
  db.transaction((tx) => {
    tx.insert(domains).values({ id, centerNodeId: centerId, createdAt: new Date().toISOString() }).run()
    const joining = tx
      .select()
      .from(nodes)
      .all()
      .filter((n) => n.id === centerId || seriesOf(n.articleTitle).includes(name))
    for (const n of joining) { tx.insert(domainMembers).values({ domainId: id, nodeId: n.id }).run() }
  })
  const created = listDomains().find((d) => d.id === id)
  if (!created) { throw new Error(`Domain ${id} was not found after it was created`) }
  return created
}

export function deleteDomain(id: string) {
  db.delete(domains).where(eq(domains.id, id)).run()
}

export function addMember(domainId: string, nodeId: string) {
  db.insert(domainMembers).values({ domainId, nodeId }).onConflictDoNothing().run()
}

// The center cannot leave its own domain. Returns false when nodeId is the center.
export function removeMember(domainId: string, nodeId: string): boolean {
  const d = db.select().from(domains).where(eq(domains.id, domainId)).get()
  if (d?.centerNodeId === nodeId) { return false }
  db.delete(domainMembers)
    .where(and(eq(domainMembers.domainId, domainId), eq(domainMembers.nodeId, nodeId)))
    .run()
  return true
}

// Domain ids by node id. Nodes in no domain are absent.
export function nodeDomains(): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>()
  for (const m of db.select().from(domainMembers).all()) {
    out.set(m.nodeId, (out.get(m.nodeId) ?? new Set()).add(m.domainId))
  }
  return out
}

// Whether find prerequisites compares two nodes: they share a domain, or either is in none.
export function shareDomain(of: Map<string, Set<string>>, x: string, y: string): boolean {
  const a = of.get(x)
  const b = of.get(y)
  return !a || !b || [...a].some((d) => b.has(d))
}
