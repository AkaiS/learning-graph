// How well, how fast, and at what cost Note Judgment finds the passages of a whole textbook that
// support or contradict a Note: the app's word index against an agent with only grep and read.
// Usage: npm run eval:textbook -- [--mock] [--notes v1,p2] [--limit <per kind>] [--variant app,plain-search]
//          [--section none,given] [--from <runs file>] [--json] [--log <label>] | --check-marks
// Without --mock (alias --dry-run) or --check-marks, each judgment goes to the Claude Agent SDK and is billed.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { Verdict } from '../../shared/types.ts'
import type { askAgent } from '../../server/judge.ts'
import { blockFinder, blockIdsIn, Dataset, KINDS, mean, pairedDelta, percentile, placeNote, scoreOutcome, sum, traceAgent } from './score.ts'
import type { PlacedNote, Score } from './score.ts'

const VARIANTS = ['app', 'plain-search'] as const
const SECTIONS = ['none', 'given'] as const
type Variant = (typeof VARIANTS)[number]
type Section = (typeof SECTIONS)[number]

const { values: args } = parseArgs({
  options: {
    mock: { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false },
    'check-marks': { type: 'boolean', default: false },
    notes: { type: 'string' },
    limit: { type: 'string' },
    variant: { type: 'string' },
    section: { type: 'string' },
    from: { type: 'string' },
    json: { type: 'boolean', default: false },
    log: { type: 'string' },
  },
})
const mock = args.mock || args['dry-run']
if (mock && args.log !== undefined) { throw new Error('experiments.jsonl holds live runs only. Drop --log or --mock.') }

const dir = mkdtempSync(join(tmpdir(), 'lg-textbook-'))
process.env.LG_DB_PATH = join(dir, 'app.db')
const { db } = await import('../../server/db.ts')
const { askAgentWithUsage, JUDGE_MODEL } = await import('../../server/judge.ts')
const { judgePdfNote } = await import('../../server/pdfJudge.ts')
const { openBook } = await import('./book.ts')
const { judgeWithBookFile, writeBookFile } = await import('./bookFile.ts')

const dataset = Dataset.parse(JSON.parse(readFileSync(join(import.meta.dirname, 'dataset.json'), 'utf8')))
const book = await openBook()
const bookFile = writeBookFile(book, join(dir, 'book', 'book.txt'))
const blockById = new Map(book.blocks.map((b) => [b.id, b]))
const finder = blockFinder(book.blocks)
const placed = dataset.notes.map((note) => placeNote(note, finder))

const Call = z.object({
  /** Whole time inside the ask, with the Claude Code process starting up. */
  askMs: z.number(),
  toolMs: z.number(),
  costUsd: z.number(),
  outputTokens: z.number(),
  turns: z.number(),
  tools: z.array(z.object({ name: z.string(), input: z.unknown() })),
})
type Call = z.infer<typeof Call>

const Run = z.object({
  /** Names the input: a saved run is reused only for the same Note text, section, model, and parse. */
  key: z.string(),
  id: z.string(),
  variant: z.enum(VARIANTS),
  section: z.enum(SECTIONS),
  verdict: z.nullable(Verdict),
  error: z.string().nullable(),
  cited: z.array(z.object({ id: z.string(), quote: z.string() })),
  shown: z.array(z.string()),
  wallMs: z.number(),
  calls: z.array(Call),
})
type Run = z.infer<typeof Run>

type Ask = typeof askAgent

/** The production model call, recording each call's time, cost, and tools, and the blocks it showed. */
const liveAsk = (calls: Array<Call>, shown: Set<string>): Ask => async (system, schema, prompt, model, extra) => {
  const trace = traceAgent(() => performance.now())
  for (const id of blockIdsIn(prompt)) { shown.add(id) }
  const start = performance.now()
  const call: Call = { askMs: 0, toolMs: 0, costUsd: 0, outputTokens: 0, turns: 0, tools: trace.tools }
  calls.push(call)
  try {
    const { output, usage } = await askAgentWithUsage(system, schema, prompt, model, { ...extra, onMessage: trace.onMessage })
    call.costUsd = usage.costUsd
    call.outputTokens = usage.outputTokens
    return output
  } finally {
    call.askMs = performance.now() - start
    call.toolMs = trace.toolMs()
    call.turns = trace.turns()
    for (const id of trace.shown) { shown.add(id) }
  }
}

