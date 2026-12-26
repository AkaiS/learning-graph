import { z } from 'zod'
import type { SourcePassage, Verdict } from '../shared/types.ts'
import { askAgent, JUDGE_MODEL, judgedSource, judgePrompt, locatePassage } from './judge.ts'
import type { AgentExtraOptions, JudgeResult } from './judge.ts'
import type { nodes } from './schema.ts'
import { createSourceTools, indexedDoc, indexedPassage } from './sourceIndex.ts'
import type { SynthesisSources } from './synthesisSources.ts'

export const SYNTHESIS_PROMPT = `You check a learner's statement about how two concepts are connected, against source articles.

Use only the article text you are given, not your own knowledge. A fact the articles do not state has no support, even when you know it is true. Do not fill it in.

Answer in two parts.

facts: the facts the statement rests on. These are what the statement says about each concept, and any further fact its link needs.
- Usually 1 to 4 facts. Write each as one sentence that names its subject. Leave out background the statement does not need.
- The link itself is not a fact. It belongs in the second part.
- For each fact, give the 1 or 2 passages that settle it, each with its stance:
  - supports: the passage states the fact, or the fact follows from it by rewording or simple arithmetic.
  - contradicts: the passage and the fact cannot both be true.
  - related: the passage does neither, and is the closest one there is. Use it only when no passage supports or contradicts the fact.
- When one article supports a fact and another contradicts it, give both passages.
- Give no passage when nothing in the articles is close.

link: how the statement joins its facts, for example "because", "causes", "so", or "the more, the more". Treat only the supported facts as true, and decide whether the link follows from them. The articles do not have to state the link themselves.
- follows: the link follows from the supported facts, or the statement only states facts and joins them with nothing more.
- needs_step: the link needs a further fact that the articles do not give.
- overstated: the link, or a fact in the statement, holds less widely or less strongly than the statement says, for example "always" where an article gives an exception.
- contradicted: a passage denies the link, or gives a different cause for the same effect, or the supported facts imply the opposite.
In step, name the missing or wrong step in one sentence. Use null when the link follows.
In passages, give the passages that state the link (supports) or speak against it (contradicts), if there are any.

Passages:
- Each one copies text exactly, character for character, from a single paragraph, and names that paragraph's id (for example "mwCw").
- Copy at least one full sentence. Do not paraphrase, shorten with "...", or join text from two paragraphs.

The statement may have been dictated through speech-to-text. Ignore filler words, homophones, and transcription slips when they do not change the meaning.`

const TOOLS_PROMPT = `Some of the sources are too long to give you whole, so you got the parts that best match the statement. These can be read further:
{docs}
Three read-only tools read them: search finds blocks by words, read returns whole blocks, and outline lists sections. Block ids appear in [brackets], and they are the paragraph ids your passages name. Look for the facts the given text does not settle. Quote only from text you were given or saw in a tool result. Stop calling tools once you can answer, and when a tool says the budget is used, answer from what you have read.`

const Stance = z.enum(['supports', 'contradicts', 'related'])
type Stance = z.infer<typeof Stance>
const RawPassage = z.object({ paragraphId: z.string(), quote: z.string(), stance: Stance })
export const SYNTHESIS_SCHEMA = z.object({
  facts: z.array(z.object({ claim: z.string(), passages: z.array(RawPassage) })),
  link: z.object({
    status: z.enum(['follows', 'needs_step', 'overstated', 'contradicted']),
    step: z.string().nullable(),
    passages: z.array(RawPassage),
  }),
})
type RawPassage = z.infer<typeof RawPassage>
type Reading = z.infer<typeof SYNTHESIS_SCHEMA>

type StancedPassage = SourcePassage & { stance: Stance }

export interface SynthesisFact {
  claim: string
  /** `disputed`: one Source Passage supports the fact and another contradicts it. */
  status: 'supported' | 'contradicted' | 'disputed' | 'missing'
  passages: Array<StancedPassage>
}

export interface SynthesisLink extends Omit<Reading['link'], 'passages'> {
  passages: Array<StancedPassage>
}

/** The verdict with the two parts it is computed from. Only the verdict and the passages are saved. */
export interface SynthesisResult extends JudgeResult {
  facts: Array<SynthesisFact>
  link: SynthesisLink
}

export const synthesisContext = (source: Pick<typeof nodes.$inferSelect, 'term'>, target: Pick<typeof nodes.$inferSelect, 'term'>) =>
  `The statement describes how "${source.term}" relates to "${target.term}" (an arrow from ${source.term} to ${target.term}).`

/**
 * A contradicted fact or link makes the Synthesis incorrect. It is correct only when every fact is supported and
 * the link follows from them.
 */
export function synthesisVerdict(facts: Array<Pick<SynthesisFact, 'status'>>, link: Pick<SynthesisLink, 'status'>): Verdict {
  if (link.status === 'contradicted' || facts.some((f) => f.status === 'contradicted')) { return 'incorrect' }
  if (facts.every((f) => f.status === 'missing')) { return 'not_addressed' }
  return link.status === 'follows' && facts.every((f) => f.status === 'supported') ? 'correct' : 'partially_correct'
}

/**
 * Judges a Synthesis on the facts it rests on, then on whether its link follows from them. When a fact has no
 * Source Passage and some Bound Source went in only as a window, it judges once more with read-only tools over
 * those Sources, unless the Synthesis is already incorrect: a found passage would not change that.
 */
