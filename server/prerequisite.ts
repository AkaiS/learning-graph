// Prerequisite edges: "A is a prerequisite of B".
// suggestPrerequisites() computes prerequisite edges deterministically from the
// cached articles using lead-sentence definitions, Introduction mentions, and
// reference asymmetry, then breaks cycles and marks transitively implied edges.

import { randomUUID } from 'node:crypto'
import { eq } from 'drizzle-orm'
import { warning } from '@pydantic/logfire-node'
import type { Prerequisite, SourcePassage } from '../shared/types.ts'
import { displayTitle, linkStats } from './articleLinks.ts'
import type { IntroParagraph, IntroTarget } from './articleLinks.ts'
import { articleParagraphs } from './articleText.ts'
import { db } from './db.ts'
import { nodeDomains, shareDomain } from './domains.ts'
import { candidateDirection } from './prerequisiteHeuristic.ts'
import { nodes, prerequisites } from './schema.ts'
import { getArticle, resolveRedirects } from './wikipedia.ts'

type Row = typeof prerequisites.$inferSelect
type NodeRow = typeof nodes.$inferSelect
// A node with a linked article; only these are compared.
type LinkedNode = NodeRow & { articleTitle: string }

// What one node's article says about the other nodes.
interface ArticleFacts {
  node: LinkedNode
  title: string
  revision: number | null
  // Display title (after redirect resolution) -> body link count.
  links: Map<string, number>
  // Display title (after redirect resolution) -> Introduction link count.
  introLinks: Map<string, number>
  // Display title -> first Introduction sentence + paragraph id that links it.
  introTargets: Map<string, IntroTarget>
  introParagraphs: Array<IntroParagraph>
  // Display title -> lead sentence that links it.
  leadLinks: Map<string, string>
  leadSentences: Array<string>
  // Introduction text, lowercased, for counting mentions.
  introText: string
  // Body text, lowercased, for counting mentions.
  text: string
  // Multi-word names of this node, lowercased.
  terms: Array<string>
}

// The two directions' signals for an unordered pair.
interface PairSignals {
  a: ArticleFacts
  b: ArticleFacts
  aId: string
  bId: string
  // References to a in b's article (a is upstream of b), and the reverse.
  refsBToA: number
  refsAToB: number
  // References to a in b's Introduction, and the reverse.
  introBToA: number
  introAToB: number
  // b's lead sentence that mentions a, and the reverse.
  defBToA: string | null
  defAToB: string | null
}

type SuggestResult = { rows: Array<Prerequisite> }
let current: Promise<SuggestResult> | null = null
let next: Promise<SuggestResult> | null = null

// One run at a time. A request during a run gets a single follow-up run, shared by
// every request that arrives before it starts, so a burst of new articles costs
// at most one extra run.
export function schedulePrerequisites(): Promise<SuggestResult> {
  if (!current) {
    current = suggestPrerequisites().finally(() => {
      current = null
    })
    return current
  }
  next ??= current
    .catch(() => undefined)
    .then(() => {
      next = null
      return schedulePrerequisites()
    })
  return next
}

export async function suggestPrerequisites(): Promise<SuggestResult> {
  const loaded = await loadFacts()
  // Filter to nodes still present after awaiting loadFacts(), so a delete mid-load
  // cannot cause a foreign-key error partway through the write loop.
  const live = new Set(db.select({ id: nodes.id }).from(nodes).all().map((n) => n.id))
  const facts = loaded.filter((f) => live.has(f.node.id))

  const domainsOf = nodeDomains()
  const pairs = new Map<string, PairSignals>()
  for (let i = 0; i < facts.length; i++) {
    for (let j = i + 1; j < facts.length; j++) {
      // Only nodes that share a domain are compared (a node in no domain is compared with all).
      if (!shareDomain(domainsOf, facts[i].node.id, facts[j].node.id)) { continue }
      const s = signals(facts[i], facts[j], facts)
      pairs.set(pairKey(s.a.node.id, s.b.node.id), s)
    }
  }

  db.transaction((tx) => {
    const existing = new Map(
      tx
        .select()
        .from(prerequisites)
        .all()
        .map((r) => [r.pairKey, r]),
    )
    for (const [key, s] of pairs) {
      const row = existing.get(key)
      if (row?.userLabel) { continue }
      const dir = candidateDirection(s)
      if (!dir) {
        if (row) { tx.delete(prerequisites).where(eq(prerequisites.id, row.id)).run() }
        continue
      }
      const values = {
        ...directed(s, dir),
        verdict: 'prerequisite' as const,
        status: 'confirmed' as const,
        sources: [
          { title: s.a.node.articleTitle, revision: s.a.revision },
          { title: s.b.node.articleTitle, revision: s.b.revision },
        ],
        model: null,
        judgedAt: null,
      }
      if (row) { tx.update(prerequisites).set(values).where(eq(prerequisites.id, row.id)).run() }
      else {
        tx.insert(prerequisites)
          .values({ id: randomUUID(), pairKey: key, createdAt: new Date().toISOString(), ...values })
          .run()
      }
    }

    settleGraph()
  })
  return { rows: listPrerequisites() }
}

