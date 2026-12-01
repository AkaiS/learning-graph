import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const PROMPTS_DIR = resolve(import.meta.dirname, '..', 'evals', 'components', 'prompts')

export function loadComponentPrompt(filename: string): string {
  const text = readFileSync(resolve(PROMPTS_DIR, filename), 'utf8').trim()
  if (!text) { throw new Error(`Prompt file "${filename}" is empty`) }
  return text
}

// Stage 1A (Opus): Cohesive bounded-recall extraction.
export const EXTRACT_SYSTEM = loadComponentPrompt('v41-1a.txt')

// Stage 1B (Sonnet): Skeptical precision critic over Stage 1A's full contrastive pool.
export const CRITIC_SYSTEM = loadComponentPrompt('critic-v2.txt')

// Stage 2 (Sonnet): Atomic Knowledge distillation on surviving core items.
export const ATOMIC_SYSTEM = loadComponentPrompt('atomic-v2.txt')
