// J1: Note Judgment on long sources, and Pass 1 → Pass 2 escalation on PDF Sources.
// Usage: npm run eval:judge -- [--dry-run] [--split wiki-long,web-long,pdf-in-section,pdf-cross-chapter]
//          [--variant champion|candidate] [--limit N] [--json] [--log <label>]
// Without --dry-run (alias --mock) every judge call goes to the Claude Agent SDK and is billed.
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import type { SourcePassage } from '../../shared/types.ts'
import type { askAgent, Source } from '../../server/judge.ts'
import { corpus, documentHtml, loadDataset, offsetOf, parsedSource } from '../retrieval/corpus.ts'
import type { CorpusDoc } from '../retrieval/corpus.ts'

const SPLITS = ['wiki-long', 'web-long', 'pdf-in-section', 'pdf-cross-chapter'] as const
const Split = z.enum(SPLITS)
type Split = z.infer<typeof Split>
const Variant = z.enum(['champion', 'candidate', 'two-pass'])
type Variant = z.infer<typeof Variant>
const VerdictSchema = z.enum(['correct', 'partially_correct', 'incorrect', 'not_addressed'])

const Case = z.object({
  id: z.string(),
  split: Split,
  doc: z.string(),
  term: z.string(),
  statement: z.string(),
  verdict: VerdictSchema,
  /** Blocks that settle the verdict. Empty when the source does not address the statement. */
  evidence: z.array(z.string()),
  /** PDF splits: the section key the learner was reading. */
  anchor: z.string().optional(),
  expectEscalation: z.boolean().optional(),
})
type Case = z.infer<typeof Case>
const Dataset = z.object({ version: z.string(), corpus: z.string(), cases: z.array(Case) })

const { values: args } = parseArgs({
  options: {
    'dry-run': { type: 'boolean', default: false },
    mock: { type: 'boolean', default: false },
    split: { type: 'string' },
    variant: { type: 'string' },
    limit: { type: 'string' },
    json: { type: 'boolean', default: false },
    log: { type: 'string' },
  },
})
const mock = args['dry-run'] || args.mock

const dir = mkdtempSync(join(tmpdir(), 'lg-eval-judge-'))
process.env.LG_DB_PATH = join(dir, 'eval.db')
const { and, eq } = await import('drizzle-orm')
const { db } = await import('../../server/db.ts')
const { articles, sourceSections, webSources } = await import('../../server/schema.ts')
const { askAgentWithUsage, judgeAgainst, JUDGE_MODEL, loadSources } = await import('../../server/judge.ts')
const { judgePdfNote } = await import('../../server/pdfJudge.ts')
const { indexSource, INLINE_BUDGET_CHARS, sectionWindow } = await import('../../server/sourceIndex.ts')
const { loadWebSource } = await import('../../server/webSources.ts')
const { normalizeTitle } = await import('../../server/wikipedia.ts')
const { toSafeWebUrl } = await import('../../shared/webUrl.ts')

const root = join(import.meta.dirname, '..', '..')
const dataset = Dataset.parse(JSON.parse(readFileSync(join(import.meta.dirname, 'dataset.json'), 'utf8')))
const corpusData = loadDataset(join(root, dataset.corpus))
const docs = new Map(corpus(corpusData).map((d) => [d.id, d]))
const docOf = (c: Case): CorpusDoc => {
  const doc = docs.get(c.doc)
  if (!doc) { throw new Error(`${c.id}: no document ${c.doc}`) }
  return doc
}
const blockText = (doc: CorpusDoc, id: string) => doc.sections.flatMap((s) => s.blocks).find((b) => b.id === id)?.text ?? ''

// Each corpus document as a cached Wikipedia article, a Web Source, and an indexed PDF.
const at = new Date().toISOString()
const pdfDocIds = new Map<string, string>()
for (const doc of docs.values()) {
  const html = documentHtml(doc)
  db.insert(articles).values({ title: normalizeTitle(doc.title), html, canonicalUrl: `eval:${doc.id}`, fetchedAt: at, revision: 1 }).run()
  db.insert(webSources)
    .values({
      id: `j1-${doc.id}`,
      urlKey: `j1-${doc.id}`,
      url: toSafeWebUrl(`https://example.com/${doc.id}`),
      title: doc.title,
      html,
      contentHash: `j1-${doc.id}`,
      captureMethod: 'server_fetch',
      capturedAt: at,
    })
    .run()
  pdfDocIds.set(doc.id, indexSource(parsedSource(doc, { kind: 'pdf', refKey: `j1:pdf:${doc.id}`, webSourceId: null })))
}

