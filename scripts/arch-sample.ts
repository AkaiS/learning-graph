import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { analyzeRepo } from './arch/analyze.ts'
import type { FileMetrics } from './arch/analyze.ts'
import { parseRatchet } from './arch/rules.ts'

const ROOT_DIR = process.cwd()
const RATCHET_PATH = path.join(ROOT_DIR, 'scripts', 'arch-ratchet.json')

function parseNumFlag(name: string, fallback: number): number {
  const prefix = `--${name}=`
  const hit = process.argv.find((arg) => arg.startsWith(prefix))
  if (!hit) { return fallback }
  const parsed = Number.parseInt(hit.slice(prefix.length), 10)
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback
}

const commitWindow = parseNumFlag('commits', 100)
const topN = parseNumFlag('top', 12)

function loadGitChurn(windowSize: number): Map<string, number> {
  const counts = new Map<string, number>()
  try {
    const out = execFileSync(
      'git',
      ['log', '--no-merges', `--max-count=${windowSize}`, '--format=format:', '--name-only'],
      { cwd: ROOT_DIR, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] },
    )
    for (const line of out.split('\n')) {
      const trimmed = line.trim()
      if (!trimmed) { continue }
      counts.set(trimmed, (counts.get(trimmed) ?? 0) + 1)
    }
  } catch {
    return counts
  }
  return counts
}

function loadRatchetedFiles(): Set<string> {
  const set = new Set<string>()
  if (!fs.existsSync(RATCHET_PATH)) { return set }
  const ratchet = parseRatchet(fs.readFileSync(RATCHET_PATH, 'utf8'))
  for (const key of Object.keys(ratchet.entries)) {
    const rest = key.slice(key.indexOf(':') + 1)
    const file = rest.split('->')[0]
    set.add(file)
  }
  return set
}

interface HotspotRow {
  file: FileMetrics
  churn: number
  importFanOut: number
  score: number
  signals: Array<string>
}

const files = analyzeRepo(ROOT_DIR)
const churnMap = loadGitChurn(commitWindow)
const ratchetedFiles = loadRatchetedFiles()

const rows: Array<HotspotRow> = files
  .map((file) => {
    const churn = churnMap.get(file.path) ?? 0
    const importFanOut = file.imports.filter((imp) => imp.resolved !== null).length
    const complexityWeight = 1 + file.statefulHooks + Math.floor(importFanOut / 4)
    const score = churn > 0 ? churn * complexityWeight : complexityWeight
    const signals: Array<string> = []
    if (file.statefulHooks > 10) { signals.push(`hooks:${file.statefulHooks}`) }
    if (importFanOut >= 10) { signals.push(`fan-out:${importFanOut}`) }
    if (file.isShallowWrapper) { signals.push('shallow-wrapper') }
    if (ratchetedFiles.has(file.path)) { signals.push('ratcheted') }
    return { file, churn, importFanOut, score, signals }
  })
  .sort((a, b) => b.score - a.score || b.churn - a.churn || a.file.path.localeCompare(b.file.path))

const shown = rows.slice(0, topN)
const hasChurn = churnMap.size > 0

console.log(`Architectural Acceptance Sampling (top ${shown.length} hotspots, git window: ${hasChurn ? `last ${commitWindow} non-merge commits` : 'unavailable, ranked by structural complexity'})\n`)
console.log(
  `${'Score'.padStart(5)}  ${'Churn'.padStart(5)}  ${'Hooks'.padStart(5)}  ${'FanOut'.padStart(6)}  ${'File'.padEnd(44)}  Signals`,
)
console.log('-'.repeat(92))

for (const row of shown) {
  console.log(
    `${String(row.score).padStart(5)}  ${String(row.churn).padStart(5)}  ${String(row.file.statefulHooks).padStart(5)}  ${String(row.importFanOut).padStart(6)}  ${row.file.path.padEnd(44)}  ${row.signals.join(', ') || '-'}`,
  )
}

const nextCandidate = shown.find((r) => r.signals.includes('ratcheted')) ?? shown[0]
if (nextCandidate) {
  console.log(`\nSuggested spot-check target: ${nextCandidate.file.path}`)
  console.log('Spot-check questions (see docs/ARCHITECTURE_GOVERNANCE.md):')
  console.log('  1. Does this file mix multiple independent state machines or responsibilities?')
  console.log('  2. Would extracting cohesive deep submodules lower reader load without creating shallow wrappers?')
  console.log('  3. Did any broken window or cross-feature leak appear that should become a fitness check?')
}
