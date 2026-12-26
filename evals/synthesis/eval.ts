// How well a Synthesis is checked against every Bound Source of its two Concept Nodes.
// Usage: npm run eval:synthesis -- [--mock] [--cases id,id] [--kind k,k] [--limit <per kind>] [--variant v,v]
//          [--repeat <n>] [--from <runs file>] [--parallel <n>] [--json] [--log <label> --hypothesis <text>] | --check-marks
// Without --mock (alias --dry-run) or --check-marks, each judgment goes to the Claude Agent SDK and is billed.
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import type { SourcePassage } from '../../shared/types.ts'
import type { AgentExtraOptions, askAgent } from '../../server/judge.ts'
import { Dataset, documentsOf, KINDS } from './dataset.ts'
import type { Mark } from './dataset.ts'
import { mean, Outcome, pairedDelta, percentile, place, placeCase, QUESTIONS, scoreOutcome, sum, verdictChanges } from './score.ts'
import type { PlacedCase, Score } from './score.ts'
import type { Edge, Variant } from './variants.ts'

const { values: args } = parseArgs({
  options: {
    mock: { type: 'boolean', default: false },
    'dry-run': { type: 'boolean', default: false },
    'check-marks': { type: 'boolean', default: false },
    cases: { type: 'string' },
    kind: { type: 'string' },
    limit: { type: 'string' },
    variant: { type: 'string' },
    repeat: { type: 'string', default: '1' },
    from: { type: 'string' },
    // Under the app's own limit of 5 model calls at once, so no judgment waits in its queue.
    parallel: { type: 'string', default: '4' },
    json: { type: 'boolean', default: false },
    log: { type: 'string' },
    hypothesis: { type: 'string' },
  },
})
const mock = args.mock || args['dry-run']
if (mock && args.log !== undefined) { throw new Error('experiments.jsonl holds live runs only. Drop --log or --mock.') }
if (args.log !== undefined && !args.hypothesis?.trim()) { throw new Error('--log needs --hypothesis <text>') }
const Count = z.coerce.number().int().positive()

const dir = mkdtempSync(join(tmpdir(), 'lg-synthesis-'))
process.env.LG_DB_PATH = join(dir, 'app.db')
const { db } = await import('../../server/db.ts')
const { edges, nodes } = await import('../../server/schema.ts')
const { bindSource } = await import('../../server/conceptSources.ts')
const { askAgentWithUsage, JUDGE_MODEL, JUDGE_SCHEMA } = await import('../../server/judge.ts')
const { SYNTHESIS_SCHEMA } = await import('../../server/synthesisJudge.ts')
const { saveDocuments } = await import('./sources.ts')
const { FACTS_SCHEMA, judgeWith, LINK_SCHEMA, promptOf, VARIANTS } = await import('./variants.ts')

const dataset = Dataset.parse(JSON.parse(readFileSync(join(import.meta.dirname, 'dataset.json'), 'utf8')))
const documents = await saveDocuments(dataset.documents)
const paragraphs = new Map([...documents].map(([id, d]) => [id, d.paragraphs]))
const placed = dataset.cases.map((c) => placeCase(c, paragraphs))

const document = (id: string) => {
  const doc = documents.get(id)
  if (!doc) { throw new Error(`No document ${id}`) }
  return doc
}
/** SourcePassage names a Wikipedia article by title and any other Source by its Web Source id. */
const documentIdOf = new Map([...documents.values()].map((d) => [d.webSourceId ?? d.title, d.id]))

const Call = z.object({
  /** Whole time inside the ask, with the Claude Code process starting up. */
  askMs: z.number(),
  costUsd: z.number(),
  inputTokens: z.number(),
  outputTokens: z.number(),
  promptChars: z.number(),
  /** Names the instructions and the prompt. */
  promptId: z.string(),
  /** The same prompt went out earlier in this run or in the `--from` runs, so the model may have read it from its cache for a tenth of the price. */
  sentBefore: z.boolean(),
  tools: z.array(z.string()),
})
type Call = z.infer<typeof Call>

