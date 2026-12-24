import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createLatest } from './latest.ts'

function record() {
  const log: Array<string> = []
  const outcome = {
    done: (value: string) => { log.push(`done ${value}`) },
    failed: (error: unknown) => { log.push(`failed ${String(error)}`) },
  }
  return { log, outcome }
}

void test('start drops the success and the failure of work it replaced', async () => {
  for (const early of [Promise.resolve('old'), Promise.reject(new Error('old'))]) {
    const { log, outcome } = record()
    const latest = createLatest()
    await Promise.all([latest.start(early, outcome), latest.start(Promise.resolve('new'), outcome)])
    assert.deepEqual(log, ['done new'])
  }
})

void test('follow reports a success and a failure while the same thing is shown, and does not replace it', async () => {
  const { log, outcome } = record()
  const latest = createLatest()
  const load = latest.start(Promise.resolve('load'), outcome)
  await Promise.all([load, latest.follow(Promise.resolve('action'), outcome)])
  await latest.follow(Promise.reject(new Error('boom')), outcome)
  assert.deepEqual(log, ['done load', 'done action', 'failed Error: boom'])
})

void test('start and cancel drop the success and the failure of work that followed', async () => {
  for (const leave of ['start', 'cancel'] as const) {
    const { log, outcome } = record()
    const latest = createLatest()
    const actions = [
      latest.follow(Promise.resolve('late'), outcome),
      latest.follow(Promise.reject(new Error('late')), outcome),
    ]
    if (leave === 'start') { void latest.start(new Promise<string>(() => {}), outcome) }
    else { latest.cancel() }
    await Promise.all(actions)
    assert.deepEqual(log, [])
  }
})
