// npm run eval:hillclimb -- --prompt evals/components/prompts/v3.txt [options]
//
// Hill-climbing CLI for Concept Component extraction prompts.
// Evaluates a general system prompt against a human-verified golden set (dev / holdout splits),
// enforces anti-overfitting lint gates (no eval-node leakage + word budget), scores Precision/Recall/F1
// via 1-to-1 semantic matching, and logs structured iterations to evals/components/experiments.jsonl.

import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { parse } from 'node-html-parser'
import { normalize } from '../../server/articleText.ts'
import { askAgent, JUDGE_MODEL, loadSources, locatePassage, type Source } from '../../server/judge.ts'
import { getArticle } from '../../server/wikipedia.ts'

const DIR = dirname(fileURLToPath(import.meta.url))
const GOLDEN_PATH = join(DIR, 'golden.json')
const EXPERIMENTS_PATH = join(DIR, 'experiments.jsonl')
const RUNS_DIR = join(DIR, 'runs')

const MAX_PROMPT_WORDS = 600

// Domain-specific terms from our golden eval set that a general prompt must never mention.
const EXTRA_FORBIDDEN_TERMS = [
  'net force',
  'coulomb',
  'faraday',
  'ohm',
  'ampere',
  'joule',
  'newton',
  'momentum',
  'watt',
  'volt',
  'electromagnetism',
  'electrostatics',
  'electron',
  'proton',
  'superposition',
  'lorentz',
  'spine',
  'spinal',
  'boolean',
]

type ComponentKind = 'identity' | 'rule' | 'boundary' | 'relation'
type ComponentTier = 'core' | 'extended'
type Split = 'dev' | 'holdout'

export interface GoldenComponent {
  label: string
  statement: string
  kind: ComponentKind
  paragraphId?: string
  quote?: string
}

export interface GoldenCase {
  term: string
  articleTitle: string
  domain: string | null
  split: Split
  core: GoldenComponent[]
}

interface RawComponent {
  label: string
  statement: string
  subject: string
  why: string
  kind: ComponentKind
  tier: ComponentTier
  paragraphId: string
  quote: string
}

interface MatchOutput {
  pairs: Array<{
    goldenIndex: number
    candidateIndex: number
    note: string
  }>
  splits: Array<{
    goldenIndex: number
    extraCandidateIndices: number[]
    note: string
  }>
  merges: Array<{
    candidateIndex: number
    extraGoldenIndices: number[]
    note: string
  }>
}

interface NodeScore {
  term: string
  split: Split
  goldenCount: number
  candidateCoreCount: number
  candidateExtCount: number
  matched: number
  precision: number
  recall: number
  f1: number
  kindMatches: number
  groundingTotal: number
  groundingPassed: number
  splits: Array<{ goldenLabel: string; extraLabels: string[]; note: string }>
  merges: Array<{ candidateLabel: string; extraGoldenLabels: string[]; note: string }>
  trueExtra: Array<{ label: string; kind: ComponentKind; statement: string }>
  trueMissed: Array<{ label: string; kind: ComponentKind; statement: string }>
  candidateCore: RawComponent[]
}

interface ExperimentEntry {
  timestamp: string
  version: string
  parent: string | null
  promptFile: string
  promptWords: number
  model: string
  split: string
  runs: number
  strategy: string | null
  hypothesis: string | null
  decision: string | null
  note: string | null
  f1: number
  precision: number
  recall: number
  kindAccuracy: number
  groundingRate: number
  totalSplits: number
  totalMerges: number
  totalExtra: number
  totalMissed: number
  perNodeF1: Record<string, number>
}

const EXTRACT_SCHEMA = {
  type: 'object',
  properties: {
    components: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          label: { type: 'string' },
          statement: { type: 'string' },
          subject: { type: 'string' },
          why: { type: 'string' },
          kind: { type: 'string', enum: ['identity', 'rule', 'boundary', 'relation'] },
          tier: { type: 'string', enum: ['core', 'extended'] },
          paragraphId: { type: 'string' },
          quote: { type: 'string' },
        },
        required: ['label', 'statement', 'subject', 'why', 'kind', 'tier', 'paragraphId', 'quote'],
        additionalProperties: false,
      },
    },
  },
  required: ['components'],
  additionalProperties: false,
}

