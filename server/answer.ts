import { z } from 'zod'
import type { SourcePassage } from '../shared/types.ts'
import { askAgent, JUDGE_MODEL, loadSources, locatePassage, renderSource } from './judge.ts'
import { buildSeedPrompt, createSourceTools, indexedDoc, indexedPassage, SOURCE_TOOLS_PROMPT } from './sourceIndex.ts'

const MAX_SENTENCES = 2

const SYSTEM_PROMPT = `You answer a learner's question about a concept, using only the source articles you are given.

Rules:
- Answer in at most ${MAX_SENTENCES} sentences. No preamble, no discussion, no follow-up suggestions, no restating the question, no "according to the article".
- Use only what the articles say, not your own knowledge. If the articles do not answer the question, set answer to null.
- Give 1 or 2 passages that back the answer. Each copies text exactly, character for character, from a single paragraph, and names that paragraph's id (for example "mwCw").
- Math in the articles appears as \\( ... \\) or \\[ ... \\]. Write any math in your answer the same way.

The question may have been dictated through speech-to-text. Ignore filler words, homophones, and transcription slips when they do not change the meaning.`

const SCHEMA = z.object({
  answer: z.string().nullable(),
  passages: z.array(z.object({ paragraphId: z.string(), quote: z.string() })),
})

export interface Answer {
  text: string | null
  sourcePassages: Array<SourcePassage>
}

type Attempt = (feedback: string) => Promise<{ answer: string | null; sourcePassages: Array<SourcePassage> }>

const questionPrompt = (question: string, term: string, source: string) => `The learner's question is about the concept "${term}".

<question>
${question}
</question>

${source}`

export async function answerQuestion(question: string, term: string, articleTitles: Array<string>): Promise<Answer> {
  const sources = await loadSources(articleTitles, [question])
  if (sources.length === 0) { throw new Error('No source article to answer from') }
  const prompt = questionPrompt(question, term, sources.map(renderSource).join('\n\n'))
  return answerWithRetry(async (feedback) => {
    const raw = await askAgent(SYSTEM_PROMPT, SCHEMA, prompt + feedback)
    const sourcePassages = raw.passages
      .map((p) => locatePassage(p.paragraphId, p.quote, sources))
      .filter((p): p is SourcePassage => !!p)
    return { answer: raw.answer, sourcePassages }
  })
}

/**
 * Answers a Question about an indexed document (a whole PDF Source) with an agent that reads it
 * through the read-only source tools, starting from its outline, the top search hits, and the
 * head of the section the Question was asked in.
 */
export async function answerIndexedQuestion(
  question: string,
  term: string,
  docId: string,
  sectionId?: number,
  ask: typeof askAgent = askAgent,
): Promise<Answer> {
  if (!indexedDoc(docId)) { throw new Error('No source article to answer from') }
  const prompt = questionPrompt(question, term, buildSeedPrompt(docId, question, { focusSectionId: sectionId }))
  return answerWithRetry(async (feedback) => {
    const tools = createSourceTools({ docs: [docId] })
    try {
      const raw = await ask(`${SYSTEM_PROMPT}\n\n${SOURCE_TOOLS_PROMPT}`, SCHEMA, prompt + feedback, JUDGE_MODEL, tools.extraOptions)
      const sourcePassages = raw.passages
        .map((p) => indexedPassage(docId, p.paragraphId, p.quote, tools.observedBlocks))
        .filter((p): p is SourcePassage => !!p)
      return { answer: raw.answer, sourcePassages }
    } finally {
      tools.close()
    }
  })
}

async function answerWithRetry(attempt: Attempt): Promise<Answer> {
  let feedback = ''
  let last: { text: string; sourcePassages: Array<SourcePassage> } | null = null
  for (let i = 0; i < 2; i++) {
    const { answer, sourcePassages } = await attempt(feedback)
    const text = answer?.trim() || null
    if (!text) { return { text: null, sourcePassages } }
    last = { text, sourcePassages }
    const count = sentences(text).length
    if (count <= MAX_SENTENCES && sourcePassages.length > 0) { return last }
    feedback =
      count > MAX_SENTENCES
        ? `\n\nYour previous answer had ${count} sentences. Answer in at most ${MAX_SENTENCES}.`
        : `\n\nYour previous answer's passages were not found verbatim in the articles. Copy the text exactly from one paragraph.`
  }
  if (!last) { throw new Error('No answer was written') }
  return {
    text: sentences(last.text).slice(0, MAX_SENTENCES).join(' '),
    sourcePassages: last.sourcePassages,
  }
}

export function sentences(text: string): Array<string> {
  const math: Array<string> = []
  const masked = text.replaceAll(/\\\(.*?\\\)|\\\[.*?\\\]/gs, (m) => `${math.push(m) - 1}`)
  return masked
    .split(/(?<=[.!?])\s+(?=\S)/)
    .map((s) => s.replaceAll(/(\d+)/g, (_, i) => math[Number(i)]).trim())
    .filter(Boolean)
}
