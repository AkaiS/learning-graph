import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { eq } from 'drizzle-orm'
import { toSafeWebUrl } from '../shared/webUrl.ts'

process.env.LG_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lg-concept-sources-')), 'test.db')
const { db } = await import('./db.ts')
const { autoResolveArticle, bindSource, boundSources, listSources, saveWebSourceRow, saveWikipediaSource, setPrimaryArticle, unbindSource } =
  await import('./conceptSources.ts')
const { createNode, createNodeFromSource } = await import('./createNode.ts')
const { deleteNode } = await import('./deleteNode.ts')
const { nodes, sources: sourcesTable, webSources } = await import('./schema.ts')

const at = '2026-01-01T00:00:00.000Z'

const concept = (term: string, articleTitle: string | null = null, autoResolveWikipedia = true) =>
  createNode({ term, articleTitle, domainId: null, autoResolveWikipedia }).id

const wikipedia = (title: string) => saveWikipediaSource(title).source

function webSource(id: string, title: string, pdfHash: string | null = null) {
  const row = {
    id, urlKey: id, url: toSafeWebUrl(`https://x.test/${id}`), title, html: '<p>a</p>', contentHash: 'h',
    captureMethod: 'browser_dom' as const, capturedAt: at, pdfHash,
  }
  db.transaction((tx) => {
    tx.insert(webSources).values(row).run()
    saveWebSourceRow(tx, row)
  })
  const source = listSources().find((s) => s.kind !== 'wikipedia' && s.webSourceId === id)
  assert.ok(source)
  return source
}

function stateOf(nodeId: string) {
  const node = db.select().from(nodes).where(eq(nodes.id, nodeId)).get()
  assert.ok(node)
  return { primary: node.articleTitle, autoResolve: node.autoResolveWikipedia, bound: boundSources(nodeId).map((s) => s.title) }
}

function withCheck(nodeId: string) {
  db.update(nodes).set({ lastUnderstandingCheck: { totalCore: 1, coveredCount: 0, gaps: [] } }).where(eq(nodes.id, nodeId)).run()
}

const hasCheck = (nodeId: string) => !!db.select().from(nodes).where(eq(nodes.id, nodeId)).get()?.lastUnderstandingCheck

await test('saving an article twice, with underscores or spaces, keeps one Source', () => {
  const first = saveWikipediaSource('black_hole')
  const again = saveWikipediaSource('Black hole')
  assert.deepEqual([first.created, again.created], [true, false])
  assert.equal(again.source.id, first.source.id)
  assert.equal(again.source.title, 'Black hole')
  assert.deepEqual(again.source.nodeIds, [])
})

await test('a Concept Node made with an article has it as its primary Source', () => {
  const id = concept('Tide', 'Tidal_force')
  assert.deepEqual(stateOf(id), { primary: 'Tidal force', autoResolve: true, bound: ['Tidal force'] })
})

await test('the first Wikipedia Source bound becomes the primary, and the next one does not', () => {
  const id = concept('Gravity')
  withCheck(id)
  assert.equal(bindSource(id, wikipedia('Newtonian gravity').id)?.primaryChanged, true)
  assert.equal(hasCheck(id), false)

  withCheck(id)
  assert.equal(bindSource(id, wikipedia('General relativity').id)?.primaryChanged, false)
  assert.equal(hasCheck(id), true)
  assert.deepEqual(stateOf(id), { primary: 'Newtonian gravity', autoResolve: true, bound: ['Newtonian gravity', 'General relativity'] })
})

await test('a page or PDF never becomes the primary', () => {
  const id = concept('Momentum')
  const page = webSource('w-page', 'A page')
  const pdf = webSource('w-pdf', 'A PDF', 'hash')
  assert.deepEqual([page.kind, pdf.kind], ['web', 'pdf'])
  bindSource(id, page.id)
  bindSource(id, pdf.id)
  assert.deepEqual(stateOf(id), { primary: null, autoResolve: true, bound: ['A page', 'A PDF'] })
  bindSource(id, wikipedia('Momentum').id)
  assert.equal(stateOf(id).primary, 'Momentum')
})

await test('binding and unbinding again change nothing', () => {
  const id = concept('Entropy')
  const source = wikipedia('Entropy')
  bindSource(id, source.id)
  withCheck(id)
  assert.equal(bindSource(id, source.id)?.primaryChanged, false)
  assert.equal(hasCheck(id), true)
  assert.deepEqual(stateOf(id).bound, ['Entropy'])

  unbindSource(id, source.id)
  const after = stateOf(id)
  assert.equal(unbindSource(id, source.id)?.primaryChanged, false)
  assert.deepEqual(stateOf(id), after)
})

await test('unbinding the primary promotes the earliest-bound Wikipedia Source left', () => {
  const id = concept('Energy', 'Energy')
  bindSource(id, webSource('w-energy', 'Energy page').id)
  bindSource(id, wikipedia('Kinetic energy').id)
  bindSource(id, wikipedia('Heat').id)
  withCheck(id)
  assert.equal(unbindSource(id, wikipedia('Energy').id)?.primaryChanged, true)
  assert.equal(hasCheck(id), false)
  assert.deepEqual(stateOf(id), { primary: 'Kinetic energy', autoResolve: true, bound: ['Energy page', 'Kinetic energy', 'Heat'] })
})