/** 0 model calls. Answers right when a marked block is in the prompt, or when the call has tools that could reach one. */
const mockAsk = (calls: Array<Call>, shown: Set<string>, { note, passages }: PlacedNote): Ask => async (_system, schema, prompt, _model, extra) => {
  const inPrompt = new Set(blockIdsIn(prompt))
  for (const id of inPrompt) { shown.add(id) }
  const reachable = passages.flatMap((p) => p.ids).filter((id) => extra?.mcpServers !== undefined || inPrompt.has(id))
  calls.push({ askMs: 0, toolMs: 0, costUsd: 0, outputTokens: 0, turns: 0, tools: [] })
  const cited = reachable.slice(0, 1).map((id) => ({ paragraphId: id, quote: blockById.get(id)?.text.slice(0, 80).trim() ?? '' }))
  return schema.parse({ verdict: cited.length > 0 ? note.expected : 'not_addressed', passages: cited })
}

const runKey = ({ note }: PlacedNote, variant: Variant, section: Section) =>
  createHash('sha256')
    .update([mock ? 'mock' : JUDGE_MODEL, note.id, variant, section, note.statement, note.home.id, book.facts.parseHash].join('\n'))
    .digest('hex')
    .slice(0, 16)

async function judge(p: PlacedNote, variant: Variant, section: Section): Promise<Run> {
  const { note } = p
  const calls: Array<Call> = []
  const shown = new Set<string>()
  const ask = mock ? mockAsk(calls, shown, p) : liveAsk(calls, shown)
  // The context sentence of an unlinked Note on a PDF (noteJudgeInput in server/noteRoutes.ts).
  const context = `The statement is the learner's note written while reading the web article "${book.title}".`
  const sectionId = section === 'given' ? (blockById.get(p.homeId)?.sectionId ?? null) : null
  const run: Run = { key: runKey(p, variant, section), id: note.id, variant, section, verdict: null, error: null, cited: [], shown: [], wallMs: 0, calls }
  const start = performance.now()
  try {
    const result =
      variant === 'app'
        ? await judgePdfNote(note.statement, context, book.docId, { sectionId }, ask)
        : await judgeWithBookFile(note.statement, context, bookFile, sectionId, ask)
    run.verdict = result.verdict
    run.cited = result.sourcePassages.map((s) => ({ id: s.paragraphId, quote: s.quote }))
  } catch (error) {
    run.error = error instanceof Error ? error.message : String(error)
  }
  run.wallMs = performance.now() - start
  run.shown = [...shown]
  return run
}

interface Row {
  run: Run
  placed: PlacedNote
  score: Score
  costUsd: number
  /** Tool time, plus the app's own work outside its model calls (picking the window and the seed). */
  searchMs: number
  modelMs: number
}

function toRow(run: Run, p: PlacedNote): Row {
  const askMs = sum(run.calls.map((c) => c.askMs))
  const toolMs = sum(run.calls.map((c) => c.toolMs))
  return { run, placed: p, score: scoreOutcome(p, run), costUsd: sum(run.calls.map((c) => c.costUsd)), searchMs: run.wallMs - askMs + toolMs, modelMs: askMs - toolMs }
}

const share = (part: number, whole: number) => (whole === 0 ? null : part / whole)

function summarize(rows: Array<Row>) {
  const total = (pick: (s: Score) => number) => sum(rows.map((r) => pick(r.score)))
  const marked = rows.filter((r) => r.score.marks > 0)
  const times = (pick: (r: Row) => number) => ({ p50: percentile(rows.map(pick), 50), p95: percentile(rows.map(pick), 95) })
  const tools: Record<string, number> = {}
  for (const t of rows.flatMap((r) => r.run.calls.flatMap((c) => c.tools))) { tools[t.name] = (tools[t.name] ?? 0) + 1 }
  return {
    n: rows.length,
    errors: rows.filter((r) => r.run.error !== null).length,
    verdictRight: rows.filter((r) => r.score.verdictRight).length,
    flagged: rows.filter((r) => r.score.flagged).length,
    marks: total((s) => s.marks),
    found: total((s) => s.found),
    shown: total((s) => s.shown),
    stateMarks: total((s) => s.stateMarks),
    stateFound: total((s) => s.stateFound),
    /** Mean over Notes of the share of its marked passages found, so a Note with 12 marks counts once. */
    foundPerNote: marked.length === 0 ? null : mean(marked.map((r) => r.score.found / r.score.marks)),
    anyFound: marked.filter((r) => r.score.found > 0).length,
    markedNotes: marked.length,
    citedRight: total((s) => s.citedRight),
    citedRelated: total((s) => s.citedRelated),
    citedWrong: total((s) => s.citedWrong),
    citedUnmarked: total((s) => s.citedUnmarked.length),
    wallMs: times((r) => r.run.wallMs),
    searchMs: times((r) => r.searchMs),
    modelMs: times((r) => r.modelMs),
    costUsd: sum(rows.map((r) => r.costUsd)),
    agentCalls: mean(rows.map((r) => r.run.calls.length)),
    turns: mean(rows.map((r) => sum(r.run.calls.map((c) => c.turns)))),
    toolCalls: mean(rows.map((r) => sum(r.run.calls.map((c) => c.tools.length)))),
    tools,
  }
}

