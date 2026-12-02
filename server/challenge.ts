import type { ChallengeMode, SourcePassage, Verdict } from '../shared/types.ts'
import { createAbortError } from './agentLimiter.ts'
import { askAgent, judge, JUDGE_MODEL, loadSources, locatePassage, renderSource } from './judge.ts'
import type { Source } from './judge.ts'

// What a challenge is about: a node, or an edge between two nodes.
export interface ChallengeSubject {
  // "Voltage", or "Coulomb → Ampere" for an edge.
  label: string
  // For an edge: the two node names.
  pair: [string, string] | null
  // The user's own notes on it: notes, or the edge definition.
  notes: Array<string>
  // Quotes the user has already worked from (judge Source Passages, past challenges).
  // apply challenges pick a passage outside these.
  usedQuotes: Array<string>
  articleTitles: Array<string>
}

export interface WrittenChallenge {
  prompt: string
  bannedWords: Array<string>
  sourcePassage: SourcePassage | null
}

export async function writeChallenge(
  mode: ChallengeMode,
  subject: ChallengeSubject,
  signal?: AbortSignal,
): Promise<WrittenChallenge> {
  if (signal?.aborted) { throw createAbortError(signal.reason) }
  if (mode === 'recall') { return { prompt: recallPrompt(subject), bannedWords: [], sourcePassage: null } }
  if (mode === 'articulate') { return writeArticulate(subject, signal) }
  return writeApply(subject, signal)
}

function recallPrompt(s: ChallengeSubject): string {
  return s.pair
    ? `How does ${s.pair[0]} relate to ${s.pair[1]}? Answer from memory.`
    : `What do you know about ${s.label}? Answer from memory.`
}

const ARTICULATE_SYSTEM = `You write a constraint challenge for a learner, in the style of a Feynman probe.

You get a concept (or a relationship between two concepts) and the learner's own notes on it. Pick 2 or 3 words or short phrases that the learner's notes lean on: jargon, near-synonyms of the concept, or the key term of a textbook definition. Explaining the concept without them should force the learner to describe the mechanism in plain words.

Rules:
- Each banned word must appear in the learner's notes or be the obvious textbook term for the concept.
- Never ban the concept's own name, or either concept's name for a relationship.
- Never ban common words ("the", "is", "thing", "move") or whole sentences.
- Lowercase, base form ("potential", not "potentials").`

const ARTICULATE_SCHEMA = {
  type: 'object',
  properties: { bannedWords: { type: 'array', items: { type: 'string' } } },
  required: ['bannedWords'],
  additionalProperties: false,
}

async function writeArticulate(s: ChallengeSubject, signal?: AbortSignal): Promise<WrittenChallenge> {
  const about = s.pair ? `The relationship from "${s.pair[0]}" to "${s.pair[1]}"` : `The concept "${s.label}"`
  const out = await askAgent<{ bannedWords: Array<string> }>(
    ARTICULATE_SYSTEM,
    ARTICULATE_SCHEMA,
    `${about}.\n\n<notes>\n${s.notes.join('\n')}\n</notes>`,
    JUDGE_MODEL,
    { signal },
  )
  const names = new Set((s.pair ?? [s.label]).map((n) => n.toLowerCase()))
  const banned = [...new Set(out.bannedWords.map((w) => w.trim().toLowerCase()))]
    .filter((w) => w && !names.has(w))
    .slice(0, 3)
  if (banned.length === 0) { throw new Error('Could not pick words to ban for this challenge') }
  const list = banned.map((w) => `“${w}”`).join(', ')
  const prompt = s.pair
    ? `Explain how ${s.pair[0]} relates to ${s.pair[1]} without using ${list}.`
    : `Explain ${s.label} without using ${list}.`
  return { prompt, bannedWords: banned, sourcePassage: null }
}

