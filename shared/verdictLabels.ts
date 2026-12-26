import type { Verdict } from './types.ts'

/**
 * The words for a Note Judgment, on a Note or a Concept Edge. "Unsubstantiated" means the source says
 * something that counters the statement; a source that says nothing about it is "Not referenced in the source".
 */
export const JUDGMENT_LABEL: Record<Verdict, string> = {
  correct: 'Substantiated',
  partially_correct: 'Partially substantiated',
  incorrect: 'Unsubstantiated',
  not_addressed: 'Not referenced in the source',
}

/** The words for a graded Challenge answer: an answer to a question is right or wrong. */
export const ANSWER_LABEL: Record<Verdict, string> = {
  correct: 'Correct',
  partially_correct: 'Partially correct',
  incorrect: 'Incorrect',
  not_addressed: 'Source doesn’t cover this',
}
