import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { Practice } from '../shared/types.ts'
import type { Verdict } from '../shared/types.ts'

process.env.LG_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lg-practice-')), 'test.db')
const { db } = await import('./db.ts')
const { practiceRoutes } = await import('./practice.ts')
const { edges, judgments, nodes } = await import('./schema.ts')

const at = '2026-01-01T00:00:00.000Z'

function definedEdge(id: string, verdict: Verdict | null) {
  for (const end of ['a', 'b']) { db.insert(nodes).values({ id: `${id}-${end}`, term: end, x: 0, y: 0, createdAt: at }).run() }
  db.insert(edges).values({ id, sourceId: `${id}-a`, targetId: `${id}-b`, description: 'd', createdAt: at }).run()
  if (!verdict) { return }
  db.insert(judgments)
    .values({ id: `j-${id}`, targetKind: 'edge', targetId: id, claim: 'd', verdict, sourcePassages: [], sources: [], model: 'm', createdAt: at })
    .run()
}

await test('an edge definition to revise is described with the Note Judgment words', async () => {
  definedEdge('unchecked', null)
  definedEdge('partial', 'partially_correct')
  definedEdge('countered', 'incorrect')
  definedEdge('silent', 'not_addressed')
  definedEdge('supported', 'correct')

  const { items } = Practice.parse(await (await practiceRoutes.request('/practice')).json())

  assert.deepEqual(Object.fromEntries(items.flatMap((i) => (i.kind === 'revise_edge' ? [[i.targetId, i.detail]] : []))), {
    unchecked: 'Your definition hasn’t been checked yet',
    partial: 'Your definition is partially substantiated',
    countered: 'Your definition is unsubstantiated',
    silent: 'Your definition is not referenced in the source',
  })
})
