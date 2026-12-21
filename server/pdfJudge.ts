import type { SourcePassage } from '../shared/types.ts'
import { askAgent, JUDGE_MODEL, JUDGE_SCHEMA, judgeAgainst, judgedSource, judgePrompt, SYSTEM_PROMPT } from './judge.ts'
import type { JudgeResult } from './judge.ts'
import {
  anchorSectionPath,
  buildSeedPrompt,
  createSourceTools,
  indexedDoc,
  indexedPassage,
  INLINE_BUDGET_CHARS,
  sectionWindow,
  SOURCE_TOOLS_PROMPT,
  sourceWindow,
} from './sourceIndex.ts'
import type { IndexedDoc, SectionAnchor } from './sourceIndex.ts'

/**
 * Judges a Note written on an indexed PDF Source. A PDF at or under INLINE_BUDGET_CHARS goes to
 * the judge whole. A longer one goes first as a window on the section the learner was reading
 * (Path (a)); a `correct`, `partially_correct`, or `incorrect` verdict there is final, and
 * `not_addressed` escalates once to an agent with read-only tools over the whole PDF (Path (b)).
 */
export async function judgePdfNote(
  statement: string,
  context: string,
  docId: string,
  anchor: SectionAnchor = {},
  ask: typeof askAgent = askAgent,
): Promise<JudgeResult> {
  const doc = indexedDoc(docId)
  if (!doc) { throw new Error('No source article to check against') }
  const window = doc.charCount <= INLINE_BUDGET_CHARS ? sourceWindow(docId, [statement]) : null
  if (window) { return judgeAgainst(statement, context, [{ ...window, window: 'whole' }], ask) }

  const section = sectionWindow(docId, { ...anchor, queries: [statement] })
  if (!section) { throw new Error('No source article to check against') }
  const first = await judgeAgainst(statement, context, [section], ask)
  if (first.verdict !== 'not_addressed') { return first }
  return judgeWithSourceTools(statement, context, docId, doc, anchorSectionPath(docId, anchor), ask)
}

async function judgeWithSourceTools(
  statement: string,
  context: string,
  docId: string,
  doc: IndexedDoc,
  alreadyCheckedSectionPath: string | null,
  ask: typeof askAgent,
): Promise<JudgeResult> {
  const seed = buildSeedPrompt(docId, statement, { alreadyCheckedSectionPath: alreadyCheckedSectionPath ?? undefined })
  const prompt = `${judgePrompt(statement, context, [])}${seed}`
  let feedback = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const tools = createSourceTools({ docs: [docId] })
    try {
      const raw = await ask(`${SYSTEM_PROMPT}\n\n${SOURCE_TOOLS_PROMPT}`, JUDGE_SCHEMA, prompt + feedback, JUDGE_MODEL, tools.extraOptions)
      const valid: Array<SourcePassage> = []
      const invalid: typeof raw.passages = []
      for (const p of raw.passages) {
        const hit = indexedPassage(docId, p.paragraphId, p.quote, tools.observedBlocks)
        if (hit) { valid.push(hit) }
        else { invalid.push(p) }
      }
      if (valid.length > 0 || raw.verdict === 'not_addressed') {
        return {
          verdict: raw.verdict,
          sourcePassages: valid,
          sources: [judgedSource({ ...doc, paragraphs: [], window: 'tools' })],
          model: JUDGE_MODEL,
        }
      }
      feedback = `\n\nYour previous answer's passages were not found verbatim in the source:\n${invalid
        .map((p) => `- [${p.paragraphId}] ${p.quote}`)
        .join('\n')}\nCopy the text exactly from one block you read.`
    } finally {
      tools.close()
    }
  }
  throw new Error('The judge did not return a passage that matches the article text')
}