const MATCH_SYSTEM = `You compare a candidate list of "core" knowledge components extracted for a concept against a human-verified golden list of "core" knowledge components.

Your job is STRICT 1-to-1 semantic matching (ignoring minor wording differences):
1. "pairs": Match each golden component (by 0-based goldenIndex) to AT MOST ONE candidate component (by 0-based candidateIndex) that expresses the same core idea. Each goldenIndex may appear at most once in "pairs", and each candidateIndex may appear at most once in "pairs".
2. "splits": If a single golden component was split into 2 or more candidate components, put the best-matching candidate in "pairs" and list the remaining candidate indices in "splits" under that goldenIndex.
3. "merges": If a single candidate component covers 2 or more golden components, put the best-matching golden item in "pairs" and list the other covered golden indices in "merges" under that candidateIndex.
4. Do NOT force weak matches. If a candidate covers a genuinely different idea (e.g. a downstream topic or extra law not in golden), leave it unmatched so it counts as an extra. If a golden idea is absent from candidates, leave it unmatched so it counts as missed.`

const MATCH_SCHEMA = {
  type: 'object',
  properties: {
    pairs: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          goldenIndex: { type: 'integer' },
          candidateIndex: { type: 'integer' },
          note: { type: 'string' },
        },
        required: ['goldenIndex', 'candidateIndex', 'note'],
        additionalProperties: false,
      },
    },
    splits: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          goldenIndex: { type: 'integer' },
          extraCandidateIndices: { type: 'array', items: { type: 'integer' } },
          note: { type: 'string' },
        },
        required: ['goldenIndex', 'extraCandidateIndices', 'note'],
        additionalProperties: false,
      },
    },
    merges: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          candidateIndex: { type: 'integer' },
          extraGoldenIndices: { type: 'array', items: { type: 'integer' } },
          note: { type: 'string' },
        },
        required: ['candidateIndex', 'extraGoldenIndices', 'note'],
        additionalProperties: false,
      },
    },
  },
  required: ['pairs', 'splits', 'merges'],
  additionalProperties: false,
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function lintPrompt(promptText: string, cases: GoldenCase[]): { ok: boolean; words: number; errors: string[] } {
  const words = promptText.trim().split(/\s+/).filter(Boolean).length
  const errors: string[] = []
  if (words > MAX_PROMPT_WORDS) {
    errors.push(`Word budget exceeded: ${words} words (max ${MAX_PROMPT_WORDS})`)
  }

  const forbidden = new Set<string>(EXTRA_FORBIDDEN_TERMS)
  for (const c of cases) {
    forbidden.add(c.term.toLowerCase())
    forbidden.add(c.articleTitle.toLowerCase())
    if (c.domain) forbidden.add(c.domain.toLowerCase())
    // Also ban distinctive multi-char single words from node titles (skipping generic English words).
    const generic = new Set(['and', 'the', 'of', 'in', 'to', 'for', 'with', 'physics', 'field', 'gate', 'fan'])
    for (const tok of c.term.toLowerCase().split(/[^a-z0-9-]+/)) {
      if (tok.length >= 4 && !generic.has(tok)) forbidden.add(tok)
    }
  }

  const lines = promptText.split('\n')
  for (const term of [...forbidden].sort()) {
    const re = new RegExp(`\\b${escapeRegex(term)}\\b`, 'i')
    for (let i = 0; i < lines.length; i++) {
      if (re.test(lines[i])) {
        errors.push(`Forbidden eval-set term "${term}" found on line ${i + 1}: "${lines[i].trim().slice(0, 90)}"`)
        break
      }
    }
  }

  return { ok: errors.length === 0, words, errors }
}

