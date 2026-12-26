// Scoring for the textbook suite. Pure: no database, no model, no clock. Tested by
// scripts/eval-textbook.test.ts.
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { Verdict } from '../../shared/types.ts'

export const KINDS = ['verbatim', 'paraphrase', 'wrong', 'not_in_book'] as const

/**
 * One block of the book. `id` is a hash of the block's own text, so it changes when a parser
 * changes the text. `anchor` is a few words from the place that matters, to find it again then.
 */
const BlockRef = z.object({ id: z.string(), page: z.number().int(), anchor: z.string() })
export type BlockRef = z.infer<typeof BlockRef>

const Passage = z.object({
  stance: z.enum(['supports', 'contradicts']),
  /** `states`: settles the whole Note. `partly`: settles some of the claims of a Note that makes several. */
  grade: z.enum(['states', 'partly']),
  /** For `partly`: the claims it settles, as positions in `claims` of the Note, from 1. */
  claims: z.array(z.number().int().positive()).min(1).optional(),
  /** More than one block when the parser split a sentence, or when a neighbour names what the passage is about. */
  blocks: z.array(BlockRef).min(1),
})
type Passage = z.infer<typeof Passage>

const Note = z.object({
  id: z.string(),
  kind: z.enum(KINDS),
  statement: z.string(),
  expected: Verdict,
  /** The block the learner was reading. Its section is the one a run with a section is given. */
  home: z.object({ id: z.string(), page: z.number().int(), anchor: z.string() }),
  /** The claims of a Note that makes several. A Note without this makes one. */
  claims: z.array(z.string()).min(2).optional(),
  passages: z.array(Passage),
  /** On the topic, but settles no claim: a special case, an example, a consequence. Not a mark, and citing it is neither right nor wrong. */
  related: z.array(Passage.pick({ blocks: true })).default([]),
  /** Blocks a variant cited that a reader judged not to bear on the Note. */
  rejected: z.array(BlockRef).default([]),
  /** For a Note the book does not address: how that was checked. */
  absence: z.string().optional(),
  doubt: z.string().optional(),
})
export type Note = z.infer<typeof Note>

export const Dataset = z.object({ version: z.string(), signedOff: z.boolean(), notes: z.array(Note) })

const letters = (text: string) => text.toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '')

export interface PlacedBlock {
  id: string
  page: number
  text: string
}

export interface BlockFinder {
  /** The ids of the blocks that hold `ref` now. Throws when no block does. */
  find: (ref: BlockRef) => Array<string>
  /** Marks whose id is gone from this parse and that were found by their anchor. */
  moved: Array<BlockRef>
}

/** Finds marked blocks in a parse of the book: by id, else by anchor on the marked page or one beside it. */
export function blockFinder(blocks: Array<PlacedBlock>): BlockFinder {
  const known = new Set(blocks.map((b) => b.id))
  const keyed = blocks.map((b) => ({ ...b, key: letters(b.text) }))
  const moved: Array<BlockRef> = []
  return {
    moved,
    find(ref) {
      if (known.has(ref.id)) { return [ref.id] }
      const key = letters(ref.anchor)
      const hits = keyed.filter((b) => Math.abs(b.page - ref.page) <= 1 && b.key.includes(key))
      const near = hits.some((b) => b.page === ref.page) ? hits.filter((b) => b.page === ref.page) : hits
      if (near.length === 0) { throw new Error(`No block on page ${ref.page} holds "${ref.anchor}" (was ${ref.id})`) }
      moved.push(ref)
      return [...new Set(near.map((b) => b.id))]
    },
  }
}

export interface PlacedNote {
  note: Note
  homeId: string
  passages: Array<{ grade: Passage['grade']; ids: Array<string> }>
  related: Set<string>
  rejected: Set<string>
}

export function placeNote(note: Note, finder: BlockFinder): PlacedNote {
  return {
    note,
    homeId: finder.find(note.home)[0],
    passages: note.passages.map((p) => ({ grade: p.grade, ids: p.blocks.flatMap(finder.find) })),
    related: new Set(note.related.flatMap((p) => p.blocks).flatMap(finder.find)),
    rejected: new Set(note.rejected.flatMap(finder.find)),
  }
}

/** What one judgment returned, before scoring. Saved, so new marks can score it again. */
export interface Outcome {
  verdict: Verdict | null
  error: string | null
  cited: Array<{ id: string; quote: string }>
  /** Every block whose text a prompt or a tool result put in front of the model. */
  shown: Array<string>
}

export interface Score {
  verdictRight: boolean
  /** `incorrect` or `partially_correct`: the learner is told that something is wrong. */
  flagged: boolean
  /** Marked passages of the Note, those cited, and those shown to the model. Zero marks for `not_in_book`. */
  marks: number
  found: number
  shown: number
  stateMarks: number
  stateFound: number
  /** Cited passages by what the marks say about them. All zero for `not_in_book`, where the closest passage is asked for. */
  citedRight: number
  citedRelated: number
  citedWrong: number
  citedUnmarked: Array<string>
}

