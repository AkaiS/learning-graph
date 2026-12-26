// Scoring for the Synthesis suite. Pure: no database, no model, no clock. Tested by
// scripts/eval-synthesis.test.ts.
import { z } from 'zod'
import { Verdict } from '../../shared/types.ts'
import { documentsOf, FactStatus, LinkStatus } from './dataset.ts'
import type { Case, Mark } from './dataset.ts'

const Stance = z.enum(['supports', 'contradicts', 'related'])

/** `<document>#<paragraph id>`: paragraph ids repeat across Web Sources. */
export const place = (document: string, paragraphId: string) => `${document}#${paragraphId}`

interface PlacedMark extends Mark {
  at: string
}

export interface PlacedCase {
  case: Case
  facts: Array<{ status: Case['facts'][number]['status']; marks: Array<PlacedMark> }>
  linkMarks: Array<PlacedMark>
  rejected: Set<string>
}

type Paragraphs = ReadonlyMap<string, Array<{ id: string; text: string }>>

/** Finds each mark's paragraph. Throws when its words are in no paragraph of its document, or in more than one. */
export function placeCase(c: Case, documents: Paragraphs): PlacedCase {
  const own = new Set(documentsOf(c))
  const at = ({ document, quote }: Pick<Mark, 'document' | 'quote'>) => {
    if (!own.has(document)) { throw new Error(`${c.id}: ${document} is not a Source of this case`) }
    const hits = documents.get(document)?.filter((p) => p.text.includes(quote)) ?? []
    if (hits.length !== 1) { throw new Error(`${c.id}: ${hits.length} paragraphs of ${document} hold "${quote}"`) }
    return place(document, hits[0].id)
  }
  const placed = (marks: Array<Mark>) => marks.map((m) => ({ ...m, at: at(m) }))
  return {
    case: c,
    facts: c.facts.map((f) => ({ status: f.status, marks: placed(f.marks) })),
    linkMarks: placed(c.linkMarks),
    rejected: new Set(c.rejected.map(at)),
  }
}

const Cited = z.object({ at: z.string(), quote: z.string(), stance: Stance.nullable() })

/** What one judgment returned, before scoring. Saved, so new marks can score it again. */
export const Outcome = z.object({
  verdict: z.nullable(Verdict),
  error: z.string().nullable(),
  /** The passages the learner would read. */
  cited: z.array(Cited),
  /** Null for a variant that returns only a verdict and passages. */
  parts: z
    .object({
      facts: z.array(z.object({ claim: z.string(), status: FactStatus, cited: z.array(Cited) })),
      link: z.object({ status: LinkStatus, step: z.string().nullable(), cited: z.array(Cited) }),
    })
    .nullable(),
  /** The marks whose words were in a prompt or a tool result. */
  shown: z.array(z.string()),
})
export type Outcome = z.infer<typeof Outcome>

export interface Score {
  /** Null for `disagree`: how Sources that disagree are judged is not settled. */
  verdictRight: boolean | null
  /** Facts some Source settles, those with a marked paragraph cited, and those with one shown to the model. */
  facts: number
  factsFound: number
  factsShown: number
  /** Facts whose marked paragraph was cited with the marked stance. Null without stances. */
  factsStance: number | null
  /** The link was read as marked. Null without a link. */
  linkRight: boolean | null
  /** Not `correct`: the learner is told that something is wrong or not supported. */
  doubted: boolean
  /** `incorrect` or `partially_correct`. */
  flagged: boolean
  citedRight: number
  citedWrong: number
  citedUnmarked: Array<string>
  /** For `disagree`: both the supporting and the contradicting paragraph of a disputed fact were cited. */
  bothSides: boolean | null
}

export function scoreOutcome({ case: c, facts, linkMarks, rejected }: PlacedCase, outcome: Outcome): Score {
  const { verdict, parts } = outcome
  const cited = new Set(outcome.cited.map((p) => p.at))
  // A mark added after the run is not in `outcome.shown`, but its paragraph was shown if it was cited.
  const shown = new Set([...outcome.shown, ...cited])
  const settled = facts.filter((f) => f.marks.length > 0)
  const marked = new Set([...facts.flatMap((f) => f.marks), ...linkMarks].map((m) => m.at))
  const graded = marked.size === 0 ? [] : [...cited]
  // Only the facts part: a link's stance is about the link.
  const stanced = new Set(parts?.facts.flatMap((f) => f.cited.map((p) => `${p.at} ${p.stance}`)))
  const disputed = facts.find((f) => f.status === 'disputed')
  const hasSide = (stance: Mark['stance']) => disputed?.marks.some((m) => m.stance === stance && cited.has(m.at)) ?? false
  return {
    verdictRight: c.kind === 'disagree' ? null : verdict === c.expected,
    facts: settled.length,
    factsFound: settled.filter((f) => f.marks.some((m) => cited.has(m.at))).length,
    factsShown: settled.filter((f) => f.marks.some((m) => shown.has(m.at))).length,
    factsStance: parts && settled.filter((f) => f.marks.some((m) => stanced.has(`${m.at} ${m.stance}`))).length,
    linkRight: parts && parts.link.status === c.link,
    doubted: verdict !== null && verdict !== 'correct',
    flagged: verdict === 'incorrect' || verdict === 'partially_correct',
    citedRight: graded.filter((at) => marked.has(at)).length,
    citedWrong: graded.filter((at) => !marked.has(at) && rejected.has(at)).length,
    citedUnmarked: graded.filter((at) => !marked.has(at) && !rejected.has(at)),
    bothSides: disputed ? hasSide('supports') && hasSide('contradicts') : null,
  }
}

/** Every variant is measured on these questions. Each names its cases and what counts as a yes. */
export const QUESTIONS: Array<{ name: string; asks: (c: Case) => boolean; yes: (s: Score) => boolean }> = [
  { name: 'Broken links caught', asks: (c) => c.link !== 'follows' && c.kind !== 'removal' && c.kind !== 'unmentioned', yes: (s) => s.flagged },
  { name: 'Sound links marked down', asks: (c) => c.expected === 'correct', yes: (s) => s.doubted },
  { name: 'Removal cases that dropped', asks: (c) => c.kind === 'removal', yes: (s) => s.doubted },
]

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

/** Of the groups judged more than once, how many got more than one verdict. An error counts as its own answer. */
export function verdictChanges(runs: Array<{ group: string; verdict: Verdict | null }>) {
  const byGroup = new Map<string, Array<Verdict | null>>()
  for (const { group, verdict } of runs) { byGroup.set(group, [...(byGroup.get(group) ?? []), verdict]) }
  const repeated = [...byGroup.values()].filter((verdicts) => verdicts.length > 1)
  return { repeated: repeated.length, changed: repeated.filter((verdicts) => new Set(verdicts).size > 1).length }
}
