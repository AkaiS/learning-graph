import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { blockFinder, blockIdsIn, Dataset, pairedDelta, percentile, placeNote, scoreOutcome, traceAgent } from '../evals/textbook/score.ts'
import type { Note } from '../evals/textbook/score.ts'

process.env.LG_DB_PATH = ':memory:'
const { BUDGET_USED, TOOL_BUDGET_CALLS, TOOL_RESULT_CHARS } = await import('../server/sourceIndex.ts')
const { createBookTools, writeBookFile } = await import('../evals/textbook/bookFile.ts')

const ref = (id: string, page = 1, anchor = id) => ({ id, page, anchor })
const blocks = ['pb-a', 'pb-b', 'pb-c', 'pb-d', 'pb-e', 'pb-f'].map((id) => ({ id, page: 1, text: `text of ${id}` }))

const note = (over: Partial<Note> = {}): Note => ({
  id: 'x1',
  kind: 'paraphrase',
  statement: 's',
  expected: 'correct',
  home: ref('pb-a'),
  claims: ['first', 'second'],
  passages: [
    { stance: 'supports', grade: 'states', blocks: [ref('pb-a'), ref('pb-b')] },
    { stance: 'supports', grade: 'partly', claims: [1], blocks: [ref('pb-c')] },
  ],
  related: [{ blocks: [ref('pb-f'), ref('pb-c')] }],
  rejected: [ref('pb-d')],
  ...over,
})
const outcome = (verdict: 'correct' | 'incorrect' | 'partially_correct' | 'not_addressed' | null, cited: Array<string>, shown: Array<string> = []) => ({
  verdict,
  error: null,
  cited: cited.map((id) => ({ id, quote: 'q' })),
  shown,
})

await test('a passage split over two blocks is found once by either block', () => {
  const placed = placeNote(note(), blockFinder(blocks))
  assert.equal(scoreOutcome(placed, outcome('correct', ['pb-b'])).found, 1)
  assert.equal(scoreOutcome(placed, outcome('correct', ['pb-a', 'pb-b'])).found, 1)
  const both = scoreOutcome(placed, outcome('correct', ['pb-b', 'pb-c'], ['pb-a']))
  assert.deepEqual([both.found, both.marks, both.stateFound, both.stateMarks, both.shown], [2, 2, 1, 1, 1])
})

await test('a cited block is right, wrong, or not yet judged', () => {
  const score = scoreOutcome(placeNote(note(), blockFinder(blocks)), outcome('correct', ['pb-c', 'pb-d', 'pb-e']))
  assert.deepEqual([score.citedRight, score.citedWrong, score.citedUnmarked], [1, 1, ['pb-e']])
})

await test('a cited related block is neither right nor wrong, and a block that is also a mark stays a mark', () => {
  const score = scoreOutcome(placeNote(note(), blockFinder(blocks)), outcome('correct', ['pb-c', 'pb-f'], ['pb-f']))
  assert.deepEqual([score.citedRight, score.citedRelated, score.citedWrong, score.citedUnmarked], [1, 1, 0, []])
  assert.deepEqual([score.marks, score.found, score.shown], [2, 1, 0])
})

await test('a Note the book does not address has no marks to find and its closest passage is not graded', () => {
  const placed = placeNote(note({ kind: 'not_in_book', expected: 'not_addressed', passages: [], rejected: [] }), blockFinder(blocks))
  const score = scoreOutcome(placed, outcome('not_addressed', ['pb-e']))
  assert.deepEqual([score.verdictRight, score.marks, score.citedWrong, score.citedUnmarked], [true, 0, 0, []])
})

await test('partially_correct for an incorrect Note is not the right verdict but does flag it', () => {
  const placed = placeNote(note({ kind: 'wrong', expected: 'incorrect' }), blockFinder(blocks))
  const score = scoreOutcome(placed, outcome('partially_correct', []))
  assert.deepEqual([score.verdictRight, score.flagged], [false, true])
  assert.equal(scoreOutcome(placed, outcome(null, [])).verdictRight, false)
})

await test('a mark whose block id is gone is found by its quote, nearest page first, or fails', () => {
  const finder = blockFinder([
    { id: 'pb-new', page: 4, text: 'Field lines should not nor- mally cross.' },
    { id: 'pb-far', page: 9, text: 'Field lines should not normally cross.' },
    { id: 'pb-near', page: 5, text: 'Field lines should not normally cross.' },
  ])
  assert.deepEqual(finder.find(ref('pb-old', 4, 'Field lines should not normally cross')), ['pb-new'])
  assert.equal(finder.moved.length, 1)
  assert.deepEqual(finder.find(ref('pb-near', 5)), ['pb-near'])
  assert.equal(finder.moved.length, 1)
  assert.throws(() => finder.find(ref('pb-old', 30, 'Field lines')), /page 30/)
})

await test('paired differences use only shared Notes, and one inside 2 standard errors is not clear', () => {
  const before = new Map([['a', 0], ['b', 0], ['c', 0], ['only-before', 9]])
  const mixed = pairedDelta(before, new Map([['a', 1], ['b', 0], ['c', 0], ['only-after', 9]]))
  assert.equal(mixed?.n, 3)
  assert.ok(Math.abs((mixed?.delta ?? 0) - 1 / 3) < 1e-9)
  assert.ok(Math.abs((mixed?.se ?? 0) - 1 / 3) < 1e-9)
  assert.equal(mixed?.clear, false)
  assert.equal(pairedDelta(before, new Map([['a', 1], ['b', 1], ['c', 1]]))?.clear, true)
  assert.equal(pairedDelta(before, new Map([['a', 1]])), null)
})