const Run = z.object({
  /** Names the input: a saved run is reused only for the same statement, Sources, prompt, and model. */
  key: z.string(),
  id: z.string(),
  variant: z.enum(VARIANTS),
  repeat: z.number(),
  outcome: Outcome,
  wallMs: z.number(),
  calls: z.array(Call),
})
type Run = z.infer<typeof Run>

type Ask = typeof askAgent
interface Watch {
  calls: Array<Call>
  /** Called with each prompt and tool result. */
  saw: (text: string) => void
}

const sent = new Set<string>()
function newCall({ calls, saw }: Watch, system: string, prompt: string): Call {
  saw(prompt)
  const promptId = createHash('sha256').update(system).update(prompt).digest('hex').slice(0, 16)
  const call: Call = { askMs: 0, costUsd: 0, inputTokens: 0, outputTokens: 0, promptChars: prompt.length, promptId, sentBefore: sent.has(promptId), tools: [] }
  sent.add(promptId)
  calls.push(call)
  return call
}

const ToolResult = z.object({ content: z.array(z.looseObject({ text: z.string().optional() })) })
interface RegisteredTool {
  handler: (...input: Array<unknown>) => Promise<z.infer<typeof ToolResult>>
}
/** The MCP server keeps its tools in a private field. This stops the run when an SDK update moves them. */
const ToolServer = z.looseObject({
  _registeredTools: z.record(z.string(), z.custom<RegisteredTool>((t) => z.looseObject({ handler: z.function() }).safeParse(t).success)),
})

/** Records the source tools' names and results. The SDK reports neither to the caller, so this wraps their handlers. */
function watchTools(extra: AgentExtraOptions | undefined, call: Call, saw: Watch['saw']) {
  for (const server of Object.values(extra?.mcpServers ?? {})) {
    for (const [name, registered] of Object.entries(ToolServer.parse(server.instance)._registeredTools)) {
      const { handler } = registered
      registered.handler = async (...input) => {
        const result = await handler(...input)
        call.tools.push(name)
        saw(result.content.map((c) => c.text ?? '').join('\n'))
        return result
      }
    }
  }
}

/** The production model call, recording each call's time, cost, and tools. */
const liveAsk = (watch: Watch): Ask => async (system, schema, prompt, model, extra) => {
  const call = newCall(watch, system, prompt)
  watchTools(extra, call, watch.saw)
  const start = performance.now()
  try {
    const { output, usage } = await askAgentWithUsage(system, schema, prompt, model, extra)
    call.costUsd = usage.costUsd
    call.inputTokens = usage.inputTokens
    call.outputTokens = usage.outputTokens
    return output
  } finally {
    call.askMs = performance.now() - start
  }
}

/** 0 model calls. Reads the marks that are in the prompt, or all of them when the call has tools, and judges as marked. */
const mockAsk = (watch: Watch, { case: c, facts, linkMarks }: PlacedCase): Ask => async (system, schema, prompt, _model, extra) => {
  newCall(watch, system, prompt)
  const read = (marks: PlacedCase['linkMarks']) =>
    marks
      .filter((m) => extra?.mcpServers !== undefined || prompt.includes(m.quote))
      .map((m) => ({ paragraphId: m.at.slice(m.document.length + 1), quote: m.quote, stance: m.stance }))
  const parts = { facts: facts.map((f, i) => ({ claim: c.facts[i].claim, passages: read(f.marks) })), link: { status: c.link, step: c.step ?? null } }
  const asks = (known: z.ZodType) => Object.is(schema, known)
  if (asks(SYNTHESIS_SCHEMA)) { return schema.parse({ ...parts, link: { ...parts.link, passages: read(linkMarks) } }) }
  if (asks(FACTS_SCHEMA)) { return schema.parse({ facts: parts.facts, linkPassages: read(linkMarks) }) }
  if (asks(LINK_SCHEMA)) { return schema.parse(parts.link) }
  if (!asks(JUDGE_SCHEMA)) { throw new Error('The mock does not know this schema') }
  const all = parts.facts.filter((_, i) => facts[i].marks.length > 0)
  const complete = all.length > 0 && all.every((f) => f.passages.length > 0)
  const passages = parts.facts.flatMap((f) => f.passages.slice(0, 1))
  return schema.parse({ verdict: complete ? c.expected : passages.length > 0 ? 'partially_correct' : 'not_addressed', passages })
}