interface Call {
  pass: 1 | 2
  ms: number
  costUsd: number
  inputTokens: number
  outputTokens: number
  toolCalls: number
  passages: number
}

type Ask = typeof askAgent
const PASSAGES = z.object({ passages: z.array(z.unknown()) })

/** The real judge model through the Claude Agent SDK, recording each call's usage. */
const liveAsk = (calls: Array<Call>): Ask => async (system, schema, prompt, model, extra) => {
  const { output, usage } = await askAgentWithUsage(system, schema, prompt, model, extra)
  calls.push({
    pass: extra?.mcpServers ? 2 : 1,
    ms: usage.durationMs,
    costUsd: usage.costUsd,
    inputTokens: usage.inputTokens,
    outputTokens: usage.outputTokens,
    toolCalls: extra?.telemetry?.()['agent.tool_calls'] ?? 0,
    passages: PASSAGES.safeParse(output).data?.passages.length ?? 0,
  })
  return output
}

/**
 * 0 LLM calls. A judge that answers correctly exactly when the evidence is in front of it: in
 * Pass 1 when the prompt shows an evidence block, in Pass 2 always (its tools can reach any
 * block). It measures what the window and the escalation path allow, not what a model does.
 */
const mockAsk = (calls: Array<Call>, c: Case, doc: CorpusDoc): Ask => async (_system, schema, prompt, _model, extra) => {
  const pass = extra?.mcpServers ? 2 : 1
  const shown = c.evidence.find((id) => pass === 2 || prompt.includes(`[${id}] `))
  const quote = shown ? (/^.+?[.!?](?=\s|$)/u.exec(blockText(doc, shown))?.[0] ?? blockText(doc, shown)) : ''
  const output = shown && c.verdict !== 'not_addressed'
    ? { verdict: c.verdict, passages: [{ paragraphId: shown, quote }] }
    : { verdict: 'not_addressed', passages: [] }
  calls.push({ pass, ms: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, toolCalls: 0, passages: output.passages.length })
  return schema.parse(output)
}

interface CaseRun {
  id: string
  split: Split
  variant: Variant
  goldVerdict: string
  verdict: string | null
  error: string | null
  /** Whether the evidence block was in the Source shown in Pass 1. Null for not_addressed cases. */
  evidenceInWindow: boolean | null
  /** Whether a verified passage cites an evidence block. Null for not_addressed cases. */
  evidenceCited: boolean | null
  /** Evidence starts past the 60,000-char head that truncation keeps. */
  late: boolean
  escalated: boolean
  expectEscalation: boolean | null
  verifiedPassages: number
  returnedPassages: number
  wallMs: number
  calls: Array<Call>
}

const context = (c: Case, doc: CorpusDoc) =>
  c.split === 'wiki-long'
    ? `The statement is the learner's note about the concept "${c.term}".`
    : `The statement is the learner's note about the concept "${c.term}", written while reading the web article "${doc.title}".`

function sectionId(docId: string, key: string): number {
  const row = db.select({ id: sourceSections.id }).from(sourceSections).where(and(eq(sourceSections.docId, docId), eq(sourceSections.sectionKey, key))).get()
  if (!row) { throw new Error(`No section ${key}`) }
  return row.id
}

const hasEvidence = (sources: Array<Source>, c: Case) => sources.some((s) => s.paragraphs.some((p) => c.evidence.includes(p.id)))

