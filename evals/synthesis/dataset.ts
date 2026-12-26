// The shape of dataset.json.
import { z } from 'zod'
import { Verdict } from '../../shared/types.ts'

const Licensed = { id: z.string(), license: z.string() }
export const Document = z.discriminatedUnion('kind', [
  /** Pinned by revision and not by hash, because Wikipedia can render one revision with new element ids. */
  z.object({ ...Licensed, kind: z.literal('wikipedia'), title: z.string(), revision: z.number().int() }),
  /** `url` is the page the learner would save. `archived` is the fixed copy that is read. */
  z.object({ ...Licensed, kind: z.literal('web'), url: z.string(), archived: z.string(), sha256: z.string() }),
  z.object({ ...Licensed, kind: z.literal('pdf'), title: z.string(), filename: z.string(), archived: z.string(), sha256: z.string() }),
])
export type Document = z.infer<typeof Document>

export const KINDS = [
  'one-source', 'both-sides', 'wikipedia-only', 'contradicted', 'wrong-link', 'unmentioned', 'off-topic', 'removal', 'disagree',
] as const

export const LinkStatus = z.enum(['follows', 'needs_step', 'overstated', 'contradicted'])
export const FactStatus = z.enum(['supported', 'contradicted', 'disputed', 'missing'])

/** A paragraph that settles a fact, named by a few of its words, because Wikipedia can give one revision new paragraph ids. */
const Mark = z.object({ document: z.string(), quote: z.string(), stance: z.enum(['supports', 'contradicts']) })
export type Mark = z.infer<typeof Mark>

const Side = z.object({
  term: z.string(),
  /** Bound in this order. The first Wikipedia article is the primary. */
  documents: z.array(z.string()).min(1),
})

const Case = z.object({
  id: z.string(),
  kind: z.enum(KINDS),
  a: Side,
  b: Side,
  /** The edge's evidence article. */
  evidence: z.string().optional(),
  statement: z.string(),
  expected: Verdict,
  link: LinkStatus,
  /** The missing or wrong step, when the link does not follow. */
  step: z.string().optional(),
  facts: z.array(z.object({ claim: z.string(), status: FactStatus, marks: z.array(Mark) })).min(1),
  /** Paragraphs that state the link or speak against it. */
  linkMarks: z.array(Mark),
  /** The case this one was made from, and the one thing that was changed. */
  pair: z.object({ of: z.string(), change: z.string() }).optional(),
  /** For a fact the Sources do not state: how that was checked. */
  absence: z.string().optional(),
  doubt: z.string().optional(),
  /** Paragraphs a variant cited that a reader judged not to bear on the statement. */
  rejected: z.array(Mark.omit({ stance: true })).default([]),
})
export type Case = z.infer<typeof Case>

export const Dataset = z.object({ version: z.string(), signedOff: z.boolean(), documents: z.array(Document), cases: z.array(Case) })

export const documentsOf = (c: Case) => [...new Set([...c.a.documents, ...c.b.documents, ...(c.evidence ? [c.evidence] : [])])]
