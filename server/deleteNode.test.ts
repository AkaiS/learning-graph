import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

process.env.LG_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lg-delete-node-')), 'test.db')
const { db } = await import('./db.ts')
const { deleteNode } = await import('./deleteNode.ts')
const { applyResult } = await import('./mastery.ts')
const { challenges, edges, judgments, mastery, nodes, notes } = await import('./schema.ts')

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

const ids = (rows: Array<{ targetId: string }>) => rows.map((r) => r.targetId).sort()

await test('deleting a node removes judgments, mastery and challenges of the node, its edges and its notes', () => {
  node('a')
  node('b')
  node('c')
  db.insert(edges).values({ id: 'ab', sourceId: 'a', targetId: 'b', description: 'd', createdAt: at }).run()
  db.insert(edges).values({ id: 'bc', sourceId: 'b', targetId: 'c', description: 'd', createdAt: at }).run()
  db.insert(notes).values({ id: 'na', nodeId: 'a', text: 't', createdAt: at }).run()
  db.insert(notes).values({ id: 'nb', nodeId: 'b', text: 't', createdAt: at }).run()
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
})

await test('deleting a node with no edges or notes removes its own practice rows', () => {
  node('lonely')
  practiced('node', 'lonely')
  deleteNode('lonely')
  assert.equal(db.select().from(mastery).all().some((r) => r.targetId === 'lonely'), false)
  assert.equal(db.select().from(challenges).all().some((r) => r.targetId === 'lonely'), false)
})