const APPLY_SYSTEM = `You write an applied "what-if" question for a learner, from a source article.

Pick one paragraph that states a consequence, rule, condition, or mechanism about the concept. Then write a short concrete scenario and a question whose correct answer follows from that paragraph.

Rules:
- The question must be answerable from the chosen paragraph alone, by applying it to the scenario. It must not be answerable by copying a sentence.
- Do not state or hint at the answer in the question.
- Use plain, specific situations (objects, numbers, actions), not "explain X".
- One or two sentences for the scenario, one question. No preamble.
- Copy the passage exactly, character for character, from that one paragraph, and give the paragraph's id (for example "mwCw"). Copy at least one full sentence.
- Math in the article appears as \\( ... \\) or \\[ ... \\]. Write any math in your question the same way.`

const APPLY_SCHEMA = {
  type: 'object',
  properties: {
    paragraphId: { type: 'string' },
    quote: { type: 'string' },
    question: { type: 'string' },
  },
  required: ['paragraphId', 'quote', 'question'],
  additionalProperties: false,
}

async function writeApply(s: ChallengeSubject, signal?: AbortSignal): Promise<WrittenChallenge> {
  const sources = withoutUsedParagraphs(await loadSources(s.articleTitles), s.usedQuotes)
  if (signal?.aborted) { throw createAbortError(signal.reason) }
  if (sources.every((x) => x.paragraphs.length === 0)) { throw new Error('No unused article passages to write a scenario from') }
  const about = s.pair
    ? `The scenario must involve how "${s.pair[0]}" relates to "${s.pair[1]}".`
    : `The scenario must be about "${s.label}".`
  const prompt = `${about}\n\n${sources.map(renderSource).join('\n\n')}`
  let feedback = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const out = await askAgent<{ paragraphId: string; quote: string; question: string }>(
      APPLY_SYSTEM,
      APPLY_SCHEMA,
      prompt + feedback,
      JUDGE_MODEL,
      { signal },
    )
    const passage = locatePassage(out.paragraphId, out.quote, sources)
    if (passage && out.question.trim()) { return { prompt: out.question.trim(), bannedWords: [], sourcePassage: passage } }
    feedback = `\n\nYour previous passage was not found verbatim in the articles:\n[${out.paragraphId}] ${out.quote}\nCopy the text exactly from one paragraph.`
  }
  throw new Error('Could not write a scenario from a passage in the article')
}

// Drop paragraphs the user has already quoted or been shown, so the scenario
// tests something they have not written down.
function withoutUsedParagraphs(sources: Array<Source>, usedQuotes: Array<string>): Array<Source> {
  const used = usedQuotes.flatMap((q) => {
    const quote = q.replaceAll(/\s+/g, ' ').trim()
    return quote.length > 10 ? [quote] : []
  })
  return sources.map((s) => ({ ...s, paragraphs: s.paragraphs.filter((p) => !used.some((q) => p.text.includes(q))) }))
}

export interface Grade {
  verdict: Verdict
  sourcePassages: Array<SourcePassage>
  usedBannedWords: Array<string>
  passed: boolean
}

export async function gradeAnswer(
  mode: ChallengeMode,
  prompt: string,
  bannedWords: Array<string>,
  answer: string,
  subject: ChallengeSubject,
): Promise<Grade> {
  const context =
    mode === 'apply'
      ? `The learner was asked: "${prompt}"\nThe statement is their answer. It is correct only if it answers that question correctly according to the articles. An answer that says true things but does not answer the question is incorrect.`
      : `The learner was asked, with their notes hidden: "${prompt}"\nThe statement is their answer from memory.`
  const result = await judge(answer, context, subject.articleTitles)
  const usedBannedWords = bannedWords.filter((w) => containsWord(answer, w))
  return {
    verdict: result.verdict,
    sourcePassages: result.sourcePassages,
    usedBannedWords,
    passed: result.verdict === 'correct' && usedBannedWords.length === 0,
  }
}

// Whole-word match, ignoring case, allowing simple endings ("charge" matches "charges", "charged").
export function containsWord(text: string, word: string): boolean {
  const escaped = word.replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`).replaceAll(/\s+/g, String.raw`\s+`)
  return new RegExp(`(?<![\\p{L}\\p{N}])${escaped}(?:s|es|ed|d|ing)?(?![\\p{L}\\p{N}])`, 'iu').test(text)
}