async function runCase(c: Case, variant: Variant): Promise<CaseRun> {
  const doc = docOf(c)
  const calls: Array<Call> = []
  const ask = mock ? mockAsk(calls, c, doc) : liveAsk(calls)
  const queries = variant === 'candidate' ? [c.statement] : []
  const start = performance.now()
  let sources: Array<Source> = []
  let result: { verdict: string; sourcePassages: Array<SourcePassage> } | null = null
  let error: string | null = null
  try {
    if (c.split === 'wiki-long') {
      sources = await loadSources([doc.title], queries)
      result = await judgeAgainst(c.statement, context(c, doc), sources, ask)
    } else if (c.split === 'web-long') {
      const source = loadWebSource(`j1-${doc.id}`, queries)
      sources = source ? [source] : []
      result = await judgeAgainst(c.statement, context(c, doc), sources, ask)
    } else {
      const docId = pdfDocIds.get(doc.id) ?? ''
      const anchor = { sectionId: c.anchor ? sectionId(docId, c.anchor) : null }
      const window = sectionWindow(docId, { ...anchor, queries: [c.statement] })
      sources = window ? [window] : []
      result = await judgePdfNote(c.statement, context(c, doc), docId, anchor, ask)
    }
  } catch (error_) {
    error = error_ instanceof Error ? error_.message : String(error_)
  }
  const wallMs = performance.now() - start
  const addressed = c.verdict !== 'not_addressed' && c.evidence.length > 0
  return {
    id: c.id,
    split: c.split,
    variant,
    goldVerdict: c.verdict,
    verdict: result?.verdict ?? null,
    error,
    evidenceInWindow: addressed ? hasEvidence(sources, c) : null,
    evidenceCited: addressed ? (result?.sourcePassages.some((p) => c.evidence.includes(p.paragraphId)) ?? false) : null,
    late: c.evidence.some((id) => offsetOf(doc, id) + blockText(doc, id).length > INLINE_BUDGET_CHARS),
    escalated: calls.some((call) => call.pass === 2),
    expectEscalation: c.expectEscalation ?? null,
    verifiedPassages: result?.sourcePassages.length ?? 0,
    returnedPassages: calls.at(-1)?.passages ?? 0,
    wallMs,
    calls,
  }
}

