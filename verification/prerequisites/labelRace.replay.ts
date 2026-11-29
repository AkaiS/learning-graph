// Replays the PrerequisiteLabels.tla counterexamples against the real code:
// suggestPrerequisites() and labelPrerequisite() from server/prerequisite.ts on a
// scratch SQLite file. Only askAgent (the Claude call in server/judge.ts) is
// replaced, by a stub that waits until the test has sent the user's label.
//
// The path is the one the UI allows (flip and dismiss are shown on confirmed rows):
//   1. Run 1 confirms "A before B".
//   2. A's article gets a new revision, so run 2 queues the pair again.
//   3. While run 2's judge call is in flight, the user dismisses (or flips) the row.
//   4. The judge's verdict is written over the row.
// Each test asserts what the user expects. On the code at the sync commit both fail.
//
// Run: node --experimental-test-module-mocks --import tsx --test verification/prerequisites/labelRace.replay.ts

import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { mock, test } from 'node:test'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-label-race-'))
process.env.LG_DB_PATH = path.join(dir, 'replay.db')

let answer: 'A' | 'B' | 'independent' = 'A'
let gate: Promise<void> | null = null
let judgeCalled: () => void = () => {}

// Imported after LG_DB_PATH is set, so db.ts opens the scratch file.
const realJudge = await import('../../server/judge.ts')
mock.module(new URL('../../server/judge.ts', import.meta.url).href, {
  namedExports: {
    ...realJudge,
    // The judge prompt says `X is "<term>". Y is "<term>".` in random order.
    askAgent: async (_system: string, _schema: unknown, prompt: string) => {
      judgeCalled()
      if (gate) { await gate }
      const x = /X is "([^"]+)"/.exec(prompt)?.[1]
      const learnFirst = answer === 'independent' ? 'independent' : x === answer ? 'X' : 'Y'
      return { learn_first: learnFirst, passages: [{ paragraphId: 'pB', quote: 'B is a quantity defined in terms of A' }] }
    },
  },
})

const { db } = await import('../../server/db.ts')
const { articles, nodes, prerequisites } = await import('../../server/schema.ts')
const { labelPrerequisite, suggestPrerequisites } = await import('../../server/prerequisite.ts')
const { eq } = await import('drizzle-orm')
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
    // B's lead links A, so Step 5 makes "A before B" a candidate.
    article('B', '<p id="pB">B is a quantity defined in terms of <a rel="mw:WikiLink" href="./A">A</a> and time.</p>', 1),
  ]).run()
}

// Run 1 confirms the pair; then A's article changes so run 2 re-judges it, and
// run 2 is started with its judge call held until `label` has run.
async function raceRun2(label: (id: string) => void) {
  seed()
  answer = 'A'
  gate = null
  await suggestPrerequisites()
  const row = db.select().from(prerequisites).get()
  assert.equal(row?.status, 'confirmed', 'run 1 confirms A before B')
  assert.equal(row?.prerequisiteId, 'a')
  if (!row) { return }

  db.update(articles).set({ revision: 2 }).where(eq(articles.title, 'A')).run()
  let release: (() => void) | undefined
  gate = new Promise<void>((resolve) => {
    release = resolve
  })
  const called = new Promise<void>((resolve) => {
    judgeCalled = resolve
  })
  const run2 = suggestPrerequisites()
  await called
  label(row.id)
  release?.()
  await run2
  return db.select().from(prerequisites).where(eq(prerequisites.id, row.id)).get()
}

await test('a pair dismissed during a run stays dismissed (DismissedStaysDismissed)', async () => {
  const after = await raceRun2((id) => {
    answer = 'A'
    assert.ok(labelPrerequisite(id, 'dismiss'))
  })
  assert.equal(after?.userLabel, 'dismissed')
  assert.equal(after?.status, 'dismissed')
})

await test('a pair flipped during a run keeps the flip (FlipKept)', async () => {
  const after = await raceRun2((id) => {
    answer = 'independent'
    assert.ok(labelPrerequisite(id, 'flip'))
  })
  assert.equal(after?.userLabel, 'flipped')
  assert.equal(after?.prerequisiteId, 'b')
  assert.ok(['confirmed', 'implied', 'candidate'].includes(after?.status ?? ''), `status is ${after?.status}`)
})
