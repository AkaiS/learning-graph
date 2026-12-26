// The ways to judge a Synthesis that this suite compares.
import type { z } from 'zod'
import { judgeAgainst, loadSources, SYSTEM_PROMPT } from '../../server/judge.ts'
import type { askAgent, JudgeResult } from '../../server/judge.ts'
import type { edges, nodes } from '../../server/schema.ts'
import { nodeArticle } from '../../server/sources.ts'
import { judgeSynthesis, SYNTHESIS_PROMPT, SYNTHESIS_SCHEMA, synthesisContext } from '../../server/synthesisJudge.ts'
import type { SynthesisResult } from '../../server/synthesisJudge.ts'
import { synthesisSources } from '../../server/synthesisSources.ts'

export const VARIANTS = ['champion', 'all-sources', 'one-call', 'two-call'] as const
export type Variant = (typeof VARIANTS)[number]

type Ask = typeof askAgent
type NodeRow = typeof nodes.$inferSelect

export interface Edge {
  row: typeof edges.$inferSelect
  statement: string
  source: NodeRow
  target: NodeRow
}

/** `POST /edges/:id/judge` as it was before this suite: both primary articles and the evidence article, judged with the Note prompt. */
async function champion({ row, statement, source, target }: Edge, ask: Ask): Promise<JudgeResult> {
  const titles = [await nodeArticle(source), await nodeArticle(target), row.evidenceArticle]
  const sources = await loadSources(titles.filter((t): t is string => !!t), [statement, `${source.term} ${target.term}`])
  return judgeAgainst(statement, synthesisContext(source, target), sources, ask)
}

/** The champion's prompt over every Bound Source, to tell the gain from more Sources apart from the gain from judging in two parts. */
async function allSources({ row, statement, source, target }: Edge, ask: Ask): Promise<JudgeResult> {
  const { sources } = await synthesisSources(row, source, target)
  return judgeAgainst(statement, synthesisContext(source, target), sources, ask)
}

/** What production runs. */
async function oneCall({ row, statement, source, target }: Edge, ask: Ask): Promise<SynthesisResult> {
  return judgeSynthesis(statement, synthesisContext(source, target), await synthesisSources(row, source, target), ask)
}

const LINK_PART = SYNTHESIS_PROMPT.slice(SYNTHESIS_PROMPT.indexOf('\n\nlink: '), SYNTHESIS_PROMPT.indexOf('\n\nPassages:'))
const LINK_PASSAGES_PART = `

linkPassages: passages that state how the statement joins its facts (supports), or that deny it or give a different cause for the same effect (contradicts), if there are any. Do not judge the link. Another reader does that from your answer.`

/** Swaps the link part of a one-call prompt for the passages that bear on the link. Keeps what follows it, such as the tools text. */
const factsPrompt = (system: string) => system.replace(LINK_PART, () => LINK_PASSAGES_PART)

export const LINK_PROMPT = `You check whether the link in a learner's statement follows from facts that were already checked against source articles.

Use only the facts and passages you are given, not your own knowledge. When the link needs a fact that is not there, do not fill it in, even when you know it is true.
${LINK_PART.trimStart().replace(/\nIn passages, .*/u, '')}`

export const FACTS_SCHEMA = SYNTHESIS_SCHEMA.pick({ facts: true }).extend({ linkPassages: SYNTHESIS_SCHEMA.shape.link.shape.passages })
export const LINK_SCHEMA = SYNTHESIS_SCHEMA.shape.link.pick({ status: true, step: true })
type Facts = z.infer<typeof FACTS_SCHEMA>

const quotes = (passages: Facts['linkPassages'], indent = '') => passages.map((p) => `${indent}- ${p.stance}: "${p.quote}"`).join('\n')

function linkQuestion(statement: string, { facts, linkPassages }: Facts): string {
  const listed = facts.map((f) => {
    const supported = f.passages.some((p) => p.stance === 'supports')
    const contradicted = f.passages.some((p) => p.stance === 'contradicts')
    const status = supported ? (contradicted ? 'the articles disagree' : 'supported') : contradicted ? 'contradicted' : 'not in the articles'
    return `- ${f.claim} (${status})\n${quotes(f.passages, '  ')}`.trimEnd()
  })
  return `<statement>
${statement}
</statement>

<facts>
${listed.join('\n')}
</facts>

<link_passages>
${quotes(linkPassages) || 'none'}
</link_passages>`
}

/**
 * Asks for the facts and for the link in two calls. The second sees only the statement, the checked facts, and their
 * quotes, so it cannot look for a fact it finds missing. It answers in the one-call shape, so judgeSynthesis runs unchanged.
 */
const inTwoCalls = (statement: string, ask: Ask): Ask => async (system, schema, prompt, model, extra) => {
  const read = await ask(factsPrompt(system), FACTS_SCHEMA, prompt, model, extra)
  const link = await ask(LINK_PROMPT, LINK_SCHEMA, linkQuestion(statement, read), model)
  return schema.parse({ facts: read.facts, link: { ...link, passages: read.linkPassages } })
}

export function judgeWith(variant: Variant, edge: Edge, ask: Ask): Promise<JudgeResult | SynthesisResult> {
  switch (variant) {
    case 'champion': return champion(edge, ask)
    case 'all-sources': return allSources(edge, ask)
    case 'one-call': return oneCall(edge, ask)
    case 'two-call': return oneCall(edge, inTwoCalls(edge.statement, ask))
  }
}

/** The text that decides a variant's answer, for telling saved runs of an older prompt apart. */
export const promptOf = (variant: Variant) =>
  ({ champion: SYSTEM_PROMPT, 'all-sources': SYSTEM_PROMPT, 'one-call': SYNTHESIS_PROMPT, 'two-call': factsPrompt(SYNTHESIS_PROMPT) + LINK_PROMPT })[variant]