await test('percentile is nearest-rank', () => {
  assert.equal(percentile([5, 1, 3, 2, 4], 50), 3)
  assert.equal(percentile([5, 1, 3, 2, 4], 95), 5)
  assert.ok(Number.isNaN(percentile([], 50)))
})

await test('tool time counts overlapping calls once and leaves out the answer itself', () => {
  let clock = 0
  const trace = traceAgent(() => clock)
  clock = 100
  trace.started('1', 'mcp__sources__search', {})
  trace.started('2', 'mcp__sources__read', {})
  clock = 130
  trace.finished('1', '[pb-0a1~2] text')
  clock = 150
  trace.finished('2', '[pb-0b2] text')
  clock = 400
  trace.started('3', 'mcp__book__grep', {})
  clock = 405
  trace.finished('3', 'none')
  clock = 900
  trace.started('4', 'StructuredOutput', {})
  clock = 990
  trace.finished('4', 'ok')
  assert.equal(trace.toolMs(), 55)
  assert.deepEqual(trace.tools.map((t) => t.name), ['search', 'read', 'grep'])
  assert.deepEqual([...trace.shown], ['pb-0a1', 'pb-0b2'])
})

await test('blockIdsIn reads base ids and skips other brackets', () => {
  assert.deepEqual(blockIdsIn('[section 4] [pb-12ab] x [pb-34cd@2~3] y'), ['pb-12ab', 'pb-34cd'])
})

const bookBlock = (id: string, sectionId: number, text: string, ordinal: number) => ({ id, sectionId, text, ordinal, page: sectionId, heading: `Section ${sectionId}`, role: 'body' })

await test('the book file tools search and read lines, cut long ones, and stop at the budget', () => {
  const dir = mkdtempSync(join(tmpdir(), 'textbook-file-'))
  try {
    const file = writeBookFile(
      { docId: 'd', title: 'T', blocks: [bookBlock('pb-1', 1, 'Alpha', 0), bookBlock('pb-2', 1, `${'x'.repeat(5000)} needle ${'y'.repeat(9000)}`, 1), bookBlock('pb-3', 2, 'Omega', 2)] },
      join(dir, 'book', 'book.txt'),
    )
    assert.equal(readFileSync(file.path, 'utf8').split('\n').length, 5)
    assert.deepEqual(file.sections.get(1), { heading: 'Section 1', from: 1, to: 3 })
    assert.deepEqual(file.sections.get(2), { heading: 'Section 2', from: 4, to: 5 })

    const tools = createBookTools(file)
    const hit = tools.grep({ pattern: 'NEEDLE' })
    assert.match(hit, /matches="1"[\s\S]*3: \[pb-2\] \.\.\.x+ needle y+\.\.\. \[cut/)
    assert.ok(hit.length < 1500)
    assert.match(tools.grep({ pattern: '(' }), /regular expression/i)
    assert.match(tools.read({ line: 4, lines: 9 }), /from="4" to="5" of="5"[\s\S]*4: ## Section 2 \(p\. 2\)\n5: \[pb-3\] Omega/)
    const long = tools.read({ line: 3 })
    assert.ok(long.length <= TOOL_RESULT_CHARS)
    assert.match(long, /\[cut\]/)
    for (let i = 4; i < TOOL_BUDGET_CALLS; i++) { assert.notEqual(tools.read({ line: 1, lines: 1 }), BUDGET_USED) }
    assert.equal(tools.read({ line: 1 }), BUDGET_USED)
    assert.equal(tools.grep({ pattern: 'Alpha' }), BUDGET_USED)
  } finally {
    rmSync(dir, { recursive: true })
  }
})

await test('every Note in the dataset has the marks its kind needs, under its own id', () => {
  const { notes } = Dataset.parse(JSON.parse(readFileSync(join(import.meta.dirname, '../evals/textbook/dataset.json'), 'utf8')))
  assert.equal(new Set(notes.map((n) => n.id)).size, notes.length)
  for (const n of notes) {
    const absent = n.kind === 'not_in_book'
    assert.equal(n.passages.length === 0, absent, n.id)
    assert.equal(n.absence !== undefined, absent, n.id)
    assert.equal(n.expected === 'not_addressed', absent, n.id)
    assert.equal(n.expected === 'incorrect' || n.expected === 'partially_correct', n.kind === 'wrong', n.id)
    const words = [...n.passages, ...n.related].flatMap((p) => p.blocks).concat(n.rejected).map((b) => b.anchor.split(/\s+/u).length)
    assert.ok(Math.max(0, ...words) <= 12, `${n.id}: an anchor is a short quote, not a copy of the passage`)
  }
})

await test('a passage is `partly` only when its Note makes several claims, and the marks of a Note settle all of them', () => {
  const { notes } = Dataset.parse(JSON.parse(readFileSync(join(import.meta.dirname, '../evals/textbook/dataset.json'), 'utf8')))
  for (const n of notes.filter((x) => x.kind !== 'not_in_book')) {
    const every = (n.claims ?? [n.statement]).map((_, i) => i + 1)
    for (const p of n.passages) {
      assert.equal(p.claims !== undefined, p.grade === 'partly', n.id)
      const settled = p.claims ?? every
      assert.ok(settled.every((c) => every.includes(c)), `${n.id}: a mark names a claim the Note does not make`)
      assert.ok(p.grade === 'states' || new Set(settled).size < every.length, `${n.id}: a mark that settles every claim is \`states\``)
    }
    assert.deepEqual([...new Set(n.passages.flatMap((p) => p.claims ?? every))].toSorted((a, b) => a - b), every, `${n.id}: no mark settles one of its claims`)
  }
})