function insertNode(side: { term: string; documents: Array<string> }) {
  const id = randomUUID()
  db.insert(nodes).values({ id, term: side.term, x: 0, y: 0, createdAt: new Date().toISOString() }).run()
  let row = null
  for (const doc of side.documents) { row = bindSource(id, document(doc).sourceId)?.node }
  if (!row) { throw new Error(`Could not bind the Sources of ${side.term}`) }
  return row
}

const edgeOf = new Map(
  placed.map(({ case: c }): [string, Edge] => {
    const source = insertNode(c.a)
    const target = insertNode(c.b)
    const row = db
      .insert(edges)
      .values({
        id: randomUUID(), sourceId: source.id, targetId: target.id, description: c.statement,
        evidenceArticle: c.evidence ? document(c.evidence).title : null, createdAt: new Date().toISOString(),
      })
      .returning()
      .get()
    return [c.id, { row, statement: c.statement, source, target }]
  }),
)

const runKey = ({ case: c }: PlacedCase, variant: Variant, repeat: number) =>
  createHash('sha256')
    .update([JUDGE_MODEL, c.id, variant, String(repeat), c.statement, c.a.term, c.b.term, ...documentsOf(c), promptOf(variant)].join('\n'))
    .digest('hex')
    .slice(0, 16)

type Passage = SourcePassage & { stance?: 'supports' | 'contradicts' | 'related' }
const cite = (p: Passage) => {
  const id = documentIdOf.get(p.webSourceId ?? p.articleTitle)
  if (!id) { throw new Error(`The judge cited ${p.articleTitle}, which is not in the dataset`) }
  return { at: place(id, p.paragraphId), quote: p.quote, stance: p.stance ?? null }
}

async function judge(p: PlacedCase, variant: Variant, repeat: number): Promise<Run> {
  const calls: Array<Call> = []
  const shown = new Set<string>()
  const marks: Array<Mark & { at: string }> = [...p.facts.flatMap((f) => f.marks), ...p.linkMarks]
  const saw = (text: string) => {
    for (const m of marks) { if (text.includes(m.quote)) { shown.add(m.at) } }
  }
  const watch: Watch = { calls, saw }
  const edge = edgeOf.get(p.case.id)
  if (!edge) { throw new Error(`No edge for ${p.case.id}`) }
  const outcome: Outcome = { verdict: null, error: null, cited: [], parts: null, shown: [] }
  const start = performance.now()
  try {
    const result = await judgeWith(variant, edge, mock ? mockAsk(watch, p) : liveAsk(watch))
    outcome.verdict = result.verdict
    outcome.cited = result.sourcePassages.map(cite)
    if ('facts' in result) {
      const { facts, link } = result
      outcome.parts = {
        facts: facts.map((f) => ({ claim: f.claim, status: f.status, cited: f.passages.map(cite) })),
        link: { status: link.status, step: link.step, cited: link.passages.map(cite) },
      }
    }
  } catch (error) {
    outcome.error = error instanceof Error ? error.message : String(error)
  }
  const wallMs = performance.now() - start
  outcome.shown = [...shown]
  return { key: runKey(p, variant, repeat), id: p.case.id, variant, repeat, outcome, wallMs, calls }
}

interface Row {
  run: Run
  placed: PlacedCase
  score: Score
  costUsd: number
}

/** What the judgment costs a learner. Null when a prompt came from the cache only because this suite had sent it before. */
const firstTimeCost = (r: Row) => (r.run.calls.some((c) => c.sentBefore) ? null : r.costUsd)

const isWikipediaOnly = ({ case: c }: PlacedCase) => documentsOf(c).every((d) => document(d).webSourceId === null)