const mean = (xs: Array<number>) => (xs.length === 0 ? Number.NaN : xs.reduce((a, b) => a + b, 0) / xs.length)
const rate = (xs: Array<boolean | null>) => mean(xs.flatMap((x) => (x === null ? [] : [Number(x)])))
const f = (x: number, digits = 3) => (Number.isNaN(x) ? '–' : x.toFixed(digits))
function percentile(xs: Array<number>, p: number): number {
  if (xs.length === 0) { return Number.NaN }
  const sorted = xs.toSorted((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]
}

function summarize(runs: Array<CaseRun>) {
  const cost = runs.map((r) => r.calls.reduce((n, c) => n + c.costUsd, 0))
  const pdf = runs.filter((r) => r.expectEscalation !== null)
  const returned = runs.reduce((n, r) => n + r.returnedPassages, 0)
  return {
    n: runs.length,
    late: runs.filter((r) => r.late).length,
    errors: runs.filter((r) => r.error).length,
    accuracy: rate(runs.map((r) => r.verdict === r.goldVerdict)),
    evidenceInWindow: rate(runs.map((r) => r.evidenceInWindow)),
    evidenceCited: rate(runs.map((r) => r.evidenceCited)),
    grounding: returned === 0 ? Number.NaN : runs.reduce((n, r) => n + r.verifiedPassages, 0) / returned,
    escalationRate: pdf.length === 0 ? Number.NaN : rate(pdf.map((r) => r.escalated)),
    escalationAppropriate: pdf.length === 0 ? Number.NaN : rate(pdf.map((r) => r.escalated === r.expectEscalation)),
    pass1Accuracy: rate(pdf.map((r) => (r.escalated ? null : r.verdict === r.goldVerdict))),
    pass2Accuracy: rate(pdf.map((r) => (r.escalated ? r.verdict === r.goldVerdict : null))),
    p50Ms: percentile(runs.map((r) => r.wallMs), 50),
    p95Ms: percentile(runs.map((r) => r.wallMs), 95),
    avgCostUsd: mean(cost),
    totalCostUsd: cost.reduce((a, b) => a + b, 0),
    callsPerCase: mean(runs.map((r) => r.calls.length)),
    toolCallsPerCase: mean(runs.map((r) => r.calls.reduce((n, c) => n + c.toolCalls, 0))),
  }
}

/** Paired candidate − champion accuracy over the same cases, with its standard error. */
function pairedDelta(runs: Array<CaseRun>, split: Split) {
  const byId = (v: Variant) =>
    new Map(runs.flatMap((r): Array<[string, number]> => (r.split === split && r.variant === v ? [[r.id, r.verdict === r.goldVerdict ? 1 : 0]] : [])))
  const champion = byId('champion')
  const diffs = [...byId('candidate')].flatMap(([id, x]) => (champion.has(id) ? [x - (champion.get(id) ?? 0)] : []))
  if (diffs.length < 2) { return null }
  const m = mean(diffs)
  const sd = Math.sqrt(diffs.reduce((n, d) => n + (d - m) ** 2, 0) / (diffs.length - 1))
  return { delta: m, se: sd / Math.sqrt(diffs.length), n: diffs.length }
}

const splits = args.split ? args.split.split(',').map((s) => Split.parse(s.trim())) : [...SPLITS]
const longVariants: Array<Variant> = args.variant ? [Variant.parse(args.variant)] : ['champion', 'candidate']
const limit = args.limit ? Number(args.limit) : Number.POSITIVE_INFINITY

const plan: Array<[Case, Variant]> = []
for (const split of splits) {
  const cases = dataset.cases.filter((c) => c.split === split).slice(0, limit)
  const variants: Array<Variant> = split.startsWith('pdf') ? ['two-pass'] : longVariants
  for (const c of cases) { for (const v of variants) { plan.push([c, v]) } }
}
if (!mock) { console.error(`Live run: ${plan.length} judgments on ${JUDGE_MODEL} through the Claude Agent SDK.`) }

const runs: Array<CaseRun> = []
for (const [c, v] of plan) { runs.push(await runCase(c, v)) }

const groups = splits.flatMap((split) =>
  [...new Set(runs.flatMap((r) => (r.split === split ? [r.variant] : [])))].map((variant) => ({
    split,
    variant,
    ...summarize(runs.filter((r) => r.split === split && r.variant === variant)),
  })),
)
const deltas = splits.filter((s) => !s.startsWith('pdf')).flatMap((split) => {
  const d = pairedDelta(runs, split)
  return d ? [{ split, ...d }] : []
})

const report = {
  at: new Date().toISOString(),
  datasetVersion: dataset.version,
  corpusVersion: corpusData.version,
  mode: mock ? 'mock' : 'live',
  model: mock ? 'oracle-mock' : JUDGE_MODEL,
  label: args.log ?? null,
  groups,
  deltas,
  runs: runs.map(({ calls, ...r }) => ({ ...r, calls: calls.length })),
}

if (args.json) {
  console.log(JSON.stringify(report, null, 2))
} else {
  console.log(`J1 ${dataset.version} on corpus ${corpusData.version}, mode ${report.mode}, model ${report.model}\n`)
  console.log('| Dataset | Split | Variant | n | late | Verdict Acc | Evidence in window | Evidence cited | Grounding | Esc rate | Esc appropriate | Acc Pass 1 | Acc Pass 2 | p50 ms | p95 ms | Avg $ | Total $ | Calls/case | Errors |')
  console.log('|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|')
  for (const g of groups) {
    console.log(
      `| ${dataset.version} | ${g.split} | ${g.variant} | ${g.n} | ${g.late} | ${f(g.accuracy)} | ${f(g.evidenceInWindow)} | ${f(g.evidenceCited)} | ${f(g.grounding)} | ${f(g.escalationRate)} | ${f(g.escalationAppropriate)} | ${f(g.pass1Accuracy)} | ${f(g.pass2Accuracy)} | ${f(g.p50Ms, 0)} | ${f(g.p95Ms, 0)} | ${f(g.avgCostUsd, 4)} | ${f(g.totalCostUsd, 4)} | ${f(g.callsPerCase, 2)} | ${g.errors} |`,
    )
  }
  if (deltas.length > 0) {
    console.log('\n| Split | Δ Verdict Acc (candidate − champion) ± SE, paired | n | outside 2 SE |')
    console.log('|---|---:|---:|---|')
    for (const d of deltas) { console.log(`| ${d.split} | ${f(d.delta)} ± ${f(d.se)} | ${d.n} | ${Math.abs(d.delta) > 2 * d.se ? 'yes' : 'no'} |`) }
  }
  for (const r of runs.filter((x) => x.error)) { console.log(`\nerror ${r.id} ${r.variant}: ${r.error}`) }
}

if (args.log !== undefined) { appendFileSync(join(import.meta.dirname, 'experiments.jsonl'), `${JSON.stringify(report)}\n`) }

db.$client.close()
rmSync(dir, { recursive: true, force: true })
