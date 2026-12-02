import assert from 'node:assert/strict'
import test from 'node:test'
import { applyResult, nextChallenge, replayCard } from './mastery.ts'
import type { MasteryRow } from './mastery.ts'

const DAY_MS = 24 * 60 * 60 * 1000
const start = new Date('2026-01-01T09:00:00Z')
const daysUntilDue = (row: MasteryRow, now: Date) => (new Date(row.dueAt).getTime() - now.getTime()) / DAY_MS

function answerOnEachDueDate(results: Array<boolean>) {
  let row: MasteryRow | undefined
  let now = start
  const rows: Array<MasteryRow> = []
  for (const passed of results) {
    const mode = nextChallenge(row, now)?.mode ?? 'recall'
    row = applyResult(row, 'node', 'n1', mode, passed, now)
    rows.push(row)
    now = new Date(row.dueAt)
  }
  return rows
}

await test('first pass schedules a day-scale review and reaches recalled', () => {
  const row = applyResult(undefined, 'node', 'n1', 'recall', true, start)
  assert.equal(row.stage, 'recalled')
  assert.equal(row.streak, 1)
  assert.ok(daysUntilDue(row, start) >= 1, `due in ${daysUntilDue(row, start)} days`)
  assert.equal(nextChallenge(row, start), null)
})

await test('review intervals grow with each pass on its due date', () => {
  const rows = answerOnEachDueDate([true, true, true, true])
  const intervals = rows.map((r, i) => daysUntilDue(r, i === 0 ? start : new Date(rows[i - 1].dueAt)))
  for (let i = 1; i < intervals.length; i++) {
    assert.ok(intervals[i] > intervals[i - 1], `intervals ${intervals.join(', ')}`)
  }
})

await test('a due review offers the current stage mode again', () => {
  const [row] = answerOnEachDueDate([true])
  const later = new Date(new Date(row.dueAt).getTime() + 1)
  assert.deepEqual(nextChallenge(row, later), { mode: 'recall', due: true })
})

await test('two passes on different days hold the stage and unlock the next mode', () => {
  const [, second] = answerOnEachDueDate([true, true])
  assert.equal(second.streak, 2)
  assert.deepEqual(nextChallenge(second, new Date(second.lastPassedAt!)), { mode: 'articulate', due: false })
})

await test('a second pass on the same day does not grow the streak', () => {
  const first = applyResult(undefined, 'node', 'n1', 'recall', true, start)
  const again = applyResult(first, 'node', 'n1', 'recall', true, new Date(start.getTime() + 60_000))
  assert.equal(again.streak, 1)
})

await test('a failure drops the stage, counts a lapse and comes back within a day', () => {
  const [, held] = answerOnEachDueDate([true, true])
  const now = new Date(held.lastPassedAt!)
  const failed = applyResult(held, 'node', 'n1', 'articulate', false, now)
  assert.equal(failed.stage, 'recalled')
  assert.equal(failed.streak, 0)
  assert.equal(failed.lapses, 1)
  const wait = daysUntilDue(failed, now)
  assert.ok(wait > 0 && wait < 1, `due in ${wait} days`)
  const again = applyResult(failed, 'node', 'n1', 'recall', false, new Date(failed.dueAt))
  assert.equal(again.stage, 'untested')
})

await test('a pass after a failure schedules shorter than before the failure', () => {
  const rows = answerOnEachDueDate([true, true, true, false, true])
  const before = daysUntilDue(rows[2], new Date(rows[1].dueAt))
  const after = daysUntilDue(rows[4], new Date(rows[3].dueAt))
  assert.ok(after < before, `before ${before}, after ${after}`)
})

await test('replaying the answered challenges rebuilds the card the live reviews produced', () => {
  const results = [true, false, true, true]
  const rows = answerOnEachDueDate(results)
  const at = [start, ...rows.slice(0, -1).map((r) => new Date(r.dueAt))]
  const last = rows.at(-1)!
  assert.deepEqual({ ...last, ...replayCard('node', 'n1', results.map((passed, i) => ({ passed, at: at[i] }))) }, last)
})