function summarize(rows: Array<Row>) {
  const total = (pick: (s: Score) => number) => sum(rows.map((r) => pick(r.score)))
  const graded = rows.filter((r) => r.score.verdictRight !== null)
  const parted = rows.filter((r) => r.score.factsStance !== null)
  const tools: Record<string, number> = {}
  for (const name of rows.flatMap((r) => r.run.calls.flatMap((c) => c.tools))) { tools[name] = (tools[name] ?? 0) + 1 }
  const wall = rows.map((r) => r.run.wallMs)
  const costs = rows.flatMap((r) => firstTimeCost(r) ?? [])
  return {
    n: rows.length,
    errors: rows.filter((r) => r.run.outcome.error !== null).length,
    graded: graded.length,
    verdictRight: graded.filter((r) => r.score.verdictRight).length,
    facts: total((s) => s.facts),
    factsFound: total((s) => s.factsFound),
    factsShown: total((s) => s.factsShown),
    /** Null when no run in the group returns the two parts. */
    parts: parted.length === 0
      ? null
      : {
          n: parted.length,
          facts: sum(parted.map((r) => r.score.facts)),
          factsStance: sum(parted.map((r) => r.score.factsStance ?? 0)),
          linkRight: parted.filter((r) => r.score.linkRight).length,
        },
    questions: QUESTIONS.map(({ name, asks, yes }) => {
      const asked = rows.filter((r) => asks(r.placed.case))
      return { name, n: asked.length, yes: asked.filter((r) => yes(r.score)).length }
    }),
    citedRight: total((s) => s.citedRight),
    citedWrong: total((s) => s.citedWrong),
    citedUnmarked: total((s) => s.citedUnmarked.length),
    wallMs: { p50: percentile(wall, 50), p95: percentile(wall, 95) },
    /** The mean leaves out judgments that this suite made cheaper. The total is what the run was billed. */
    firstTimeCostUsd: costs.length === 0 ? null : { n: costs.length, mean: mean(costs) },
    costUsd: sum(rows.map((r) => r.costUsd)),
    calls: mean(rows.map((r) => r.run.calls.length)),
    toolCalls: mean(rows.map((r) => sum(r.run.calls.map((c) => c.tools.length)))),
    tools,
    repeats: verdictChanges(rows.map((r) => ({ group: r.run.id, verdict: r.run.outcome.verdict }))),
  }
}

const METRICS = {
  'verdict right': (r: Row) => (r.score.verdictRight === null ? null : Number(r.score.verdictRight)),
  'share of facts found': (r: Row) => (r.score.facts === 0 ? null : r.score.factsFound / r.score.facts),
  'total s': (r: Row) => r.run.wallMs / 1000,
  'cost $': firstTimeCost,
}
const COMPARED: Array<[Variant, Variant]> = [['champion', 'one-call'], ['champion', 'all-sources'], ['all-sources', 'one-call'], ['one-call', 'two-call']]

/** Paired differences on the same cases. Repeats of one case are averaged first, because they are not independent. */
function deltas(rows: Array<Row>) {
  const arm = (variant: Variant, metric: (r: Row) => number | null) => {
    const byCase = new Map<string, Array<number>>()
    for (const r of rows.filter((r) => r.run.variant === variant)) {
      const x = metric(r)
      if (x !== null) { byCase.set(r.run.id, [...(byCase.get(r.run.id) ?? []), x]) }
    }
    return new Map([...byCase].map(([id, xs]) => [id, mean(xs)]))
  }
  return COMPARED.flatMap(([before, after]) =>
    Object.entries(METRICS).flatMap(([metric, pick]) => {
      const d = pairedDelta(arm(before, pick), arm(after, pick))
      return d ? [{ name: `${after} − ${before}`, metric, ...d }] : []
    }),
  )
}