export function listPrerequisites(): Array<Prerequisite> {
  const terms = new Map(
    db
      .select()
      .from(nodes)
      .all()
      .map((n) => [n.id, n.term]),
  )
  return db
    .select()
    .from(prerequisites)
    .all()
    .map((r) => ({
      id: r.id,
      prerequisiteId: r.prerequisiteId,
      dependentId: r.dependentId,
      prerequisiteTerm: terms.get(r.prerequisiteId) ?? '',
      dependentTerm: terms.get(r.dependentId) ?? '',
      refsBToA: r.refsBToA,
      refsAToB: r.refsAToB,
      definitionQuote: r.definitionQuote,
      verdict: r.verdict,
      sourcePassages: r.sourcePassages ?? [],
      status: r.status,
      userLabel: r.userLabel,
      judgedAt: r.judgedAt,
    }))
}

// The user disagrees: 'dismiss' hides the row for good, 'flip' reverses it.
export function labelPrerequisite(id: string, action: 'dismiss' | 'flip'): boolean {
  const row = db.select().from(prerequisites).where(eq(prerequisites.id, id)).get()
  if (!row) { return false }
  const set: Partial<Row> =
    action === 'dismiss'
      ? { status: 'dismissed', userLabel: 'dismissed' }
      : {
          prerequisiteId: row.dependentId,
          dependentId: row.prerequisiteId,
          refsBToA: row.refsAToB,
          refsAToB: row.refsBToA,
          definitionQuote: null,
          sourcePassages: null,
          status: 'confirmed',
          userLabel: 'flipped',
        }
  db.transaction((tx) => {
    tx.update(prerequisites).set(set).where(eq(prerequisites.id, id)).run()
    settleGraph()
  })
  return true
}

// Length of the longest chain of confirmed prerequisites above each node. Nodes
// with no confirmed prerequisite are absent (depth 0). settleGraph keeps the
// confirmed edges acyclic, so the walk ends.
export function prerequisiteDepth(): Map<string, number> {
  const confirmed = db.select().from(prerequisites).where(eq(prerequisites.status, 'confirmed')).all()
  const parents = new Map<string, Array<string>>()
  for (const r of confirmed) { parents.set(r.dependentId, [...(parents.get(r.dependentId) ?? []), r.prerequisiteId]) }
  const depth = new Map<string, number>()
  const visit = (id: string, path: Set<string>): number => {
    const known = depth.get(id)
    if (known !== undefined) { return known }
    if (path.has(id)) { return 0 }
    path.add(id)
    const d = Math.max(0, ...(parents.get(id) ?? []).map((p) => visit(p, path) + 1))
    path.delete(id)
    depth.set(id, d)
    return d
  }
  for (const id of parents.keys()) { visit(id, new Set()) }
  return depth
}

// ---- Facts per article ----

