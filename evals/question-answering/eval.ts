// Q1: answering a learner's Question about a whole PDF Source with the tool-using agent.
// Usage: npm run eval:questions -- [--dry-run] [--split in-section,cross-chapter,no-anchor,unanswerable]
//          [--limit N] [--json] [--oracle correct|wrong|abstain] [--log <label> --hypothesis <text>]
// Without --dry-run (alias --mock) every answer goes to the Claude Agent SDK and is billed.
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import type { askAgent } from '../../server/judge.ts'
import { corpus, loadDataset, parsedSource } from '../retrieval/corpus.ts'
import type { CorpusDoc } from '../retrieval/corpus.ts'
import { missingFacts } from './facts.ts'

const SPLITS = ['in-section', 'cross-chapter', 'no-anchor', 'unanswerable'] as const
const Split = z.enum(SPLITS)
type Split = z.infer<typeof Split>
const Oracle = z.enum(['correct', 'wrong', 'abstain'])
type Oracle = z.infer<typeof Oracle>
const MAX_SENTENCES = 2

const Case = z.object({
  id: z.string(),
  split: Split,
  doc: z.string(),
  /** The section key the learner was reading. */
  anchor: z.string().optional(),
  term: z.string(),
  question: z.string(),
  /** Every block that answers the Question. Empty when the gold answer is null. */
  evidence: z.array(z.string()),
  /** Required facts, each a list of accepted regexes over plain(answer). */
  facts: z.array(z.array(z.string()).min(1)),
  /** Correct answers the facts must accept. The `correct` oracle gives the first one. */
  accepts: z.array(z.string()),
  /** Wrong answers the facts must reject. The `wrong` oracle gives the first one. */
  rejects: z.array(z.string()).min(1),
})
type Case = z.infer<typeof Case>
const Dataset = z.object({ version: z.string(), corpus: z.string(), cases: z.array(Case) })

const { values: args } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    mock: { type: 'boolean', default: false },
    oracle: { type: 'string' },
    split: { type: 'string' },
    limit: { type: 'string' },
    json: { type: 'boolean', default: false },
    log: { type: 'string' },
    hypothesis: { type: 'string' },
  },
})
const mock = args['dry-run'] || args.mock
if (args.log !== undefined && mock) { throw new Error('--log records live runs only; drop --dry-run') }
if (args.log !== undefined && !args.hypothesis?.trim()) { throw new Error('--log needs --hypothesis <text>') }
if (args.oracle !== undefined && !mock) { throw new Error('--oracle needs --dry-run') }
const oracle = Oracle.parse(args.oracle ?? 'correct')
const splits = args.split ? args.split.split(',').map((s) => Split.parse(s.trim())) : [...SPLITS]
const limit = args.limit === undefined ? Number.POSITIVE_INFINITY : z.coerce.number().int().positive().parse(args.limit)

const root = join(import.meta.dirname, '..', '..')
const dataset = Dataset.parse(JSON.parse(readFileSync(join(import.meta.dirname, 'dataset.json'), 'utf8')))
const corpusData = loadDataset(join(root, dataset.corpus))
const docs = new Map(corpus(corpusData).map((d) => [d.id, d]))
const docOf = (c: Case): CorpusDoc => {
  const doc = docs.get(c.doc)
  if (!doc) { throw new Error(`${c.id}: no document ${c.doc}`) }
  return doc
}
const sectionOf = (c: Case, key: string) => {
  const section = docOf(c).sections.find((s) => s.key === key)
  if (!section) { throw new Error(`${c.id}: no section ${key}`) }
  return section
}
const holding = (c: Case, blockId: string) => {
  const section = docOf(c).sections.find((s) => s.blocks.some((b) => b.id === blockId))
  if (!section) { throw new Error(`${c.id}: no block ${blockId}`) }
  return section
}

const chapter = (s: { key: string; parentKey: string | null }) => s.parentKey ?? s.key

