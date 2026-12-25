import { ancestorsOf, blockOf, isWithin, joinRuns, removeRuns, textRuns } from './pageText.ts'
import type { TextRun } from './pageText.ts'

export interface KeyTerm {
  term: string
  definition: string
}

const EMPHASIS = 'strong, b, em, i, dfn, mark'
const CONTROL = 'button, [role="button"], [aria-hidden="true"]'
const MAX_TERM_CHARS = 80
const MIN_DEFINITION_WORDS = 3

const keyOf = (text: string) => text.toLowerCase().replace(/\s*:$/, '')
const isControl = (run: TextRun) => isWithin(run, CONTROL) || /^[+−–—×✕|-]$/.test(run.text)

/** Whether the run stands in running text, which a card's headline never does. */
function inRunningText(run: TextRun, runs: Array<TextRun>): boolean {
  const block = blockOf(run)
  if (!block) { return false }
  const words = runs.filter((r) => block.contains(r.node) && (r === run || !isControl(r)))
  return words.indexOf(run) > 0 || (words.length > 1 && block.matches('p, li'))
}

/**
 * Takes the glossary cards out of `doc`. A card is a short text outside the prose that equals a
 * term emphasised in the prose, followed by its definition. The definition may be hidden until
 * the learner opens the card.
 */
export function takeKeyTerms(doc: Document): Array<KeyTerm> {
  const runs = textRuns(doc.body)
  const usages = new Map<string, Array<TextRun>>()
  for (const run of runs) {
    if (run.text.length > MAX_TERM_CHARS || !isWithin(run, EMPHASIS) || isWithin(run, '[hidden]') || !inRunningText(run, runs)) { continue }
    usages.set(keyOf(run.text), [...(usages.get(keyOf(run.text)) ?? []), run])
  }
  const headlines = new Set(runs.filter((run) => usages.has(keyOf(run.text)) && !inRunningText(run, runs)))

  const taken = new Map<string, KeyTerm>()
  const used: Array<TextRun> = []
  for (const headline of headlines) {
    const key = keyOf(headline.text)
    const card = cardOf(headline, headlines, usages.get(key) ?? [], runs)
    if (!card) { continue }
    if (!taken.has(key)) { taken.set(key, { term: headline.text.replace(/\s*:$/, ''), definition: joinRuns(card.definition) }) }
    used.push(headline, ...card.all)
  }
  removeRuns(used)
  return [...taken.values()]
}

function cardOf(headline: TextRun, headlines: Set<TextRun>, usages: Array<TextRun>, runs: Array<TextRun>) {
  const start = runs.indexOf(headline) + 1
  for (const el of ancestorsOf(headline)) {
    if (usages.some((usage) => el.contains(usage.node))) { return null }
    const all: Array<TextRun> = []
    for (let i = start; i < runs.length && el.contains(runs[i].node) && !headlines.has(runs[i]); i++) { all.push(runs[i]) }
    const definition = all.filter((run) => !isControl(run))
    if (definition.length > 0) { return joinRuns(definition).split(' ').length >= MIN_DEFINITION_WORDS ? { all, definition } : null }
  }
  return null
}
