// R1: retrieval quality and latency of searchBlocks on a fixed corpus. 0 LLM calls.
// Usage: npm run eval:retrieval -- [--split dev|holdout] [--repeat 5] [--show-misses] [--json] [--log <label>]
import { appendFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { charsOf, corpus, loadDataset, parsedSource, Split, Stratum } from './corpus.ts'
import type { RetrievalCase } from './corpus.ts'

const { values: args } = parseArgs({
  options: {
    split: { type: 'string' },
    repeat: { type: 'string', default: '5' },
    'show-misses': { type: 'boolean', default: false },
    json: { type: 'boolean', default: false },
    log: { type: 'string' },
  },
})

const dir = mkdtempSync(join(tmpdir(), 'lg-eval-retrieval-'))
process.env.LG_DB_PATH = join(dir, 'eval.db')
const { db } = await import('../../server/db.ts')
const { baseBlockId, INLINE_BUDGET_CHARS, indexSource, SEARCH_TEXT_VERSION, searchBlocks } = await import('../../server/sourceIndex.ts')

const K = 20
const PARAPHRASE_RECALL_TRIGGER = 0.85
const FORM_MISS_TRIGGER = 0.1

interface CaseResult {
  case: RetrievalCase
  ranked: Array<string>
  /** Median of the repeated runs, in ms. */
  ms: number
}

const recallAt = (r: CaseResult, k: number) => r.case.gold.filter((g) => r.ranked.slice(0, k).includes(g)).length / r.case.gold.length
const reciprocalRank = (r: CaseResult) => {
  const at = r.ranked.findIndex((id) => r.case.gold.includes(id))
  return at < 0 ? 0 : 1 / (at + 1)
}
const mean = (xs: Array<number>) => (xs.length === 0 ? 0 : xs.reduce((a, b) => a + b, 0) / xs.length)
const f = (x: number) => x.toFixed(3)
/** Nearest-rank percentile. */
function percentile(xs: Array<number>, p: number): number {
  if (xs.length === 0) { return 0 }
  const sorted = xs.toSorted((a, b) => a - b)
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)]
}

interface Metrics {
  n: number
  recall8: number
  recall20: number
  mrr: number
  p50Ms: number
  p95Ms: number
}

function metrics(results: Array<CaseResult>): Metrics {
  const ms = results.map((r) => r.ms)
  return {
    n: results.length,
    recall8: mean(results.map((r) => recallAt(r, 8))),
    recall20: mean(results.map((r) => recallAt(r, K))),
    mrr: mean(results.map(reciprocalRank)),
    p50Ms: percentile(ms, 50),
    p95Ms: percentile(ms, 95),
  }
}

const dataset = loadDataset()
const docs = corpus(dataset)
const docIds = new Map<string, string>()
for (const doc of docs) {
  if (charsOf(doc) <= INLINE_BUDGET_CHARS) { throw new Error(`${doc.id} has ${charsOf(doc)} chars; R1 documents must pass ${INLINE_BUDGET_CHARS}`) }
  docIds.set(doc.id, indexSource(parsedSource(doc, { kind: 'pdf', refKey: `r1:${doc.id}`, webSourceId: null })))
}

const splits = args.split ? [Split.parse(args.split)] : Split.options
const repeat = Math.max(1, Number(args.repeat))
const cases = dataset.cases.filter((c) => splits.includes(c.split))
const search = (c: RetrievalCase) => searchBlocks({ docIds: [docIds.get(c.doc) ?? ''] }, [c.query], { limit: K })
for (const c of cases) { search(c) }

const results: Array<CaseResult> = cases.map((c) => {
  const times: Array<number> = []
  let ranked: Array<string> = []
  for (let i = 0; i < repeat; i++) {
    const start = performance.now()
    const { hits } = search(c)
    times.push(performance.now() - start)
    ranked = [...new Set(hits.map((h) => baseBlockId(h.blockId)))]
  }
  return { case: c, ranked, ms: percentile(times, 50) }
})