await test('unbinding a Source that is not the primary leaves the primary alone', () => {
  const id = concept('Work', 'Work (physics)')
  bindSource(id, wikipedia('Joule').id)
  assert.equal(unbindSource(id, wikipedia('Joule').id)?.primaryChanged, false)
  assert.deepEqual(stateOf(id), { primary: 'Work (physics)', autoResolve: true, bound: ['Work (physics)'] })
})

await test('auto-resolve gives an article to a Concept Node without one, but never brings back a removed one', () => {
  const untouched = concept('Plasma')
  assert.equal(autoResolveArticle(untouched, 'Plasma (physics)'), 'Plasma (physics)')
  assert.deepEqual(stateOf(untouched).bound, ['Plasma (physics)'])

  const removed = concept('Mercury', 'Mercury (planet)')
  unbindSource(removed, wikipedia('Mercury (planet)').id)
  assert.equal(autoResolveArticle(removed, 'Mercury (planet)'), null)
  assert.deepEqual(stateOf(removed), { primary: null, autoResolve: false, bound: [] })
})

await test('a late auto-resolve hit does not replace the article the learner bound meanwhile', () => {
  const id = concept('Mole')
  bindSource(id, wikipedia('Mole (unit)').id)
  assert.equal(autoResolveArticle(id, 'Mole (animal)'), 'Mole (unit)')
  assert.deepEqual(stateOf(id).bound, ['Mole (unit)'])
})

await test('switching the primary keeps the old article bound, and clearing it follows the unbind rule', () => {
  const id = concept('Java', 'Java (island)')
  setPrimaryArticle(id, 'Java (programming language)')
  assert.deepEqual(stateOf(id), { primary: 'Java (programming language)', autoResolve: true, bound: ['Java (island)', 'Java (programming language)'] })
  setPrimaryArticle(id, null)
  assert.equal(stateOf(id).primary, 'Java (island)')
  setPrimaryArticle(id, null)
  assert.deepEqual(stateOf(id), { primary: null, autoResolve: false, bound: [] })
})

await test('a Concept Node made from a Source takes its title, and only a Wikipedia Source gives it an article', () => {
  const fromArticle = createNodeFromSource(wikipedia('Quark'), null)
  assert.equal(fromArticle.term, 'Quark')
  assert.deepEqual(stateOf(fromArticle.id), { primary: 'Quark', autoResolve: true, bound: ['Quark'] })

  const fromPage = createNodeFromSource(webSource('w-lepton', 'Leptons explained'), null)
  assert.equal(fromPage.term, 'Leptons explained')
  assert.deepEqual(stateOf(fromPage.id), { primary: null, autoResolve: false, bound: ['Leptons explained'] })
})

await test('one Source binds to many Concept Nodes and outlives them', () => {
  const [a, b] = [concept('Spin A'), concept('Spin B')]
  const source = wikipedia('Spin (physics)')
  bindSource(a, source.id)
  bindSource(b, source.id)
  assert.deepEqual(wikipedia('Spin (physics)').nodeIds, [a, b])
  deleteNode(a)
  assert.deepEqual(wikipedia('Spin (physics)').nodeIds, [b])
})

await test('deleting a Web Source removes its Source and bindings', () => {
  const id = concept('Optics')
  bindSource(id, webSource('w-optics', 'Optics page').id)
  db.delete(webSources).where(eq(webSources.id, 'w-optics')).run()
  assert.deepEqual(stateOf(id).bound, [])
  assert.equal(listSources().some((s) => s.title === 'Optics page'), false)
})

await test('binding to a missing Concept Node or Source reports it', () => {
  assert.equal(bindSource('nope', wikipedia('Quark').id), null)
  assert.equal(bindSource(concept('Lonely'), 'nope'), null)
})

await test('clearing a primary stored with a spelling displayTitle would change unbinds it without saving a new Source', () => {
  const id = concept('École')
  const source = db.transaction(() => {
    // Migration 0026 uppercases ASCII only, so 'école' stays lower-case.
    db.update(nodes).set({ articleTitle: 'école' }).where(eq(nodes.id, id)).run()
    return db.insert(sourcesTable).values({ id: 'ecole', kind: 'wikipedia', wikipediaTitle: 'école', title: 'école', addedAt: at }).returning().get()
  })
  bindSource(id, source.id)
  const count = listSources().length
  const change = setPrimaryArticle(id, null)
  assert.equal(change?.node.articleTitle, null)
  assert.deepEqual(boundSources(id), [])
  assert.equal(listSources().length, count)
})

await test('a Wikipedia title that is blank after normalizing is refused', () => {
  assert.throws(() => saveWikipediaSource('___'))
  assert.ok(listSources().every((s) => s.title !== ''))
})
