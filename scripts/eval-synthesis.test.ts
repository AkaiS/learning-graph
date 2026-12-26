import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { Dataset, documentsOf } from '../evals/synthesis/dataset.ts'
import type { Case } from '../evals/synthesis/dataset.ts'
import { pairedDelta, percentile, placeCase, QUESTIONS, scoreOutcome, verdictChanges } from '../evals/synthesis/score.ts'
import type { Outcome } from '../evals/synthesis/score.ts'
import { synthesisVerdict } from '../server/synthesisJudge.ts'

const paragraphs = new Map([
  ['book', [{ id: 'p1', text: 'Copper is a metal.' }, { id: 'p2', text: 'Metals conduct.' }, { id: 'p3', text: 'Rubber does not conduct.' }]],
  ['page', [{ id: 'p1', text: 'Copper bends.' }, { id: 'p2', text: 'Metals do not conduct.' }]],
])
const base: Case = {
  id: 'copper',
  kind: 'one-source',
  a: { term: 'Copper', documents: ['book'] },
  b: { term: 'Conductor', documents: ['page'] },
  statement: 'Copper conducts, because copper is a metal.',
  expected: 'correct',
  link: 'follows',
  facts: [
    { claim: 'Copper is a metal.', status: 'supported', marks: [{ document: 'book', quote: 'is a metal', stance: 'supports' }] },
    { claim: 'Metals conduct.', status: 'supported', marks: [{ document: 'book', quote: 'Metals conduct', stance: 'supports' }] },
  ],
  linkMarks: [],
  rejected: [{ document: 'page', quote: 'bends' }],
}
type Stance = 'supports' | 'contradicts' | 'related'
const cited = (at: string, stance: Stance | null = null) => ({ at, quote: '', stance })
const outcome = (over: Partial<Outcome>): Outcome => ({ verdict: 'correct', error: null, cited: [], parts: null, shown: [], ...over })
const withMark = (document: string, quote: string): Case => ({ ...base, linkMarks: [{ document, quote, stance: 'supports' }] })
/** Each question that asks this case, and its answer for this verdict. */
const answers = (c: Case, verdict: Outcome['verdict']) =>
  QUESTIONS.filter((q) => q.asks(c)).map((q) => [q.name, q.yes(scoreOutcome(placeCase(c, paragraphs), outcome({ verdict })))])

await test('a fact is found when one of its marked paragraphs is cited, and a paragraph id counts only in its own document', () => {
  const p = placeCase(base, paragraphs)
  const score = scoreOutcome(p, outcome({ cited: [cited('book#p1'), cited('page#p1'), cited('page#p2')], shown: ['book#p1', 'book#p2'] }))
  assert.deepEqual([score.facts, score.factsFound, score.factsShown], [2, 1, 2])
  assert.deepEqual([score.citedRight, score.citedWrong, score.citedUnmarked], [1, 1, ['page#p2']])
  assert.deepEqual([score.verdictRight, score.factsStance, score.linkRight], [true, null, null])
})

await test('a cited paragraph with the wrong stance finds the fact but does not judge it right', () => {
  const p = placeCase(base, paragraphs)
  const passages = [cited('book#p1', 'supports'), cited('book#p2', 'contradicts')]
  const parts: Outcome['parts'] = {
    facts: [{ claim: 'Copper is a metal that conducts.', status: 'disputed', cited: passages }],
    link: { status: 'overstated', step: null, cited: [] },
  }
  const score = scoreOutcome(p, outcome({ verdict: 'incorrect', cited: passages, parts }))
  assert.deepEqual([score.factsFound, score.factsStance, score.linkRight, score.verdictRight], [2, 1, false, false])
})

await test('a mark must be in exactly one paragraph of a Source of its own case', () => {
  assert.throws(() => placeCase(withMark('book', 'gold'), paragraphs), /0 paragraphs of book/)
  assert.throws(() => placeCase(withMark('book', 'conduct'), paragraphs), /2 paragraphs of book/)
  assert.throws(() => placeCase(withMark('other', 'gold'), paragraphs), /not a Source of this case/)
})

await test('Sources that disagree give no verdict score, and both sides must be cited', () => {
  const disputed = placeCase({
    ...base,
    kind: 'disagree',
    facts: [{ claim: 'Metals conduct.', status: 'disputed', marks: [{ document: 'book', quote: 'Metals conduct', stance: 'supports' }, { document: 'page', quote: 'do not conduct', stance: 'contradicts' }] }],
  }, paragraphs)
  const one = scoreOutcome(disputed, outcome({ cited: [cited('book#p2')] }))
  const both = scoreOutcome(disputed, outcome({ cited: [cited('book#p2'), cited('page#p2')] }))
  assert.deepEqual([one.verdictRight, one.bothSides, both.bothSides], [null, false, true])
})

await test('each question asks its own cases, and a missing verdict is never a yes', () => {
  const removal: Case = { ...base, kind: 'removal', expected: 'partially_correct', link: 'needs_step' }
  const broken: Case = { ...base, kind: 'wrong-link', expected: 'incorrect', link: 'contradicted' }
  assert.deepEqual(answers(broken, 'partially_correct'), [['Broken links caught', true]])
  assert.deepEqual(answers(broken, 'not_addressed'), [['Broken links caught', false]])
  assert.deepEqual(answers(base, 'not_addressed'), [['Sound links marked down', true]])
  assert.deepEqual(answers(removal, 'not_addressed'), [['Removal cases that dropped', true]])
  assert.deepEqual(answers(removal, null), [['Removal cases that dropped', false]])
})

await test('statistics', () => {
  assert.equal(percentile([4, 1, 3, 2], 50), 2)
  assert.equal(percentile([4, 1, 3, 2], 95), 4)
  const d = pairedDelta(new Map([['a', 0], ['b', 0], ['c', 1]]), new Map([['a', 1], ['b', 1], ['z', 9]]))
  assert.deepEqual(d, { n: 2, delta: 1, se: 0, clear: true })
  assert.deepEqual(
    verdictChanges([{ group: 'a', verdict: 'correct' }, { group: 'a', verdict: null }, { group: 'b', verdict: 'correct' }, { group: 'b', verdict: 'correct' }, { group: 'c', verdict: 'correct' }]),
    { repeated: 2, changed: 1 },
  )
})

await test('the Golden Set follows its own rules', () => {
  const { documents, cases } = Dataset.parse(JSON.parse(readFileSync(join(import.meta.dirname, '../evals/synthesis/dataset.json'), 'utf8')))
  const known = new Set(documents.map((d) => d.id))
  const byId = new Map(cases.map((c) => [c.id, c]))
  assert.equal(byId.size, cases.length, 'case ids are unique')
  for (const c of cases) {
    assert.ok(documentsOf(c).every((d) => known.has(d)), `${c.id} names a document that is not listed`)
    assert.equal(synthesisVerdict(c.facts, { status: c.link }), c.expected, `${c.id}: the verdict its facts and link give`)
    assert.equal(c.step !== undefined, c.link !== 'follows', `${c.id}: a step exactly when the link does not follow`)
    assert.ok(!c.pair || byId.has(c.pair.of), `${c.id}: its pair exists`)
    if (c.kind === 'removal' || c.kind === 'unmentioned') { assert.ok(c.absence, `${c.id}: how the absence was checked`) }
    for (const f of c.facts) {
      const stances = new Set(f.marks.map((m) => m.stance))
      const status = stances.size === 2 ? 'disputed' : stances.has('supports') ? 'supported' : stances.has('contradicts') ? 'contradicted' : 'missing'
      assert.equal(f.status, status, `${c.id}: ${f.claim}`)
    }
  }
})