function report(rows: Array<Row>) {
  const groups = VARIANTS.flatMap((variant) => {
    const own = rows.filter((r) => r.run.variant === variant)
    const slices: Array<[string, Array<Row>]> = [
      ...KINDS.map((kind): [string, Array<Row>] => [kind, own.filter((r) => r.placed.case.kind === kind)]),
      ['every case with only Wikipedia', own.filter((r) => isWikipediaOnly(r.placed))],
      ['all', own],
    ]
    return slices.flatMap(([group, slice]) => (slice.length === 0 ? [] : [{ variant, group, ...summarize(slice) }]))
  })
  return {
    at: new Date().toISOString(),
    label: args.log ?? null,
    hypothesis: args.hypothesis ?? null,
    commit: execFileSync('git', ['describe', '--always', '--dirty', '--abbrev=12'], { encoding: 'utf8', cwd: import.meta.dirname }).trim(),
    mode: mock ? 'mock' : 'live',
    model: mock ? 'mock' : JUDGE_MODEL,
    dataset: dataset.version,
    signedOff: dataset.signedOff,
    groups,
    deltas: deltas(rows),
    runs: rows.map(({ run, score, costUsd }) => ({
      id: run.id,
      variant: run.variant,
      repeat: run.repeat,
      verdict: run.outcome.verdict,
      error: run.outcome.error,
      facts: run.outcome.parts?.facts.map((f) => f.status) ?? null,
      link: run.outcome.parts?.link.status ?? null,
      cited: run.outcome.cited.map((c) => c.at),
      factsFound: score.factsFound,
      bothSides: score.bothSides,
      wallMs: Math.round(run.wallMs),
      costUsd,
      tools: run.calls.map((c) => c.tools),
    })),
  }
}

const of = (part: number, whole: number) => (whole === 0 ? '–' : `${(part / whole).toFixed(2)} (${part}/${whole})`)
const table = (head: Array<string>, rows: Array<Array<string | number>>) =>
  [head, head.map(() => '---'), ...rows].map((cells) => `| ${cells.join(' | ')} |`).join('\n')