async function loadFacts(): Promise<Array<ArticleFacts>> {
  const out: Array<ArticleFacts> = []
  for (const row of db.select().from(nodes).all()) {
    const { articleTitle } = row
    if (!articleTitle) { continue }
    const node: LinkedNode = { ...row, articleTitle }
    let article
    try {
      article = await getArticle(articleTitle)
    } catch {
      continue
    }
    if (!article) { continue }
    const stats = linkStats(article.html)
    let resolved = new Map<string, string>()
    try {
      resolved = await resolveRedirects([...stats.counts].flatMap(([t, v]) => (v.redirect ? [t] : [])))
    } catch {
      /* lookup unavailable; redirect links count under their redirect title this pass */
    }
    const canonical = (t: string) => resolved.get(t) ?? t
    const links = new Map<string, number>()
    for (const [t, v] of stats.counts) { links.set(canonical(t), (links.get(canonical(t)) ?? 0) + v.count) }
    const introLinks = new Map<string, number>()
    for (const [t, v] of stats.introCounts) { introLinks.set(canonical(t), (introLinks.get(canonical(t)) ?? 0) + v.count) }
    const introTargets = new Map<string, IntroTarget>()
    for (const [t, target] of stats.introTargets) {
      if (!introTargets.has(canonical(t))) { introTargets.set(canonical(t), target) }
    }
    const leadLinks = new Map<string, string>()
    for (const [t, sentence] of stats.leadTargets) {
      if (!leadLinks.has(canonical(t))) { leadLinks.set(canonical(t), sentence) }
    }
    const introText = stats.introParagraphs
      .flatMap((p) => p.sentences)
      .join(' ')
      .toLowerCase()
    out.push({
      node,
      title: displayTitle(article.title),
      revision: article.revision,
      links,
      introLinks,
      introTargets,
      introParagraphs: stats.introParagraphs,
      leadLinks,
      leadSentences: stats.leadSentences,
      introText,
      text: articleParagraphs(article.html)
        .map((p) => p.text)
        .join('\n')
        .toLowerCase(),
      terms: mentionTerms(node, article.title),
    })
  }
  return out
}

// Multi-word names only: "Work (physics)" gives nothing, "Electric potential" gives
// "electric potential". Single words like "work" or "current" are ordinary English.
function mentionTerms(node: NodeRow, articleTitle: string): Array<string> {
  const names = [node.term, displayTitle(articleTitle)].map((n) =>
    n
      .replaceAll(/\s*\([^)]*\)\s*/g, ' ')
      .trim()
      .toLowerCase(),
  )
  return [...new Set(names)].filter((n) => n.split(/\s+/).length >= 2)
}

// Whole-phrase matches of `of`'s names in `sourceText`. Longer node names that
// contain the phrase are masked first, so "electric potential energy" does not
// count as a mention of "electric potential".
function mentions(of: ArticleFacts, sourceText: string, all: Array<ArticleFacts>): number {
  let total = 0
  for (const term of of.terms) {
    let text = sourceText
    for (const other of all) {
      for (const longer of other.terms) {
        if (longer !== term && longer.includes(term)) { text = text.replace(phrase(longer), ' ') }
      }
    }
    total += text.match(phrase(term))?.length ?? 0
  }
  return total
}

