import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import Database from 'better-sqlite3'
import { drizzle } from 'drizzle-orm/better-sqlite3'
import { migrate } from 'drizzle-orm/better-sqlite3/migrator'
import { z } from 'zod'

const MIGRATIONS = path.join(import.meta.dirname, 'migrations')
const at = (day: number) => `2026-01-0${day}T00:00:00.000Z`

/** A database as it was before migration 0026, with the nodes and Web Sources a learner had then. */
function databaseBeforeSources(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-sources-migration-'))
  const old = path.join(dir, 'migrations')
  fs.cpSync(MIGRATIONS, old, { recursive: true })
  const journalPath = path.join(old, 'meta', '_journal.json')
  const journal = z.object({ version: z.string(), dialect: z.string(), entries: z.array(z.looseObject({ idx: z.number() })) }).parse(JSON.parse(fs.readFileSync(journalPath, 'utf8')))
  fs.writeFileSync(journalPath, JSON.stringify({ ...journal, entries: journal.entries.filter((e) => e.idx < 26) }))

  const file = path.join(dir, 'test.db')
  const sqlite = new Database(file)
  migrate(drizzle(sqlite), { migrationsFolder: old })
  const node = sqlite.prepare('INSERT INTO nodes (id, term, article_title, x, y, created_at) VALUES (?, ?, ?, 0, 0, ?)')
  node.run('n1', 'Black hole', 'Black_hole', at(3))
  node.run('n2', 'Collapsed star', 'Black hole', at(2))
  node.run('n3', 'Entropy', 'Entropy', at(4))
  node.run('n4', 'My own idea', null, at(5))
  const web = sqlite.prepare(
    "INSERT INTO web_sources (id, url_key, url, title, html, content_hash, capture_method, captured_at, pdf_hash) VALUES (?, ?, 'https://x.test', ?, '', 'h', 'browser_dom', ?, ?)",
  )
  web.run('w1', 'k1', 'A page', at(6), null)
  web.run('w2', 'k2', 'A PDF', at(7), 'hash')
  sqlite.close()
  return file
}

process.env.LG_DB_PATH = databaseBeforeSources()
const { db } = await import('./db.ts')
const { boundSources, listSources } = await import('./conceptSources.ts')
const { nodes, webSources } = await import('./schema.ts')

await test('migration 0026 keeps every node and Web Source', () => {
  assert.equal(db.select().from(nodes).all().length, 4)
  assert.equal(db.select().from(webSources).all().length, 2)
})

await test('migration 0026 makes one Source per Web Source and per distinct article', () => {
  assert.deepEqual(
    listSources().map((s) => ({ kind: s.kind, title: s.title, addedAt: s.addedAt, nodeIds: s.nodeIds })),
    [
      { kind: 'pdf', title: 'A PDF', addedAt: at(7), nodeIds: [] },
      { kind: 'web', title: 'A page', addedAt: at(6), nodeIds: [] },
      { kind: 'wikipedia', title: 'Entropy', addedAt: at(4), nodeIds: ['n3'] },
      { kind: 'wikipedia', title: 'Black hole', addedAt: at(2), nodeIds: ['n2', 'n1'] },
    ],
  )
  const ids = listSources().map((s) => s.id)
  assert.equal(new Set(ids).size, 4)
  for (const id of ids) { assert.match(id, /^[\da-f]{8}-[\da-f]{4}-4[\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/) }
})

await test('migration 0026 binds each node to its article, and leaves a node without one unbound', () => {
  const primaries = db.select({ id: nodes.id, articleTitle: nodes.articleTitle }).from(nodes).all()
  assert.deepEqual(primaries.map((n) => n.articleTitle), ['Black hole', 'Black hole', 'Entropy', null])
  for (const n of primaries) { assert.deepEqual(boundSources(n.id).map((s) => s.title), n.articleTitle ? [n.articleTitle] : []) }
})
