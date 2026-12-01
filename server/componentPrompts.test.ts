import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, it } from 'node:test'
import { ATOMIC_SYSTEM, CRITIC_SYSTEM, EXTRACT_SYSTEM, loadComponentPrompt } from './componentPrompts.ts'

const PROMPTS_DIR = resolve(import.meta.dirname, '..', 'evals', 'components', 'prompts')

describe('componentPrompts', () => {
  it('loads production prompts directly from evals/components/prompts', () => {
    assert.equal(EXTRACT_SYSTEM, readFileSync(resolve(PROMPTS_DIR, 'v41-1a.txt'), 'utf8').trim())
    assert.equal(CRITIC_SYSTEM, readFileSync(resolve(PROMPTS_DIR, 'critic-v2.txt'), 'utf8').trim())
    assert.equal(ATOMIC_SYSTEM, readFileSync(resolve(PROMPTS_DIR, 'atomic-v2.txt'), 'utf8').trim())
  })

  it('throws when a referenced prompt file does not exist', () => {
    assert.throws(() => loadComponentPrompt('nonexistent-prompt.txt'))
  })
})
