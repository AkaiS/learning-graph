// Replays the PrerequisiteLabels.tla interleavings against the real code:
// suggestPrerequisites() and labelPrerequisite() from server/prerequisite.ts on a
// scratch SQLite file. Only getArticle (in server/wikipedia.ts) is wrapped to
// pause during loadFacts() while the user sends a dismiss or flip request.
//
// Run: node --experimental-test-module-mocks --import tsx --test verification/prerequisites/labelRace.replay.ts

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { mock, test } from 'node:test'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-label-race-'))
process.env.LG_DB_PATH = path.join(dir, 'replay.db')

let gate: Promise<void> | null = null
let loadCalled: () => void = () => {}

// Imported after LG_DB_PATH is set, so db.ts opens the scratch file.
const realWiki = await import('../../server/wikipedia.ts')
mock.module(new URL('../../server/wikipedia.ts', import.meta.url).href, {
  namedExports: {
    ...realWiki,
    getArticle: async (title: string) => {
      if (gate) {
        loadCalled()
        await gate
      }
      return realWiki.getArticle(title)
    },
  },
})

const { db } = await import('../../server/db.ts')
const { articles, nodes, prerequisites } = await import('../../server/schema.ts')
const { labelPrerequisite, suggestPrerequisites } = await import('../../server/prerequisite.ts')
// seed() empties tables: refuse to run on any file but the scratch one.
assert.equal(db.$client.name, process.env.LG_DB_PATH)

const article = (title: string, html: string, revision: number) => ({
  title,
  html,
  canonicalUrl: `https://en.wikipedia.org/wiki/${title}`,
  fetchedAt: new Date().toISOString(),
  revision,
})

function seed() {
  db.delete(prerequisites).run()
  db.delete(nodes).run()
  db.delete(articles).run()
  const now = new Date().toISOString()
  db.insert(nodes).values([
    { id: 'a', term: 'A', articleTitle: 'A', x: 0, y: 0, createdAt: now },
    { id: 'b', term: 'B', articleTitle: 'B', x: 0, y: 0, createdAt: now },
  ]).run()
  db.insert(articles).values([
    article('A', '<p id="pA">A is a basic quantity that many other ideas use.</p>', 1),
    // B's lead links A, so the heuristic confirms "A before B".
    article('B', '<p id="pB">B is a quantity defined in terms of <a rel="mw:WikiLink" href="./A">A</a> and time.</p>', 1),
  ]).run()
}

// Run 1 confirms the pair; then run 2 pauses inside loadFacts() while `label` runs.
async function raceRun2(label: (id: string) => void) {
  seed()
  gate = null
  await suggestPrerequisites()
  const row = db.select().from(prerequisites).get()
  assert.equal(row?.status, 'confirmed', 'run 1 confirms A before B')
  assert.equal(row?.prerequisiteId, 'a')
  assert.equal(row?.sourcePassages?.length, 1, 'run 1 populates deterministic Introduction passage')
  if (!row) { return }

  let release: (() => void) | undefined
  gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const called = new Promise<void>((resolve) => {
    loadCalled = resolve
  })
  const run2 = suggestPrerequisites()
  await called
  label(row.id)
  release?.()
  await run2
  return db.select().from(prerequisites).where(eq(prerequisites.id, row.id)).get()
}

const { eq } = await import('drizzle-orm')

await test('a pair dismissed during loadFacts stays dismissed (DismissedStaysDismissed)', async () => {
  const after = await raceRun2((id) => {
    assert.ok(labelPrerequisite(id, 'dismiss'))
  })
  assert.equal(after?.userLabel, 'dismissed')
  assert.equal(after?.status, 'dismissed')
})

await test('a pair flipped during loadFacts keeps the flip (FlipKept)', async () => {
  const after = await raceRun2((id) => {
    assert.ok(labelPrerequisite(id, 'flip'))
  })
  assert.equal(after?.userLabel, 'flipped')
  assert.equal(after?.prerequisiteId, 'b')
  assert.ok(['confirmed', 'implied', 'candidate'].includes(after?.status ?? ''), `status is ${after?.status}`)
})