export async function judgeSynthesis(
  statement: string,
  context: string,
  evidence: SynthesisSources,
  ask: typeof askAgent = askAgent,
): Promise<SynthesisResult> {
  if (evidence.sources.length === 0) { throw new Error('No source article to check against') }
  const prompt = judgePrompt(statement, context, evidence.sources)
  const first = await verifiedReading(ask, SYNTHESIS_PROMPT, prompt, (p) => locatePassage(p.paragraphId, p.quote, evidence.sources))
  const mayChange = first.facts.some((f) => f.status === 'missing') && synthesisVerdict(first.facts, first.link) !== 'incorrect'
  if (evidence.windowedDocs.length === 0 || !mayChange) { return resultOf(first, evidence, 'section') }

  const tools = createSourceTools({ docs: evidence.windowedDocs })
  try {
    const docs = evidence.windowedDocs.map((docId, i) => `- d${i + 1}: ${indexedDoc(docId)?.title}`).join('\n')
    const system = `${SYNTHESIS_PROMPT}\n\n${TOOLS_PROMPT.replace('{docs}', docs)}`
    const second = await verifiedReading(ask, system, prompt, (p) => toolPassage(p, evidence), tools.extraOptions)
    return resultOf(second, evidence, 'tools')
  } finally {
    tools.close()
  }
}

/** Paragraph ids repeat across Web Sources, so the document whose named block holds the quote wins. */
function toolPassage({ paragraphId, quote }: RawPassage, { sources, windowedDocs }: SynthesisSources): SourcePassage | null {
  const given = locatePassage(paragraphId, quote, sources)
  if (given) { return given }
  const hits = windowedDocs.flatMap((docId) => indexedPassage(docId, paragraphId, quote) ?? [])
  return hits.find((hit) => hit.paragraphId === paragraphId) ?? hits[0] ?? null
}

type JudgedParts = Pick<SynthesisResult, 'facts' | 'link'>

/** Asks, and asks once more when a fact lost every passage because its quotes are not in the Sources. */
async function verifiedReading(
  ask: typeof askAgent,
  system: string,
  prompt: string,
  locate: (passage: RawPassage) => SourcePassage | null,
  extraOptions?: AgentExtraOptions,
): Promise<JudgedParts> {
  let feedback = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const reading = await ask(system, SYNTHESIS_SCHEMA, prompt + feedback, JUDGE_MODEL, extraOptions)
    const invalid: Array<RawPassage> = []
    const verified = (passages: Array<RawPassage>) =>
      passages.flatMap((p): Array<StancedPassage> => {
        const hit = locate(p)
        if (!hit) { invalid.push(p) }
        return hit ? [{ ...hit, stance: p.stance }] : []
      })
    const facts = reading.facts.map((f): SynthesisFact => {
      const passages = verified(f.passages)
      return { claim: f.claim, status: factStatus(passages), passages }
    })
    const lost = facts.some((f, i) => f.passages.length === 0 && reading.facts[i].passages.length > 0)
    const parts = { facts, link: { ...reading.link, passages: verified(reading.link.passages) } }
    if (!lost) { return parts }
    if (attempt === 1 && facts.some((f) => f.passages.length > 0)) { return parts }
    feedback = `\n\nThese passages of your previous answer were not found verbatim in the articles:\n${invalid
      .map((p) => `- [${p.paragraphId}] ${p.quote}`)
      .join('\n')}\nCopy the text exactly from one paragraph.`
  }
  throw new Error('The judge did not return a passage that matches the article text')
}

function factStatus(passages: Array<StancedPassage>): SynthesisFact['status'] {
  const supported = passages.some((p) => p.stance === 'supports')
  const contradicted = passages.some((p) => p.stance === 'contradicts')
  if (supported) { return contradicted ? 'disputed' : 'supported' }
  return contradicted ? 'contradicted' : 'missing'
}

const SHOWN_ORDER: Array<Stance> = ['contradicts', 'supports', 'related']

function resultOf(parts: JudgedParts, { sources, windowedDocs, unchecked }: SynthesisSources, windowed: 'section' | 'tools'): SynthesisResult {
  const verdict = synthesisVerdict(parts.facts, parts.link)
  const read = windowed === 'tools' ? new Set(windowedDocs.map((docId) => identity(indexedDoc(docId)))) : new Set()
  return {
    ...parts,
    verdict,
    sourcePassages: shownPassages(parts, verdict),
    sources: [...sources.map((s) => judgedSource(read.has(identity(s)) ? { ...s, window: 'tools' } : s)), ...unchecked],
    model: JUDGE_MODEL,
  }
}

const identity = (s: { title: string; webSourceId?: string } | null) => s?.webSourceId ?? s?.title

/** What the learner reads: each passage once, those that speak against the Synthesis first. `related` ones only when nothing settled it. */
function shownPassages({ facts, link }: JudgedParts, verdict: Verdict): Array<SourcePassage> {
  const all = [...link.passages, ...facts.flatMap((f) => f.passages)]
  const shown = new Map<string, SourcePassage>()
  for (const stance of SHOWN_ORDER) {
    if (stance === 'related' && verdict !== 'not_addressed') { continue }
    for (const { stance: s, ...passage } of all) {
      if (s === stance) { shown.set(`${passage.webSourceId ?? passage.articleTitle}\n${passage.quote}`, passage) }
    }
  }
  return [...shown.values()]
}