function printReport(r: ReturnType<typeof report>, rows: Array<Row>) {
  console.log(`Synthesis ${r.dataset}${r.signedOff ? '' : ' (not signed off)'}, ${r.mode}, ${r.model}, commit ${r.commit}\n`)
  console.log(table(
    ['Variant', 'Kind', 'n', 'Verdict right', 'Facts found', 'Facts shown', 'Facts with the right stance', 'Link read right', 'Cited right', 'Cited wrong', 'Cited, unmarked', 'Errors'],
    r.groups.map((g) => [
      g.variant, g.group, g.n, of(g.verdictRight, g.graded), of(g.factsFound, g.facts), of(g.factsShown, g.facts),
      g.parts ? of(g.parts.factsStance, g.parts.facts) : '–', g.parts ? of(g.parts.linkRight, g.parts.n) : '–',
      of(g.citedRight, g.citedRight + g.citedWrong + g.citedUnmarked), g.citedWrong, g.citedUnmarked, g.errors,
    ]),
  ))
  console.log()
  console.log(table(
    ['Variant', ...QUESTIONS.map((q) => q.name), 'Repeated cases whose verdict changed'],
    r.groups.filter((g) => g.group === 'all').map((g) => [g.variant, ...g.questions.map((q) => of(q.yes, q.n)), of(g.repeats.changed, g.repeats.repeated)]),
  ))
  console.log()
  console.log(table(
    ['Variant', 'Kind', 'n', 'Total s p50 / p95', 'Avg $ (n)', 'Total $', 'Agent calls', 'Tool calls', 'Tools used'],
    r.groups.map((g) => [
      g.variant, g.group, g.n, `${(g.wallMs.p50 / 1000).toFixed(1)} / ${(g.wallMs.p95 / 1000).toFixed(1)}`, g.firstTimeCostUsd ? `${g.firstTimeCostUsd.mean.toFixed(3)} (${g.firstTimeCostUsd.n})` : 'cached', g.costUsd.toFixed(2),
      g.calls.toFixed(2), g.toolCalls.toFixed(2), Object.entries(g.tools).map(([name, n]) => `${name} ${n}`).join(', ') || 'none',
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
    const { verdict, error, parts } = run.outcome
    const name = `${run.id} ${run.variant} #${run.repeat}`
    if (error) { console.log(`\nerror ${name}: ${error}`) }
    if (score.verdictRight === false && !error) {
      const why = parts ? `, facts ${parts.facts.map((f) => f.status).join('+')}, link ${parts.link.status}: ${parts.link.step ?? 'no step'}` : ''
      console.log(`\nverdict ${name}: ${verdict}, expected ${p.case.expected}${why}`)
    }
    if (score.bothSides !== null) { console.log(`\ndisagree ${name}: ${verdict}, ${score.bothSides ? 'cites both sides' : 'does not cite both sides'}`) }
    if (score.citedUnmarked.length > 0) { console.log(`\nunmarked ${name}: ${score.citedUnmarked.join(', ')}`) }
  }
}

function choices<T extends string>(raw: string | undefined, all: ReadonlyArray<T>): Array<T> {
  const picked = raw?.split(',').map((s) => s.trim())
  const unknown = picked?.filter((s) => !all.some((a) => a === s)) ?? []
  if (unknown.length > 0) { throw new Error(`Unknown: ${unknown.join(', ')}. Use: ${all.join(', ')}`) }
  return all.filter((a) => picked?.includes(a) ?? true)
}

/** Runs `work` over `items`, `width` at a time, and keeps their order. */
async function inParallel<T, R>(items: Array<T>, width: number, work: (item: T) => Promise<R>): Promise<Array<R>> {
  const results: Array<R> = []
  const queue = [...items.entries()]
  await Promise.all(Array.from({ length: width }, async () => {
    for (let next = queue.shift(); next; next = queue.shift()) { results[next[0]] = await work(next[1]) }
  }))
  return results
}

if (args['check-marks']) {
  const marks = placed.flatMap((p) => [...p.facts.flatMap((f) => f.marks), ...p.linkMarks])
  console.log(`${dataset.version}: ${placed.length} cases, ${marks.length} marks on ${new Set(marks.map((m) => m.at)).size} paragraphs of ${documents.size} documents, all found.`)
} else {
  const ids = choices(args.cases, placed.map((p) => p.case.id))
  const limit = args.limit === undefined ? Number.POSITIVE_INFINITY : Count.parse(args.limit)
  const chosen = choices(args.kind, KINDS).flatMap((kind) => placed.filter((p) => p.case.kind === kind && ids.includes(p.case.id)).slice(0, limit))
  const variants = choices(args.variant, VARIANTS)
  const plan = Array.from({ length: Count.parse(args.repeat) }, (_, i) => i + 1).flatMap((repeat) =>
    chosen.flatMap((p) => variants.map((variant) => ({ p, variant, repeat }))),
  )
  const saved = new Map(
    args.from ? readFileSync(args.from, 'utf8').split('\n').filter(Boolean).map((line) => Run.parse(JSON.parse(line))).map((run) => [run.key, run]) : [],
  )
  for (const run of saved.values()) { for (const call of run.calls) { sent.add(call.promptId) } }
  const runsDir = join(import.meta.dirname, 'runs')
  const runsFile = args.from ?? join(runsDir, `${new Date().toISOString().replaceAll(':', '-')}.jsonl`)
  if (!mock) {
    mkdirSync(runsDir, { recursive: true })
    const missing = plan.filter(({ p, variant, repeat }) => !saved.has(runKey(p, variant, repeat))).length
    console.error(`${plan.length} judgments, ${missing} of them live on ${JUDGE_MODEL}. Saved in ${runsFile}`)
  }
  const rows = await inParallel(plan, Count.parse(args.parallel), async ({ p, variant, repeat }): Promise<Row> => {
    let run = saved.get(runKey(p, variant, repeat))
    if (!run) {
      run = await judge(p, variant, repeat)
      if (!mock) { appendFileSync(runsFile, `${JSON.stringify(run)}\n`) }
    }
    return { run, placed: p, score: scoreOutcome(p, run.outcome), costUsd: sum(run.calls.map((c) => c.costUsd)) }
  })
  const result = report(rows)
  if (args.json) { console.log(JSON.stringify(result, null, 2)) }
  else { printReport(result, rows) }
  if (args.log !== undefined) { appendFileSync(join(import.meta.dirname, 'experiments.jsonl'), `${JSON.stringify(result)}\n`) }
}

db.$client.close()
rmSync(dir, { recursive: true, force: true })