const holds = (ids: ReadonlySet<string>) => (p: { ids: Array<string> }) => p.ids.some((id) => ids.has(id))

export function scoreOutcome({ note, passages, related, rejected }: PlacedNote, outcome: Outcome): Score {
  const cited = new Set(outcome.cited.map((c) => c.id))
  const shown = new Set(outcome.shown)
  const marked = new Set(passages.flatMap((p) => p.ids))
  const states = passages.filter((p) => p.grade === 'states')
  const graded = note.kind === 'not_in_book' ? [] : outcome.cited.map((c) => c.id)
  const unmarked = graded.filter((id) => !marked.has(id))
  return {
    verdictRight: outcome.verdict === note.expected,
    flagged: outcome.verdict === 'incorrect' || outcome.verdict === 'partially_correct',
    marks: passages.length,
    found: passages.filter(holds(cited)).length,
    shown: passages.filter(holds(shown)).length,
    stateMarks: states.length,
    stateFound: states.filter(holds(cited)).length,
    citedRight: graded.filter((id) => marked.has(id)).length,
    citedRelated: unmarked.filter((id) => related.has(id)).length,
    citedWrong: unmarked.filter((id) => rejected.has(id)).length,
    citedUnmarked: unmarked.filter((id) => !related.has(id) && !rejected.has(id)),
  }
}

export const sum = (xs: Array<number>) => xs.reduce((a, b) => a + b, 0)
export const mean = (xs: Array<number>) => (xs.length === 0 ? Number.NaN : sum(xs) / xs.length)

/** Nearest-rank percentile. */
export function percentile(xs: Array<number>, p: number): number {
  if (xs.length === 0) { return Number.NaN }
  const sorted = xs.toSorted((a, b) => a - b)
  return sorted[Math.max(0, Math.ceil((p / 100) * sorted.length) - 1)]
}

export interface Delta {
  n: number
  delta: number
  se: number
  /** The difference is larger than 2 standard errors. */
  clear: boolean
}

/** Mean of `after - before` over the keys both hold, with its paired standard error. Null under 2 pairs. */
export function pairedDelta(before: ReadonlyMap<string, number>, after: ReadonlyMap<string, number>): Delta | null {
  const diffs = [...after].flatMap(([key, x]) => {
    const b = before.get(key)
    return b === undefined ? [] : [x - b]
  })
  if (diffs.length < 2) { return null }
  const delta = mean(diffs)
  const se = Math.sqrt(sum(diffs.map((d) => (d - delta) ** 2)) / (diffs.length - 1) / diffs.length)
  return { n: diffs.length, delta, se, clear: Math.abs(delta) > 2 * se }
}

const SHOWN_BLOCK = /\[(pb-[0-9a-f]+)(?:@\d+)?(?:~\d+)?\]/gu

/** The block ids a prompt or tool result prints in [brackets]. */
export const blockIdsIn = (text: string) => [...text.matchAll(SHOWN_BLOCK)].map((m) => m[1])

export interface ToolCall {
  name: string
  input: unknown
}

export interface AgentTrace {
  onMessage: (message: SDKMessage) => void
  started: (callId: string, name: string, input: unknown) => void
  finished: (callId: string, result: string) => void
  tools: Array<ToolCall>
  shown: Set<string>
  /** Time with at least one tool call open, from the model asking to its result arriving. */
  toolMs: () => number
  turns: () => number
}

/** The SDK's own tool for the structured answer. It finds nothing. */
const ANSWER_TOOL = 'StructuredOutput'

/** Watches one agent run for its tool calls, what they returned, and how long the model waited on them. */
export function traceAgent(now: () => number): AgentTrace {
  const open = new Set<string>()
  const tools: Array<ToolCall> = []
  const shown = new Set<string>()
  let openedAt = 0
  let waited = 0
  let turns = 0

  const started: AgentTrace['started'] = (callId, name, input) => {
    if (name === ANSWER_TOOL) { return }
    if (open.size === 0) { openedAt = now() }
    open.add(callId)
    tools.push({ name: name.replace(/^mcp__\w+?__/u, ''), input })
  }

  const finished: AgentTrace['finished'] = (callId, result) => {
    if (!open.delete(callId)) { return }
    for (const id of blockIdsIn(result)) { shown.add(id) }
    if (open.size === 0) { waited += now() - openedAt }
  }

  return {
    started,
    finished,
    tools,
    shown,
    toolMs: () => waited,
    turns: () => turns,
    onMessage(message) {
      if (message.type === 'result') { turns = message.num_turns }
      if (message.type === 'assistant') {
        for (const block of message.message.content) {
          if (block.type === 'tool_use') { started(block.id, block.name, block.input) }
        }
      }
      if (message.type !== 'user' || typeof message.message.content === 'string') { return }
      for (const block of message.message.content) {
        if (block.type === 'tool_result') { finished(block.tool_use_id, JSON.stringify(block.content ?? '')) }
      }
    },
  }
}