/** Stops the run when a case contradicts its split, or its facts misjudge one of its own examples. */
function checkCase(c: Case): void {
  const fail = (why: string) => { throw new Error(`${c.id}: ${why}`) }
  const anchor = c.anchor === undefined ? null : sectionOf(c, c.anchor)
  const evidence = c.evidence.map((id) => holding(c, id))
  if (c.split === 'unanswerable') {
    if (c.evidence.length + c.facts.length + c.accepts.length > 0) { fail('an unanswerable case has no evidence, facts, or accepts') }
    return
  }
  if (c.evidence.length === 0 || c.facts.length === 0 || c.accepts.length === 0) { fail('an answerable case needs evidence, facts, and accepts') }
  if (c.split === 'in-section' && !evidence.some((s) => s.key === anchor?.key)) { fail('the anchor section holds no evidence') }
  if (c.split === 'cross-chapter' && (!anchor || evidence.some((s) => chapter(s) === chapter(anchor)))) { fail('evidence must be in another chapter than the anchor') }
  if (c.split === 'no-anchor' && anchor) { fail('a no-anchor case has an anchor') }
  for (const text of c.accepts) { if (missingFacts(text, c.facts).length > 0) { fail(`facts reject a correct answer: ${text}`) } }
  for (const text of c.rejects) { if (missingFacts(text, c.facts).length === 0) { fail(`facts accept a wrong answer: ${text}`) } }
}
if (new Set(dataset.cases.map((c) => c.id)).size !== dataset.cases.length) { throw new Error('Duplicate case id') }
for (const c of dataset.cases) { checkCase(c) }

const dir = mkdtempSync(join(tmpdir(), 'lg-eval-questions-'))
process.env.LG_DB_PATH = join(dir, 'eval.db')
const { db } = await import('../../server/db.ts')
const { answerIndexedQuestion, sentences } = await import('../../server/answer.ts')
const { askAgentWithUsage, JUDGE_MODEL } = await import('../../server/judge.ts')
const { blockSectionId, indexSource } = await import('../../server/sourceIndex.ts')

const docIds = new Map<string, string>()
for (const doc of docs.values()) {
  docIds.set(doc.id, indexSource(parsedSource(doc, { kind: 'pdf', refKey: `q1:pdf:${doc.id}`, webSourceId: null })))
}

const RawAnswer = z.object({ answer: z.string().nullable(), passages: z.array(z.object({ paragraphId: z.string(), quote: z.string() })) })

/** One agent call. answerWithRetry makes a second one when the first breaks a rule. */
interface Attempt extends Partial<z.infer<typeof RawAnswer>> {
  /** An evidence block was in the seed prompt, before any tool call. */
  evidenceInSeed: boolean
  ms: number
  /** 0 when the call failed: askAgentWithUsage reports no usage then. */
  costUsd: number
  inputTokens: number
  outputTokens: number
  toolCalls: number
}

type Ask = typeof askAgent
const NO_USAGE = { durationMs: 0, costUsd: 0, inputTokens: 0, outputTokens: 0 }

/** The three oracles behind --dry-run. `wrong` breaks every rule at once: false facts, 4 sentences, an invented quote. */
function oracleAnswer(c: Case): z.infer<typeof RawAnswer> {
  if (oracle === 'wrong') {
    return {
      answer: `${c.rejects[0]} This filler is a second sentence. This is a third. This is a fourth.`,
      passages: [{ paragraphId: 'no-such-block', quote: 'This quote is in no block of the corpus.' }],
    }
  }
  if (oracle === 'abstain' || c.split === 'unanswerable') { return { answer: null, passages: [] } }
  const [id] = c.evidence
  const text = holding(c, id).blocks.find((b) => b.id === id)?.text ?? ''
  return { answer: c.accepts[0], passages: [{ paragraphId: id, quote: /^.+?[.!?](?=\s|$)/u.exec(text)?.[0] ?? text }] }
}

