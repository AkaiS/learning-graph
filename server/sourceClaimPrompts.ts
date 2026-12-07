import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const PROMPTS_DIR = resolve(import.meta.dirname, '..', 'evals', 'source-claims', 'prompts')

export function loadSourceClaimPrompt(filename: string): string {
  const text = readFileSync(resolve(PROMPTS_DIR, filename), 'utf8').trim()
  if (!text) { throw new Error(`Prompt file "${filename}" is empty`) }
  return text
}

export const EXTRACT_SYSTEM = loadSourceClaimPrompt('v41-1a.txt')

export const CRITIC_SYSTEM = loadSourceClaimPrompt('critic-v2.txt')

export const ATOMIC_SYSTEM = loadSourceClaimPrompt('atomic-v2.txt')