function phrase(term: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${term.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}(?![\\p{L}\\p{N}])`, 'giu')
}

// ---- Signals and heuristic direction ----

function signals(a: ArticleFacts, b: ArticleFacts, all: Array<ArticleFacts>): PairSignals {
  return {
    a,
    b,
    aId: a.node.id,
    bId: b.node.id,
    refsBToA: Math.max(b.links.get(a.title) ?? 0, mentions(a, b.text, all)),
    refsAToB: Math.max(a.links.get(b.title) ?? 0, mentions(b, a.text, all)),
    introBToA: Math.max(b.introLinks.get(a.title) ?? 0, mentions(a, b.introText, all)),
    introAToB: Math.max(a.introLinks.get(b.title) ?? 0, mentions(b, a.introText, all)),
    defBToA: definition(a, b),
    defAToB: definition(b, a),
  }
}

// The lead sentence of `in_` that links or mentions `of`.
function definition(of: ArticleFacts, in_: ArticleFacts): string | null {
  const linked = in_.leadLinks.get(of.title)
  if (linked) { return linked }
  return in_.leadSentences.find((s) => of.terms.some((t) => phrase(t).test(s))) ?? null
}

// Deterministic Grounding Span from `dep`'s Introduction pointing at `pre`.
function introPassage(pre: ArticleFacts, dep: ArticleFacts): Array<SourcePassage> {
  const linked = dep.introTargets.get(pre.title)
  if (linked?.paragraphId) {
    return [{ articleTitle: dep.node.articleTitle, sectionTitle: 'Introduction', paragraphId: linked.paragraphId, quote: linked.sentence }]
  }
  for (const para of dep.introParagraphs) {
    if (!para.id) { continue }
    const sent = para.sentences.find((s) => pre.terms.some((t) => phrase(t).test(s)))
    if (sent) {
      return [{ articleTitle: dep.node.articleTitle, sectionTitle: 'Introduction', paragraphId: para.id, quote: sent }]
    }
  }
  return []
}

// Row values for the pair pointing prerequisiteId -> the other node.
function directed(s: PairSignals, prerequisiteId: string) {
  const aFirst = prerequisiteId === s.a.node.id
  const pre = aFirst ? s.a : s.b
  const dep = aFirst ? s.b : s.a
  const refsBToA = aFirst ? s.refsBToA : s.refsAToB
  const refsAToB = aFirst ? s.refsAToB : s.refsBToA
  const definitionQuote = aFirst ? s.defBToA : s.defAToB
  const asymmetry = refsBToA >= 2 && refsBToA >= 3 * refsAToB
  const signal = definitionQuote ? (asymmetry ? 'both' : 'definition') : 'asymmetry'
  return {
    prerequisiteId,
    dependentId: dep.node.id,
    refsBToA,
    refsAToB,
    definitionQuote,
    signal,
    sourcePassages: introPassage(pre, dep),
  }
}

function confidence(r: Pick<Row, 'definitionQuote' | 'refsBToA' | 'refsAToB'>): number {
  return (r.definitionQuote ? 1000 : 0) + r.refsBToA / (r.refsAToB + 1)
}

function pairKey(x: string, y: string): string {
  return [x, y].sort().join(':')
}

// ---- Cycles and redundant edges ----

export function settleGraph() {
  db.transaction((tx) => {
    tx.update(prerequisites).set({ status: 'confirmed' }).where(eq(prerequisites.status, 'implied')).run()
    let confirmed = tx.select().from(prerequisites).where(eq(prerequisites.status, 'confirmed')).all()

    // Break each cycle at its weakest edge. User-flipped edges are kept when possible.
    for (let cycle = findCycle(confirmed); cycle; cycle = findCycle(confirmed)) {
      const weakest = [...cycle].sort((p, q) => weight(p) - weight(q))[0]
      warning('prerequisite cycle: {cycle}; returning {pairKey} to candidate', {
        cycle: cycle.map((r) => `${r.prerequisiteId}->${r.dependentId}`).join(', '),
        pairKey: weakest.pairKey,
      })
      tx.update(prerequisites).set({ status: 'candidate' }).where(eq(prerequisites.id, weakest.id)).run()
      confirmed = confirmed.filter((r) => r.id !== weakest.id)
    }

    // Transitive reduction: an edge is implied when another path connects its ends.
    for (const edge of confirmed) {
      if (reachable(edge.prerequisiteId, edge.dependentId, confirmed, edge.id)) {
        tx.update(prerequisites).set({ status: 'implied' }).where(eq(prerequisites.id, edge.id)).run()
      }
    }
  })
}

function weight(r: Row): number {
  return (r.userLabel ? 1e6 : 0) + confidence(r)
}

function findCycle(rows: Array<Row>): Array<Row> | null {
  const out = new Map<string, Array<Row>>()
  for (const r of rows) { out.set(r.prerequisiteId, [...(out.get(r.prerequisiteId) ?? []), r]) }
  const state = new Map<string, 'open' | 'done'>()
  const path: Array<Row> = []
  const visit = (n: string): Array<Row> | null => {
    state.set(n, 'open')
    for (const r of out.get(n) ?? []) {
      if (state.get(r.dependentId) === 'open') {
        const start = path.findIndex((p) => p.prerequisiteId === r.dependentId)
        return [...path.slice(start === -1 ? path.length : start), r]
      }
      if (state.has(r.dependentId)) { continue }
      path.push(r)
      const found = visit(r.dependentId)
      if (found) { return found }
      path.pop()
    }
    state.set(n, 'done')
    return null
  }
  for (const r of rows) {
    if (state.has(r.prerequisiteId)) { continue }
    const found = visit(r.prerequisiteId)
    if (found) { return found }
  }
  return null
}

function reachable(from: string, to: string, rows: Array<Row>, skipId: string): boolean {
  const seen = new Set([from])
  const stack = [from]
  for (let n = stack.pop(); n !== undefined; n = stack.pop()) {
    for (const r of rows) {
      if (r.id === skipId || r.prerequisiteId !== n || seen.has(r.dependentId)) { continue }
      if (r.dependentId === to) { return true }
      seen.add(r.dependentId)
      stack.push(r.dependentId)
    }
  }
  return false
}