function parseArticleMetadata(
  html: string,
  articleTitle: string,
): { hatnotes: Map<string, string[]>; paragraphLinks: Map<string, string[]> } {
  const root = parse(html)
  const hatnotes = new Map<string, string[]>()
  for (const sec of root.querySelectorAll('section')) {
    const heading = normalize(sec.querySelector(':scope > h2, :scope > h3, :scope > h4, :scope > h5, :scope > h6')?.textContent ?? '')
    if (!heading) continue
    const notes = sec
      .querySelectorAll(':scope > .hatnote, :scope > div.hatnote')
      .map((h) => normalize(h.textContent))
      .filter((t) => /^main articles?:/i.test(t))
    if (notes.length > 0) hatnotes.set(heading, notes)
  }

  const selfNorm = articleTitle.replace(/_/g, ' ').toLowerCase()
  const paragraphLinks = new Map<string, string[]>()
  for (const el of root.querySelectorAll('p[id], li[id]')) {
    const id = el.getAttribute('id')
    if (!id) continue
    const seen = new Set<string>()
    const titles: string[] = []
    for (const a of el.querySelectorAll('a[rel="mw:WikiLink"]')) {
      if (a.closest('sup.reference, .mw-ref')) continue
      const href = a.getAttribute('href') ?? ''
      if (!href.startsWith('./')) continue
      const raw = decodeURIComponent(href.slice(2).split('#')[0]).replace(/_/g, ' ')
      if (!raw || raw.includes(':') || raw.toLowerCase() === selfNorm) continue
      const key = raw.toLowerCase()
      if (seen.has(key)) continue
      seen.add(key)
      titles.push(raw)
    }
    if (titles.length > 0) paragraphLinks.set(id, titles)
  }
  return { hatnotes, paragraphLinks }
}

function renderSourceWithLinks(
  s: Source,
  hatnotes: Map<string, string[]>,
  paragraphLinks: Map<string, string[]>,
): string {
  let section = ''
  const lines: string[] = []
  for (const p of s.paragraphs) {
    if (p.section !== section) {
      section = p.section
      const notes = hatnotes.get(section)
      lines.push(notes ? `\n## ${section} [${notes.join(' | ')}]` : `\n## ${section}`)
    }
    lines.push(`[${p.id}] ${p.text}`)
    const links = paragraphLinks.get(p.id)
    if (links && links.length > 0) {
      lines.push(`  (links: ${links.join(', ')})`)
    }
  }
  return `<article title="${s.title}">${lines.join('\n')}\n</article>`
}

