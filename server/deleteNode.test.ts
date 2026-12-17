import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { eq } from 'drizzle-orm'
import { toSafeWebUrl } from '../shared/webUrl.ts'

process.env.LG_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lg-delete-node-')), 'test.db')
const { db } = await import('./db.ts')
const { deleteNode } = await import('./deleteNode.ts')
const { applyResult } = await import('./mastery.ts')
const { challenges, edges, judgments, mastery, noteNodes, nodes, notes, webSources } = await import('./schema.ts')

const at = '2026-01-01T00:00:00.000Z'

function node(id: string) {
  db.insert(nodes).values({ id, term: id, x: 0, y: 0, createdAt: at }).run()
}

function judgment(id: string, targetKind: string, targetId: string) {
  db.insert(judgments)
    .values({ id, targetKind, targetId, claim: 'c', verdict: 'correct', sourcePassages: [], sources: [], model: 'm', createdAt: at })
    .run()
}

function practiced(targetKind: 'node' | 'edge', targetId: string) {
  db.insert(mastery).values(applyResult(undefined, targetKind, targetId, 'recall', true, new Date(at))).run()
  db.insert(challenges)
    .values({ id: `ch-${targetId}`, targetKind, targetId, mode: 'recall', prompt: 'p', bannedWords: [], createdAt: at })
    .run()
}

function note(id: string, nodeIds: Array<string>, webSourceId: string | null = null) {
  db.insert(notes).values({ id, webSourceId, text: 't', createdAt: at }).run()
  for (const nodeId of nodeIds) { db.insert(noteNodes).values({ noteId: id, nodeId, linkedAt: at }).run() }
}

const ids = (rows: Array<{ targetId: string }>) => rows.map((r) => r.targetId).sort()

await test('deleting a node removes judgments, mastery and challenges of the node, its edges and its notes', () => {
  node('a')
  node('b')
  node('c')
  db.insert(edges).values({ id: 'ab', sourceId: 'a', targetId: 'b', description: 'd', createdAt: at }).run()
  db.insert(edges).values({ id: 'bc', sourceId: 'b', targetId: 'c', description: 'd', createdAt: at }).run()
  note('na', ['a'])
  note('nb', ['b'])
  judgment('j-ab', 'edge', 'ab')
  judgment('j-na', 'note', 'na')
  judgment('j-bc', 'edge', 'bc')
  judgment('j-nb', 'note', 'nb')
  practiced('node', 'a')
  practiced('edge', 'ab')
  practiced('node', 'b')
  practiced('edge', 'bc')

  deleteNode('a')

  assert.deepEqual(ids(db.select().from(judgments).all()), ['bc', 'nb'])
  assert.deepEqual(ids(db.select().from(mastery).all()), ['b', 'bc'])
  assert.deepEqual(ids(db.select().from(challenges).all()), ['b', 'bc'])
  assert.deepEqual(db.select({ id: edges.id }).from(edges).all(), [{ id: 'bc' }])
  assert.deepEqual(db.select({ id: notes.id }).from(notes).all(), [{ id: 'nb' }])
})

await test('deleting a node with no edges or notes removes its own practice rows', () => {
  node('lonely')
  practiced('node', 'lonely')
  deleteNode('lonely')
  assert.equal(db.select().from(mastery).all().some((r) => r.targetId === 'lonely'), false)
  assert.equal(db.select().from(challenges).all().some((r) => r.targetId === 'lonely'), false)
})

await test('a Web Source Note survives its Concept Node as an Unlinked Note with its judgments', () => {
  db.insert(webSources)
    .values({ id: 'ws', urlKey: 'https://x.test/a', url: toSafeWebUrl('https://x.test/a'), title: 'A', html: '<p id="lgp-1">a</p>', contentHash: 'h', captureMethod: 'browser_dom', capturedAt: at })
    .run()
  node('w')
  note('nw', ['w'], 'ws')
  judgment('j-nw', 'note', 'nw')

  deleteNode('w')

  assert.deepEqual(db.select({ id: notes.id, webSourceId: notes.webSourceId }).from(notes).where(eq(notes.id, 'nw')).all(), [{ id: 'nw', webSourceId: 'ws' }])
  assert.deepEqual(db.select().from(noteNodes).where(eq(noteNodes.noteId, 'nw')).all(), [])
  assert.deepEqual(ids(db.select().from(judgments).where(eq(judgments.targetId, 'nw')).all()), ['nw'])
})

await test('a Note linked to another Concept Node survives with its judgments and other link', () => {
  node('m1')
  node('m2')
  note('nm', ['m1', 'm2'])
  judgment('j-nm', 'note', 'nm')

  deleteNode('m1')

  assert.deepEqual(db.select({ nodeId: noteNodes.nodeId }).from(noteNodes).where(eq(noteNodes.noteId, 'nm')).all(), [{ nodeId: 'm2' }])
  assert.deepEqual(ids(db.select().from(judgments).where(eq(judgments.targetId, 'nm')).all()), ['nm'])

  deleteNode('m2')

  assert.deepEqual(db.select().from(notes).where(eq(notes.id, 'nm')).all(), [])
  assert.deepEqual(db.select().from(judgments).where(eq(judgments.targetId, 'nm')).all(), [])
})