/** The `ask` for one case: the real model through the Claude Agent SDK, or an oracle. Records every attempt. */
const recordingAsk = (c: Case, attempts: Array<Attempt>): Ask => async (system, schema, prompt, model, extra) => {
  const attempt: Attempt = {
    evidenceInSeed: c.evidence.some((id) => prompt.includes(`[${id}] `)),
    ms: 0,
    costUsd: 0,
    inputTokens: 0,
    outputTokens: 0,
    toolCalls: 0,
  }
  attempts.push(attempt)
  const start = performance.now()
  try {
    const { output, usage } = mock
      ? { output: schema.parse(oracleAnswer(c)), usage: NO_USAGE }
      : await askAgentWithUsage(system, schema, prompt, model, extra)
    Object.assign(attempt, RawAnswer.parse(output), { costUsd: usage.costUsd, inputTokens: usage.inputTokens, outputTokens: usage.outputTokens })
    return output
  } finally {
    attempt.ms = performance.now() - start
    attempt.toolCalls = extra?.telemetry?.()['agent.tool_calls'] ?? 0
  }
}

interface CaseRun {
  id: string
  split: Split
  answer: string | null
  /** Base block ids of the verified passages. */
  cited: Array<string>
  error: string | null
  /** The facts the answer lacks, by index into `facts`. */
  missingFacts: Array<number>
  /** Every fact is present, or null was returned for an unanswerable Question. */
  passed: boolean
  returnedPassages: number
  wallMs: number
  attempts: Array<Attempt>
}

async function runCase(c: Case): Promise<CaseRun> {
  const attempts: Array<Attempt> = []
  const docId = docIds.get(c.doc) ?? ''
  // The route resolves the block being read to a section id the same way (server/questionRoutes.ts).
  const sectionId = c.anchor === undefined ? undefined : (blockSectionId(docId, sectionOf(c, c.anchor).blocks[0].id) ?? undefined)
  let answer: string | null = null
  let cited: Array<string> = []
  let error: string | null = null
  const start = performance.now()
  try {
    const result = await answerIndexedQuestion(c.question, c.term, docId, sectionId, recordingAsk(c, attempts))
    answer = result.text
    cited = result.sourcePassages.map((p) => p.paragraphId)
  } catch (error_) {
    error = error_ instanceof Error ? error_.message : String(error_)
  }
  const wallMs = performance.now() - start
  const missing = missingFacts(answer ?? '', c.facts)
  return {
    id: c.id,
    split: c.split,
    answer,
    cited,
    error,
    missingFacts: missing,
    passed: error === null && (c.split === 'unanswerable' ? answer === null : answer !== null && missing.length === 0),
    returnedPassages: attempts.at(-1)?.passages?.length ?? 0,
    wallMs,
    attempts,
  }
}

const byId = new Map(dataset.cases.map((c) => [c.id, c]))
const caseOf = (r: CaseRun): Case => {
  const c = byId.get(r.id)
  if (!c) { throw new Error(`No case ${r.id}`) }
  return c
}

