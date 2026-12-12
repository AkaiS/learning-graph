import fs from 'node:fs'
import path from 'node:path'
import { analyzeRepo } from './arch/analyze.ts'
import {
  DEFAULT_MAX_COMPONENT_STATEFUL_HOOKS,
  compareWithRatchet,
  evaluateFitness,
  parseRatchet,
} from './arch/rules.ts'
import type { RatchetData } from './arch/rules.ts'

const ROOT_DIR = process.cwd()
const RATCHET_PATH = path.join(ROOT_DIR, 'scripts', 'arch-ratchet.json')

const args = new Set(process.argv.slice(2))
const tighten = args.has('--tighten')
const initBaseline = args.has('--init-baseline')

function loadRatchet(): RatchetData {
  if (!fs.existsSync(RATCHET_PATH)) {
    return { maxComponentStatefulHooks: DEFAULT_MAX_COMPONENT_STATEFUL_HOOKS, entries: {} }
  }
  return parseRatchet(fs.readFileSync(RATCHET_PATH, 'utf8'))
}

function writeRatchet(data: RatchetData) {
  fs.writeFileSync(RATCHET_PATH, `${JSON.stringify(data, null, 2)}\n`, 'utf8')
}

const files = analyzeRepo(ROOT_DIR)
const ratchet = loadRatchet()
const violations = evaluateFitness(files, ratchet.maxComponentStatefulHooks)

if (initBaseline) {
  const entries: Record<string, number> = {}
  for (const v of violations) {
    if (!v.hard) {
      entries[v.key] = v.value ?? 1
    }
  }
  const initial: RatchetData = {
    maxComponentStatefulHooks: ratchet.maxComponentStatefulHooks,
    entries,
  }
  writeRatchet(initial)
  console.log(`Initialized ${path.relative(ROOT_DIR, RATCHET_PATH)} with ${Object.keys(entries).length} ratcheted entries.`)
  process.exit(0)
}

const result = compareWithRatchet(violations, ratchet)

if (tighten && result.tightenable.length > 0) {
  writeRatchet(result.nextRatchet)
  console.log(`Tightened ${path.relative(ROOT_DIR, RATCHET_PATH)} (${result.tightenable.length} improvement(s) locked in):`)
  for (const item of result.tightenable) {
    console.log(`  - ${item.key}: ${item.baseline} -> ${item.current === null ? 'removed' : item.current}`)
  }
}

let failed = false

if (result.hardViolations.length > 0) {
  failed = true
  console.error('\nHard architectural boundary violations (must fix):')
  for (const v of result.hardViolations) {
    console.error(`  [${v.rule}] ${v.file}: ${v.detail}`)
  }
}

if (result.newViolations.length > 0) {
  failed = true
  console.error('\nNew architectural fitness violations (not in ratchet):')
  for (const v of result.newViolations) {
    console.error(`  [${v.rule}] ${v.file}: ${v.detail}`)
  }
}

if (result.regressions.length > 0) {
  failed = true
  console.error('\nRatchet regressions (existing hotspot got worse):')
  for (const { violation, baseline } of result.regressions) {
    console.error(`  [${violation.rule}] ${violation.file}: ${baseline} -> ${violation.value ?? 1} (${violation.detail})`)
  }
}

if (!tighten && result.tightenable.length > 0) {
  console.log('\nRatchet can be tightened (run `npm run arch:check -- --tighten`):')
  for (const item of result.tightenable) {
    console.log(`  - ${item.key}: ${item.baseline} -> ${item.current === null ? 'removed' : item.current}`)
  }
}

if (failed) {
  process.exit(1)
}

const ratchetedCount = Object.keys(tighten ? result.nextRatchet.entries : ratchet.entries).length
console.log(`arch:check passed (${files.length} files checked, ${ratchetedCount} ratcheted hotspot entries).`)