async function evaluateNode(promptSystem: string, c: GoldenCase): Promise<NodeScore> {
  const sources = await loadSources([c.articleTitle])
  const source = sources[0]
  if (!source) throw new Error(`Article not found/cached for "${c.articleTitle}"`)
  const rawArticle = await getArticle(source.title)
  const { hatnotes, paragraphLinks } = rawArticle
    ? parseArticleMetadata(rawArticle.html, source.title)
    : { hatnotes: new Map<string, string[]>(), paragraphLinks: new Map<string, string[]>() }

  const domainLine = c.domain ? `Active domain: ${c.domain}\n` : ''
  const basePrompt = `Target concept: "${c.term}"\n${domainLine}\n${renderSourceWithLinks(source, hatnotes, paragraphLinks)}`

  let feedback = ''
  let finalComponents: RawComponent[] = []
  let groundingPassed = 0
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await askAgent<{ components: RawComponent[] }>(promptSystem, EXTRACT_SCHEMA, basePrompt + feedback)
    finalComponents = raw.components
    const bad = finalComponents.filter((comp) => !locatePassage(comp.paragraphId, comp.quote, sources))
    groundingPassed = finalComponents.length - bad.length
    if (bad.length === 0) break
    feedback = `\n\nThese quotes were not found verbatim in the article:\n${bad
      .map((b) => `- [${b.paragraphId}] ${b.quote}`)
      .join('\n')}\nCopy each quote character for character from one paragraph.`
  }

  const candidateCore = finalComponents.filter((comp) => comp.tier === 'core')
  const candidateExt = finalComponents.filter((comp) => comp.tier === 'extended')

  const goldenBlock = c.core.map((g, i) => `[${i}] (${g.kind}) ${g.label}: ${g.statement}`).join('\n')
  const candBlock = candidateCore
    .map((x, i) => `[${i}] (${x.kind} | subj: ${x.subject}) ${x.label}: ${x.statement}`)
    .join('\n')

  const matchPrompt = `Concept: "${c.term}"

<golden_core>
${goldenBlock}
</golden_core>

<candidate_core>
${candBlock || '(none)'}
</candidate_core>`

  const matchOut = await askAgent<MatchOutput>(MATCH_SYSTEM, MATCH_SCHEMA, matchPrompt)

  // Enforce strict 1-to-1 uniqueness deterministically.
  const usedGolden = new Set<number>()
  const usedCand = new Set<number>()
  const validPairs: Array<{ goldenIndex: number; candidateIndex: number; note: string }> = []
  for (const p of matchOut.pairs) {
    if (
      p.goldenIndex >= 0 &&
      p.goldenIndex < c.core.length &&
      p.candidateIndex >= 0 &&
      p.candidateIndex < candidateCore.length &&
      !usedGolden.has(p.goldenIndex) &&
      !usedCand.has(p.candidateIndex)
    ) {
      usedGolden.add(p.goldenIndex)
      usedCand.add(p.candidateIndex)
      validPairs.push(p)
    }
  }

  const splitCandIndices = new Set<number>()
  const splits: NodeScore['splits'] = []
  for (const s of matchOut.splits) {
    if (s.goldenIndex < 0 || s.goldenIndex >= c.core.length) continue
    const extras = s.extraCandidateIndices.filter(
      (idx) => idx >= 0 && idx < candidateCore.length && !usedCand.has(idx) && !splitCandIndices.has(idx),
    )
    if (extras.length > 0) {
      for (const idx of extras) splitCandIndices.add(idx)
      splits.push({
        goldenLabel: c.core[s.goldenIndex].label,
        extraLabels: extras.map((idx) => candidateCore[idx].label),
        note: s.note,
      })
    }
  }

  const mergeGoldenIndices = new Set<number>()
  const merges: NodeScore['merges'] = []
  for (const m of matchOut.merges) {
    if (m.candidateIndex < 0 || m.candidateIndex >= candidateCore.length) continue
    const extras = m.extraGoldenIndices.filter(
      (idx) => idx >= 0 && idx < c.core.length && !usedGolden.has(idx) && !mergeGoldenIndices.has(idx),
    )
    if (extras.length > 0) {
      for (const idx of extras) mergeGoldenIndices.add(idx)
      merges.push({
        candidateLabel: candidateCore[m.candidateIndex].label,
        extraGoldenLabels: extras.map((idx) => c.core[idx].label),
        note: m.note,
      })
    }
  }

  const matched = validPairs.length
  const precision = candidateCore.length > 0 ? matched / candidateCore.length : c.core.length === 0 ? 1 : 0
  const recall = c.core.length > 0 ? matched / c.core.length : 1
  const f1 = precision + recall > 0 ? (2 * precision * recall) / (precision + recall) : 0
  const kindMatches = validPairs.filter((p) => candidateCore[p.candidateIndex].kind === c.core[p.goldenIndex].kind).length

  const trueExtra = candidateCore
    .map((x, idx) => ({ x, idx }))
    .filter(({ idx }) => !usedCand.has(idx) && !splitCandIndices.has(idx))
    .map(({ x }) => ({ label: x.label, kind: x.kind, statement: x.statement }))

  const trueMissed = c.core
    .map((g, idx) => ({ g, idx }))
    .filter(({ idx }) => !usedGolden.has(idx) && !mergeGoldenIndices.has(idx))
    .map(({ g }) => ({ label: g.label, kind: g.kind, statement: g.statement }))

  return {
    term: c.term,
    split: c.split,
    goldenCount: c.core.length,
    candidateCoreCount: candidateCore.length,
    candidateExtCount: candidateExt.length,
    matched,
    precision,
    recall,
    f1,
    kindMatches,
    groundingTotal: finalComponents.length,
    groundingPassed,
    splits,
    merges,
    trueExtra,
    trueMissed,
    candidateCore,
  }
}

async function runPool<T, R>(items: T[], concurrency: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length)
  let next = 0
  const workers = Array.from({ length: Math.min(concurrency, items.length) }, async () => {
    while (next < items.length) {
      const idx = next++
      results[idx] = await fn(items[idx])
    }
  })
  await Promise.all(workers)
  return results
}

function getArg(args: string[], flag: string): string | null {
  const idx = args.indexOf(flag)
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : null
}

function printHistory() {
  if (!existsSync(EXPERIMENTS_PATH)) {
    console.log('No experiments logged yet.')
    return
  }
  const lines = readFileSync(EXPERIMENTS_PATH, 'utf8')
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean)
  if (lines.length === 0) {
    console.log('No experiments logged yet.')
    return
  }
  console.log('\nVersion | Split   | F1    | Prec  | Rec   | Ground | Spl/Mrg/Ext/Mis | Decision | Strategy & Hypothesis')
  console.log('--------+---------+-------+-------+-------+--------+-----------------+----------+----------------------')
  for (const line of lines) {
    const e = JSON.parse(line) as ExperimentEntry
    const counts = `${e.totalSplits}/${e.totalMerges}/${e.totalExtra}/${e.totalMissed}`
    const strat = [e.strategy ? `[${e.strategy}]` : '', e.hypothesis ?? ''].filter(Boolean).join(' ')
    console.log(
      `${e.version.padEnd(7)} | ${e.split.padEnd(7)} | ${e.f1.toFixed(3)} | ${e.precision.toFixed(3)} | ${e.recall.toFixed(3)} | ${(e.groundingRate * 100).toFixed(0).padStart(5)}% | ${counts.padEnd(15)} | ${(e.decision ?? '-').padEnd(8)} | ${strat}`,
    )
    if (e.note) console.log(`        └─ note: ${e.note}`)
  }
}

