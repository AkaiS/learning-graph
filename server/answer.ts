import type { SourcePassage } from '../shared/types.ts'
import { askAgent, loadSources, locatePassage, renderSource } from './judge.ts'

const MAX_SENTENCES = 2

const SYSTEM_PROMPT = `You answer a learner's question about a concept, using only the source articles you are given.

Rules:
- Answer in at most ${MAX_SENTENCES} sentences. No preamble, no discussion, no follow-up suggestions, no restating the question, no "according to the article".
- Use only what the articles say, not your own knowledge. If the articles do not answer the question, set answer to null.
- Give 1 or 2 passages that back the answer. Each copies text exactly, character for character, from a single paragraph, and names that paragraph's id (for example "mwCw").
- Math in the articles appears as \\( ... \\) or \\[ ... \\]. Write any math in your answer the same way.

The question may have been dictated through speech-to-text. Ignore filler words, homophones, and transcription slips when they do not change the meaning.`

const SCHEMA = {
  type: 'object',
  properties: {
    answer: { type: ['string', 'null'] },
    passages: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          paragraphId: { type: 'string' },
          quote: { type: 'string' },
        },
        required: ['paragraphId', 'quote'],
        additionalProperties: false,
      },
    },
  },
  required: ['answer', 'passages'],
  additionalProperties: false,
}

interface RawAnswer {
  answer: string | null
  passages: Array<{ paragraphId: string; quote: string }>
}

export interface Answer {
  text: string | null
  sourcePassages: Array<SourcePassage>
}

export async function answerQuestion(question: string, term: string, articleTitles: Array<string>): Promise<Answer> {
  const sources = await loadSources(articleTitles)
  if (sources.length === 0) { throw new Error('No source article to answer from') }
  const prompt = `The learner's question is about the concept "${term}".

<question>
${question}
</question>

${sources.map(renderSource).join('\n\n')}`

  // One retry when the answer runs past the sentence limit or none of its passages match.
  let feedback = ''
  let last: { text: string; sourcePassages: Array<SourcePassage> } | null = null
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await askAgent<RawAnswer>(SYSTEM_PROMPT, SCHEMA, prompt + feedback)
    const text = raw.answer?.trim() || null
    const sourcePassages = raw.passages
      .map((p) => locatePassage(p.paragraphId, p.quote, sources))
      .filter((p): p is SourcePassage => !!p)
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
  // Still too long after the retry: keep the first two sentences.
  return {
    text: sentences(last.text).slice(0, MAX_SENTENCES).join(' '),
    sourcePassages: last.sourcePassages,
  }
}

// Splits on . ! ? followed by whitespace, ignoring any inside \( \) or \[ \] math.
export function sentences(text: string): Array<string> {
  const math: Array<string> = []
  const masked = text.replaceAll(/\\\(.*?\\\)|\\\[.*?\\\]/gs, (m) => `\u0000${math.push(m) - 1}\u0000`)
  return masked
    .split(/(?<=[.!?])\s+(?=\S)/)
    // oxlint-disable-next-line no-control-regex -- \u0000 is the sentinel that masked the math spans above; it cannot occur in article text
    .map((s) => s.replaceAll(/\u0000(\d+)\u0000/g, (_, i) => math[Number(i)]).trim())
    .filter(Boolean)
}