const mean = (xs: Array<number>) => (xs.length === 0 ? Number.NaN : xs.reduce((a, b) => a + b, 0) / xs.length)
const rate = (runs: Array<CaseRun>, holds: (r: CaseRun) => boolean) => mean(runs.map((r) => Number(holds(r))))
const total = (runs: Array<CaseRun>, of: (a: Attempt) => number) => runs.reduce((n, r) => n + r.attempts.reduce((m, a) => m + of(a), 0), 0)
const f = (x: number, digits = 3) => (Number.isNaN(x) ? '–' : x.toFixed(digits))
/** Nearest-rank percentile. */
function percentile(xs: Array<number>, p: number): number {
  if (xs.length === 0) { return Number.NaN }
  const sorted = xs.toSorted((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]
}

function summarize(runs: Array<CaseRun>) {
  const answerable = runs.filter((r) => r.split !== 'unanswerable')
  const unanswerable = runs.filter((r) => r.split === 'unanswerable')
  const returned = runs.reduce((n, r) => n + r.returnedPassages, 0)
  const ms = runs.map((r) => r.wallMs)
  const costUsd = total(runs, (a) => a.costUsd)
  return {
    n: runs.length,
    factAccuracy: rate(answerable, (r) => r.passed),
    answeredRate: rate(answerable, (r) => r.answer !== null),
    abstentionRate: rate(unanswerable, (r) => r.passed),
    evidenceInSeed: rate(answerable, (r) => r.attempts[0]?.evidenceInSeed ?? false),
    evidenceCited: rate(answerable, (r) => r.cited.some((id) => caseOf(r).evidence.includes(id))),
    grounding: returned === 0 ? Number.NaN : runs.reduce((n, r) => n + r.cited.length, 0) / returned,
    retryRate: rate(runs, (r) => r.attempts.length > 1),
    overlongFirstAttempts: runs.filter((r) => sentences(r.attempts[0]?.answer ?? '').length > MAX_SENTENCES).length,
    toolCallsPerCase: total(runs, (a) => a.toolCalls) / runs.length,
    p50Ms: percentile(ms, 50),
    p95Ms: percentile(ms, 95),
    avgCostUsd: costUsd / runs.length,
    totalCostUsd: costUsd,
    errors: runs.filter((r) => r.error !== null).length,
  }
}

const plan = splits.flatMap((split) => dataset.cases.filter((c) => c.split === split).slice(0, limit))
if (!mock) { console.error(`Live run: ${plan.length} questions on ${JUDGE_MODEL} through the Claude Agent SDK.`) }

const runs: Array<CaseRun> = []
for (const c of plan) { runs.push(await runCase(c)) }

const report = {
  at: new Date().toISOString(),
  datasetVersion: dataset.version,
  corpusVersion: corpusData.version,
  mode: mock ? 'mock' : 'live',
  model: mock ? `oracle-${oracle}` : JUDGE_MODEL,
  label: args.log ?? null,
  hypothesis: args.hypothesis ?? null,
  groups: splits.map((split) => ({ split, ...summarize(runs.filter((r) => r.split === split)) })),
  overall: summarize(runs),
  runs,
}

if (args.json) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log(`Q1 ${dataset.version} on corpus ${corpusData.version}, mode ${report.mode}, model ${report.model}\n`)
  console.log('| Dataset | Split | n | Fact Acc | Answered | Abstained | Evidence in seed | Evidence cited | Grounding | Retry rate | >2 sentences | Tool calls/case | p50 ms | p95 ms | Avg $ | Total $ | Errors |')
  console.log('|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|')
  for (const g of [...report.groups, { split: '**overall**', ...report.overall }]) {
    console.log(
      `| ${dataset.version} | ${g.split} | ${g.n} | ${f(g.factAccuracy)} | ${f(g.answeredRate)} | ${f(g.abstentionRate)} | ${f(g.evidenceInSeed)} | ${f(g.evidenceCited)} | ${f(g.grounding)} | ${f(g.retryRate)} | ${g.overlongFirstAttempts} | ${f(g.toolCallsPerCase, 2)} | ${f(g.p50Ms, 0)} | ${f(g.p95Ms, 0)} | ${f(g.avgCostUsd, 4)} | ${f(g.totalCostUsd, 4)} | ${g.errors} |`,
    )
  }
  const failed = runs.filter((r) => !r.passed)
  if (failed.length > 0) { console.log(`\nFailed cases (${failed.length}). Read each answer: a wrong answer and a too-strict regex look the same in the table.`) }
  for (const r of failed) {
    const c = caseOf(r)
    console.log(`\n${r.id} [${r.split}] ${c.question}`)
    if (r.error !== null) { console.log(`  error: ${r.error}`) }
    console.log(`  answer: ${r.answer ?? 'null'}`)
    console.log(`  cited: ${r.cited.join(', ') || '(none)'}; evidence: ${c.evidence.join(', ') || '(none: the gold answer is null)'}`)
    for (const i of r.missingFacts) { console.log(`  missing fact ${i + 1}: ${c.facts[i].join('  |  ')}`) }
  }
}

if (args.log !== undefined) { appendFileSync(join(import.meta.dirname, 'experiments.jsonl'), `${JSON.stringify(report)}\n`) }

db.$client.close()
rmSync(dir, { recursive: true, force: true })
