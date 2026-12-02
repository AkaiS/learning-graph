import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it } from 'node:test'
import { ATOMIC_SYSTEM, CRITIC_SYSTEM, EXTRACT_SYSTEM, loadSourceClaimPrompt } from './sourceClaimPrompts.ts'

const PROMPTS_DIR = resolve(import.meta.dirname, '..', 'evals', 'source-claims', 'prompts')

void describe('sourceClaimPrompts', () => {
  void it('loads production prompts directly from evals/source-claims/prompts', () => {
    assert.equal(EXTRACT_SYSTEM, readFileSync(resolve(PROMPTS_DIR, 'v41-1a.txt'), 'utf8').trim())
    assert.equal(CRITIC_SYSTEM, readFileSync(resolve(PROMPTS_DIR, 'critic-v2.txt'), 'utf8').trim())
    assert.equal(ATOMIC_SYSTEM, readFileSync(resolve(PROMPTS_DIR, 'atomic-v2.txt'), 'utf8').trim())
  })

  void it('throws when a referenced prompt file does not exist', () => {
    assert.throws(() => loadSourceClaimPrompt('nonexistent-prompt.txt'))
  })
})