const isMiss = (r: CaseResult) => recallAt(r, K) < 1
interface SplitReport {
  split: string
  overall: Metrics
  strata: Record<string, Metrics>
  paraphraseRecall20: number
  embeddingsTrigger: boolean
  misses: number
  formMisses: number
  formMissShare: number
  trigramTrigger: boolean
}

const reports: Array<SplitReport> = splits.map((split) => {
  const inSplit = results.filter((r) => r.case.split === split)
  const strata = Object.fromEntries(Stratum.options.map((s) => [s, metrics(inSplit.filter((r) => r.case.stratum === s))]))
  const misses = inSplit.filter(isMiss)
  const formMisses = misses.filter((r) => r.case.form).length
  const formMissShare = misses.length === 0 ? 0 : formMisses / misses.length
  return {
    split,
    overall: metrics(inSplit),
    strata,
    paraphraseRecall20: strata.paraphrase.recall20,
    embeddingsTrigger: strata.paraphrase.recall20 < PARAPHRASE_RECALL_TRIGGER,
    misses: misses.length,
    formMisses,
    formMissShare,
    trigramTrigger: formMissShare > FORM_MISS_TRIGGER,
  }
})

const run = {
  at: new Date().toISOString(),
  datasetVersion: dataset.version,
  searchTextVersion: SEARCH_TEXT_VERSION,
  label: args.log ?? null,
  docs: docs.map((d) => ({ id: d.id, chars: charsOf(d), blocks: d.sections.reduce((n, s) => n + s.blocks.length, 0) })),
  repeat,
  reports,
}

if (args.json) {
  console.log(JSON.stringify(run, null, 2))
} else {
  const row = (split: string, group: string, m: Metrics) =>
    `| ${dataset.version} | ${split} | ${group} | ${m.n} | ${f(m.recall8)} | ${f(m.recall20)} | ${f(m.mrr)} | ${m.p50Ms.toFixed(2)} | ${m.p95Ms.toFixed(2)} |`
  console.log(`R1 ${dataset.version}, SEARCH_TEXT_VERSION ${SEARCH_TEXT_VERSION}, ${run.docs.map((d) => `${d.id} ${d.chars} chars / ${d.blocks} blocks`).join(', ')}, latency median of ${repeat} runs per query\n`)
  console.log('| Dataset | Split | Stratum | n | Recall@8 | Recall@20 | MRR | p50 ms | p95 ms |')
  console.log('|---|---|---|---:|---:|---:|---:|---:|---:|')
  for (const r of reports) {
    for (const [s, m] of Object.entries(r.strata)) { console.log(row(r.split, s, m)) }
    console.log(row(r.split, '**overall**', r.overall))
  }
  console.log('\n§8 triggers (decide on holdout):\n')
  console.log('| Split | paraphrase Recall@20 | < 0.85 (embeddings condition 1) | misses @20 | partial-word/formula misses | share | > 10% (trigram) |')
  console.log('|---|---:|---|---:|---:|---:|---|')
  for (const r of reports) {
    console.log(
      `| ${r.split} | ${f(r.paraphraseRecall20)} | ${r.embeddingsTrigger ? 'TRIPPED' : 'no'} | ${r.misses} | ${r.formMisses} | ${(r.formMissShare * 100).toFixed(0)}% | ${r.trigramTrigger ? 'TRIPPED' : 'no'} |`,
    )
  }
  if (args['show-misses']) {
    console.log('\nDev misses @20 (holdout stays aggregate-only):\n')
    for (const r of results.filter((x) => x.case.split === 'dev' && isMiss(x))) {
      console.log(`- ${r.case.id} [${r.case.stratum}${r.case.form ? `, ${r.case.form}` : ''}] "${r.case.query}" gold ${r.case.gold.join(',')} top3 ${r.ranked.slice(0, 3).join(',') || '(none)'}`)
    }
  }
}

if (args.log !== undefined) {
  appendFileSync(join(import.meta.dirname, 'experiments.jsonl'), `${JSON.stringify(run)}\n`)
}

db.$client.close()
rmSync(dir, { recursive: true, force: true })
