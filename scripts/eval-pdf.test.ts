import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'

const EVAL = join(import.meta.dirname, '../evals/pdf-parsing')
const ledger = () => readFileSync(join(EVAL, 'experiments.jsonl'), 'utf8')

await test('eval:pdf does not log a run that is missing Golden Set papers', () => {
  const dir = mkdtempSync(join(tmpdir(), 'eval-pdf-'))
  const before = ledger()
  try {
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify({ version: 'test', papers: { 'here.pdf': {}, 'absent.pdf': {} } }))
    writeFileSync(join(dir, 'here.pdf'), '')
    const run = spawnSync(process.execPath, [join(EVAL, 'eval.ts'), '--dir', dir, '--log', 'partial'], { encoding: 'utf8' })
    assert.equal(run.status, 1, run.stderr)
    assert.match(run.stderr, /1 of 2 papers.*absent\.pdf/)
    assert.equal(ledger(), before)
  } finally {
    rmSync(dir, { recursive: true })
  }
})