const METRICS = {
  'verdict right': (r: Row) => Number(r.score.verdictRight),
  'share of marked passages found': (r: Row) => share(r.score.found, r.score.marks),
  'total s': (r: Row) => r.run.wallMs / 1000,
  'cost $': (r: Row) => r.costUsd,
}

/** Paired differences on the same Notes: between variants with the same section, and between sections in one variant. */
function deltas(rows: Array<Row>) {
  const arm = ([variant, section]: readonly [Variant, Section], metric: (r: Row) => number | null) =>
    new Map(rows.flatMap((r): Array<[string, number]> => {
      const x = r.run.variant === variant && r.run.section === section ? metric(r) : null
      return x === null ? [] : [[r.run.id, x]]
    }))
  const pairs = [
    ...SECTIONS.map((s) => ({ name: `plain-search − app, section ${s}`, before: ['app', s] as const, after: ['plain-search', s] as const })),
    ...VARIANTS.map((v) => ({ name: `section given − none, ${v}`, before: [v, 'none'] as const, after: [v, 'given'] as const })),
  ]
  return pairs.flatMap(({ name, before, after }) =>
    Object.entries(METRICS).flatMap(([metric, pick]) => {
      const d = pairedDelta(arm(before, pick), arm(after, pick))
      return d ? [{ name, metric, ...d }] : []
    }),
  )
}

const of = (part: number, whole: number) => (whole === 0 ? '–' : `${(part / whole).toFixed(2)} (${part}/${whole})`)
const seconds = ({ p50, p95 }: { p50: number; p95: number }) => `${(p50 / 1000).toFixed(2)} / ${(p95 / 1000).toFixed(2)}`
const table = (head: Array<string>, rows: Array<Array<string | number>>) =>
  [head, head.map(() => '---'), ...rows].map((cells) => `| ${cells.join(' | ')} |`).join('\n')

function choices<T extends string>(raw: string | undefined, all: ReadonlyArray<T>): Array<T> {
  const picked = raw?.split(',').map((s) => s.trim())
  const unknown = picked?.filter((s) => !all.some((a) => a === s)) ?? []
  if (unknown.length > 0) { throw new Error(`Unknown: ${unknown.join(', ')}. Use: ${all.join(', ')}`) }
  return all.filter((a) => picked?.includes(a) ?? true)
}

function report(rows: Array<Row>) {
  const groups = SECTIONS.flatMap((section) =>
    VARIANTS.flatMap((variant) =>
      [...KINDS, 'all' as const].flatMap((kind) => {
        const own = rows.filter((r) => r.run.section === section && r.run.variant === variant && (kind === 'all' || r.placed.note.kind === kind))
        return own.length === 0 ? [] : [{ section, variant, kind, ...summarize(own) }]
      }),
    ),
  )
  return {
    at: new Date().toISOString(),
    label: args.log ?? null,
    commit: execFileSync('git', ['describe', '--always', '--dirty', '--abbrev=12'], { encoding: 'utf8', cwd: import.meta.dirname }).trim(),
    mode: mock ? 'mock' : 'live',
    model: mock ? 'mock' : JUDGE_MODEL,
    dataset: dataset.version,
    signedOff: dataset.signedOff,
    book: book.facts,
    marksFoundByAnchor: finder.moved.length,
    groups,
    deltas: deltas(rows),
    runs: rows.map(({ run, score, costUsd, searchMs, modelMs }) => ({
      id: run.id,
      variant: run.variant,
      section: run.section,
      verdict: run.verdict,
      error: run.error,
      cited: run.cited.map((c) => c.id),
      found: score.found,
      marks: score.marks,
      wallMs: Math.round(run.wallMs),
      searchMs: Math.round(searchMs),
      modelMs: Math.round(modelMs),
      costUsd,
      tools: run.calls.map((c) => c.tools.map((t) => t.name)),
    })),
  }
}