async function main() {
  const args = process.argv.slice(2)
  if (args.includes('--history')) {
    printHistory()
    return
  }

  const promptPath = getArg(args, '--prompt')
  if (!promptPath) {
    console.error(
      'Usage: npm run eval:hillclimb -- --prompt <path> [--split dev|holdout|all] [--only <term>] [--runs N] [--concurrency N] [--lint-only] [--log --version vN --strategy <tag> --hypothesis <text> --decision kept|reverted|baseline]',
    )
    console.error('       npm run eval:hillclimb -- --history')
    process.exit(1)
  }

  const cases = JSON.parse(readFileSync(GOLDEN_PATH, 'utf8')) as GoldenCase[]
  const resolvedPrompt = resolve(promptPath)
  const promptText = readFileSync(resolvedPrompt, 'utf8')

  const lint = lintPrompt(promptText, cases)
  console.log(`Prompt lint (${basename(resolvedPrompt)}): ${lint.words}/${MAX_PROMPT_WORDS} words — ${lint.ok ? 'PASS' : 'FAIL'}`)
  if (!lint.ok) {
    for (const err of lint.errors) console.error(`  ✗ ${err}`)
    if (!args.includes('--no-lint')) process.exit(1)
  }
  if (args.includes('--lint-only')) return

  const splitArg = (getArg(args, '--split') ?? 'dev') as 'dev' | 'holdout' | 'all'
  const onlyArg = getArg(args, '--only')
  const runs = Math.max(1, Number(getArg(args, '--runs') ?? '1'))
  const concurrency = Math.max(1, Number(getArg(args, '--concurrency') ?? '4'))

  let selected = cases.filter((c) => splitArg === 'all' || c.split === splitArg)
  if (onlyArg) {
    const q = onlyArg.toLowerCase()
    selected = selected.filter((c) => c.term.toLowerCase().includes(q))
  }
  if (selected.length === 0) {
    console.error('No golden cases matched the filter.')
    process.exit(1)
  }

  console.log(`Evaluating ${selected.length} ${splitArg} case(s) × ${runs} run(s) with model=${JUDGE_MODEL} (concurrency=${concurrency})...\n`)

  const allRunScores: NodeScore[][] = []
  for (let r = 0; r < runs; r++) {
    if (runs > 1) console.log(`--- Run ${r + 1}/${runs} ---`)
    const scores = await runPool(selected, concurrency, async (c) => {
      const s = await evaluateNode(promptText, c)
      console.log(
        `  ${s.term.padEnd(38)} F1=${s.f1.toFixed(2)} (P=${s.precision.toFixed(2)} R=${s.recall.toFixed(2)})  core=${s.candidateCoreCount}/${s.goldenCount}  ground=${s.groundingPassed}/${s.groundingTotal}  spl=${s.splits.length} mrg=${s.merges.length} ext=${s.trueExtra.length} mis=${s.trueMissed.length}`,
      )
      return s
    })
    allRunScores.push(scores)
  }

  const flat = allRunScores.flat()
  const avg = (arr: number[]) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0)

  const macroF1 = avg(flat.map((s) => s.f1))
  const macroP = avg(flat.map((s) => s.precision))
  const macroR = avg(flat.map((s) => s.recall))
  const totalMatched = flat.reduce((a, s) => a + s.matched, 0)
  const totalKindMatches = flat.reduce((a, s) => a + s.kindMatches, 0)
  const kindAccuracy = totalMatched > 0 ? totalKindMatches / totalMatched : 0
  const totalGroundPassed = flat.reduce((a, s) => a + s.groundingPassed, 0)
  const totalGroundAll = flat.reduce((a, s) => a + s.groundingTotal, 0)
  const groundingRate = totalGroundAll > 0 ? totalGroundPassed / totalGroundAll : 1
  const totalSplits = flat.reduce((a, s) => a + s.splits.length, 0)
  const totalMerges = flat.reduce((a, s) => a + s.merges.length, 0)
  const totalExtra = flat.reduce((a, s) => a + s.trueExtra.length, 0)
  const totalMissed = flat.reduce((a, s) => a + s.trueMissed.length, 0)

  console.log('\n=== SUMMARY ===')
  console.log(
    `Macro F1: ${macroF1.toFixed(3)}  |  Precision: ${macroP.toFixed(3)}  |  Recall: ${macroR.toFixed(3)}  |  Kind Acc: ${(kindAccuracy * 100).toFixed(1)}%  |  Grounding: ${(groundingRate * 100).toFixed(1)}%`,
  )
  console.log(`Errors (across ${flat.length} node-runs): splits=${totalSplits}  merges=${totalMerges}  true_extra=${totalExtra}  true_missed=${totalMissed}`)

  // Print detailed error diffs for the last run (only for dev or explicit --only, to keep holdout blind unless requested).
  if (splitArg !== 'holdout' || args.includes('--show-diffs')) {
    const last = allRunScores[allRunScores.length - 1]
    console.log('\n=== DIFFS ===')
    for (const s of last) {
      if (s.splits.length === 0 && s.merges.length === 0 && s.trueExtra.length === 0 && s.trueMissed.length === 0) {
        continue
      }
      console.log(`\n• ${s.term} (F1=${s.f1.toFixed(2)}, cand=${s.candidateCoreCount}, gold=${s.goldenCount}):`)
      for (const sp of s.splits) console.log(`    [SPLIT]  golden "${sp.goldenLabel}" -> extra: ${sp.extraLabels.join(', ')} (${sp.note})`)
      for (const mg of s.merges) console.log(`    [MERGE]  cand "${mg.candidateLabel}" absorbed golden: ${mg.extraGoldenLabels.join(', ')} (${mg.note})`)
      for (const ex of s.trueExtra) console.log(`    [EXTRA]  (${ex.kind}) ${ex.label}: ${ex.statement}`)
      for (const ms of s.trueMissed) console.log(`    [MISSED] (${ms.kind}) ${ms.label}: ${ms.statement}`)
    }
  } else {
    console.log('\n(Holdout per-node diffs hidden to prevent overfitting. Pass --show-diffs only for final audit.)')
  }

  // Save full run JSON artifact under evals/components/runs/ (gitignored).
  mkdirSync(RUNS_DIR, { recursive: true })
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  const runFile = join(RUNS_DIR, `hillclimb-${basename(resolvedPrompt, '.txt')}-${splitArg}-${stamp}.json`)
  writeFileSync(runFile, JSON.stringify({ promptPath: resolvedPrompt, split: splitArg, runs, macroF1, macroP, macroR, allRunScores }, null, 2))
  console.log(`\nSaved detailed run -> ${runFile}`)

  if (args.includes('--log')) {
    const perNodeF1: Record<string, number> = {}
    for (const c of selected) {
      perNodeF1[c.term] = Number(avg(flat.filter((s) => s.term === c.term).map((s) => s.f1)).toFixed(3))
    }
    const entry: ExperimentEntry = {
      timestamp: new Date().toISOString(),
      version: getArg(args, '--version') ?? basename(resolvedPrompt, '.txt'),
      parent: getArg(args, '--parent'),
      promptFile: promptPath,
      promptWords: lint.words,
      model: JUDGE_MODEL,
      split: splitArg,
      runs,
      strategy: getArg(args, '--strategy'),
      hypothesis: getArg(args, '--hypothesis'),
      decision: getArg(args, '--decision'),
      note: getArg(args, '--note'),
      f1: Number(macroF1.toFixed(3)),
      precision: Number(macroP.toFixed(3)),
      recall: Number(macroR.toFixed(3)),
      kindAccuracy: Number(kindAccuracy.toFixed(3)),
      groundingRate: Number(groundingRate.toFixed(3)),
      totalSplits,
      totalMerges,
      totalExtra,
      totalMissed,
      perNodeF1,
    }
    appendFileSync(EXPERIMENTS_PATH, `${JSON.stringify(entry)}\n`)
    console.log(`Logged experiment "${entry.version}" -> ${EXPERIMENTS_PATH}`)
  }
}

await main()