function printReport(r: ReturnType<typeof report>, rows: Array<Row>) {
  const { parser, parserVersion, pages, blocks, parseMs, indexMs } = r.book
  console.log(`Textbook ${r.dataset}${r.signedOff ? '' : ' (not signed off)'}, ${r.mode}, ${r.model}, commit ${r.commit}`)
  console.log(`Book: ${pages} pages, ${blocks} blocks, parser ${parser} ${parserVersion}, parsed in ${(parseMs / 1000).toFixed(2)} s, indexed in ${(indexMs / 1000).toFixed(2)} s\n`)
  console.log(table(
    ['Section', 'Variant', 'Kind', 'n', 'Verdict right', 'Flagged wrong', 'Marks found per Note', 'Marks found', 'Of those that state it', 'Any mark found', 'Marks shown', 'Cited right', 'Cited, related', 'Cited, unmarked', 'Errors'],
    r.groups.map((g) => [
      g.section, g.variant, g.kind, g.n, of(g.verdictRight, g.n), of(g.flagged, g.n), g.foundPerNote?.toFixed(2) ?? '–', of(g.found, g.marks), of(g.stateFound, g.stateMarks),
      of(g.anyFound, g.markedNotes), of(g.shown, g.marks), of(g.citedRight, g.citedRight + g.citedWrong + g.citedUnmarked), g.citedRelated, g.citedUnmarked, g.errors,
    ]),
  ))
  console.log()
  console.log(table(
    ['Section', 'Variant', 'Kind', 'n', 'Total s p50 / p95', 'Search s p50 / p95', 'Model s p50 / p95', 'Avg $', 'Total $', 'Agent calls', 'Turns', 'Tool calls', 'Tools used'],
    r.groups.map((g) => [
      g.section, g.variant, g.kind, g.n, seconds(g.wallMs), seconds(g.searchMs), seconds(g.modelMs), (g.costUsd / g.n).toFixed(4), g.costUsd.toFixed(3),
      g.agentCalls.toFixed(2), g.turns.toFixed(2), g.toolCalls.toFixed(2), Object.entries(g.tools).map(([name, n]) => `${name} ${n}`).join(', ') || 'none',
    ]),
  ))
  if (r.deltas.length > 0) {
    console.log()
    console.log(table(
      ['Paired difference', 'Metric', 'n', 'Δ ± SE', 'Outside 2 SE'],
      r.deltas.map((d) => [d.name, d.metric, d.n, `${d.delta.toFixed(3)} ± ${d.se.toFixed(3)}`, d.clear ? 'yes' : 'no, inconclusive']),
    ))
  }
  for (const { run, score, placed: p } of rows) {
    const name = `${run.id} ${run.variant} section=${run.section}`
    if (run.error) { console.log(`\nerror ${name}: ${run.error}`) }
    if (!score.verdictRight && !run.error) { console.log(`\nverdict ${name}: ${run.verdict}, expected ${p.note.expected}`) }
    if (score.citedUnmarked.length > 0) { console.log(`\nunmarked ${name}: ${score.citedUnmarked.join(', ')}`) }
  }
}

if (finder.moved.length > 0) { console.error(`${finder.moved.length} marks were found by their quote, because this parse gave their blocks new ids.`) }

if (args['check-marks']) {
  const related = sum(placed.map((p) => p.note.related.length))
  console.log(`${dataset.version}: ${placed.length} Notes, ${sum(placed.map((p) => p.passages.length))} marked and ${related} related passages, all found in this parse (${finder.moved.length} by quote).`)
} else {
  const wanted = choices(args.notes, placed.map((p) => p.note.id))
  const limit = args.limit ? Number(args.limit) : Number.POSITIVE_INFINITY
  const chosen = KINDS.flatMap((kind) => placed.filter((p) => p.note.kind === kind && wanted.includes(p.note.id)).slice(0, limit))
  const saved = new Map(
    args.from ? readFileSync(args.from, 'utf8').split('\n').filter(Boolean).map((line) => Run.parse(JSON.parse(line))).map((run) => [run.key, run]) : [],
  )
  const plan = chosen.flatMap((p) => choices(args.section, SECTIONS).flatMap((section) => choices(args.variant, VARIANTS).map((variant) => ({ p, variant, section }))))
  const missing = plan.filter(({ p, variant, section }) => !saved.has(runKey(p, variant, section))).length
  const runsDir = join(import.meta.dirname, 'runs')
  const runsFile = args.from ?? join(runsDir, `${new Date().toISOString().replaceAll(':', '-')}.jsonl`)
  if (!mock) {
    mkdirSync(runsDir, { recursive: true })
    console.error(`${plan.length} judgments, ${missing} of them live on ${JUDGE_MODEL}. Saved in ${runsFile}`)
  }

  const rows: Array<Row> = []
  for (const { p, variant, section } of plan) {
    let run = saved.get(runKey(p, variant, section))
    if (!run) {
      run = await judge(p, variant, section)
      if (!mock) { appendFileSync(runsFile, `${JSON.stringify(run)}\n`) }
    }
    rows.push(toRow(run, p))
  }
  const result = report(rows)
  if (args.json) { console.log(JSON.stringify(result, null, 2)) }
  else { printReport(result, rows) }
  if (args.log !== undefined) { appendFileSync(join(import.meta.dirname, 'experiments.jsonl'), `${JSON.stringify(result)}\n`) }
}

db.$client.close()
rmSync(dir, { recursive: true, force: true })
