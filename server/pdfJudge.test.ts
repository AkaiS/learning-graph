import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { and, eq } from 'drizzle-orm'
import type { z } from 'zod'
import { toSafeWebUrl } from '../shared/webUrl.ts'
import type { AgentExtraOptions, askAgent } from './judge.ts'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lg-pdf-judge-'))
process.env.LG_DB_PATH = path.join(dir, 'test.db')
const { db } = await import('./db.ts')
const { notes, sourceDocs, sourceSections, webSources } = await import('./schema.ts')
const { ensureWebSourceIndexed, indexSource, INLINE_BUDGET_CHARS, SOURCE_TOOL_NAMES, SOURCE_TOOLS_PROMPT, TOOL_MAX_TURNS } = await import('./sourceIndex.ts')
const { SYSTEM_PROMPT } = await import('./judge.ts')
const { judgePdfNote } = await import('./pdfJudge.ts')
const { answerIndexedQuestion } = await import('./answer.ts')
const { noteJudgeInput } = await import('./noteRoutes.ts')

process.on('exit', () => {
  db.$client.close()
  fs.rmSync(dir, { recursive: true, force: true })
})

interface AskCall {
  system: string
  prompt: string
  extra?: AgentExtraOptions
}

interface FakeAsk {
  ask: typeof askAgent
  calls: Array<AskCall>
}

/** An askAgent that records each call and answers with the next reply, parsed by the caller's schema. */
function fakeAsk(replies: Array<unknown>): FakeAsk {
  const calls: Array<AskCall> = []
  async function ask<S extends z.ZodType>(system: string, schema: S, prompt: string, _model?: string, extra?: AgentExtraOptions): Promise<z.infer<S>> {
    calls.push({ system, prompt, extra })
    return schema.parse(replies.shift())
  }
  return { ask, calls }
}

const at = '2026-01-01T00:00:00.000Z'
function pdfSource(id: string, html: string, captureMethod: 'pdf_upload' | 'server_fetch' = 'pdf_upload') {
  db.insert(webSources)
    .values({
      id,
      urlKey: `key-${id}`,
      url: toSafeWebUrl(`https://example.com/${id}`),
      title: `Source ${id}`,
      html,
      contentHash: `hash-${id}`,
      captureMethod,
      capturedAt: at,
      pdfHash: captureMethod === 'pdf_upload' ? 'b'.repeat(64) : null,
      pdfMeta:
        captureMethod === 'pdf_upload'
          ? { totalPages: 90, pageRange: { start: 1, end: 90 }, parser: 'pdfjs', filename: 'book.pdf', warnings: [] }
          : null,
    })
    .run()
}

const section = (title: string, paragraphs: Array<[string, string]>) =>
  `<section><h2>${title}</h2>${paragraphs.map(([id, text]) => `<p id="${id}">${text}</p>`).join('')}</section>`
const kinematics = section('Kinematics', [
  ['lgp-1', 'Velocity is the rate of change of position, and it has a direction.'],
  ['lgp-2', 'Speed is the magnitude of velocity and carries no direction.'],
])
const gyroscope = 'A spinning gyroscope resists changes to its axis.'
const rotation = Array.from({ length: 120 }, (_, i) => (i === 70 ? gyroscope : `Sentence number ${i} describes the motion of a body under a constant force.`)).join(' ')
const filler = (i: number) => `Filler paragraph ${i} restates routine background about units and notation. `.repeat(13)
const bigHtml =
  kinematics +
  Array.from({ length: 70 }, (_, i) => section(`Filler ${i}`, [[`lgp-${10 + i}`, filler(i)]])).join('') +
  section('Rotation', [['lgp-900', rotation]])

pdfSource('pdf-small', kinematics)
const smallDoc = ensureWebSourceIndexed('pdf-small')
pdfSource('pdf-big', bigHtml)
const bigDoc = ensureWebSourceIndexed('pdf-big')
assert.ok(smallDoc && bigDoc)
const bigKinematics = db
  .select({ id: sourceSections.id })
  .from(sourceSections)
  .where(and(eq(sourceSections.docId, bigDoc), eq(sourceSections.title, 'Kinematics')))
  .get()?.id
assert.ok(bigKinematics)

const judgedBig = (window: string) => ({ title: 'Source pdf-big', revision: null, webSourceId: 'pdf-big', contentHash: 'hash-pdf-big', window })
const gyroPassage = { articleTitle: 'Source pdf-big', sectionTitle: 'Rotation', paragraphId: 'lgp-900', quote: gyroscope, webSourceId: 'pdf-big' }

await test('a PDF at or under INLINE_BUDGET_CHARS is judged whole in one call without tools', async () => {
  const { ask, calls } = fakeAsk([{ verdict: 'correct', passages: [{ paragraphId: 'lgp-1', quote: 'it has a direction' }] }])
  const result = await judgePdfNote('Velocity has a direction.', 'ctx', smallDoc, {}, ask)
  assert.equal(calls.length, 1)
  assert.equal(calls[0].extra, undefined)
  assert.equal(calls[0].system, SYSTEM_PROMPT)
  assert.match(calls[0].prompt, /\[lgp-1\][\s\S]*\[lgp-2\]/)
  assert.deepEqual(result.sources, [{ title: 'Source pdf-small', revision: null, webSourceId: 'pdf-small', contentHash: 'hash-pdf-small', window: 'whole' }])
  assert.deepEqual(result.sourcePassages, [
    { articleTitle: 'Source pdf-small', sectionTitle: 'Kinematics', paragraphId: 'lgp-1', quote: 'it has a direction', webSourceId: 'pdf-small' },
  ])
})

await test('a longer PDF is judged first on a section window, and a decided verdict stops there', async () => {
  const doc = db.select().from(sourceDocs).where(eq(sourceDocs.id, bigDoc)).get()
  assert.ok((doc?.charCount ?? 0) > INLINE_BUDGET_CHARS)
  for (const verdict of ['correct', 'partially_correct', 'incorrect'] as const) {
    const { ask, calls } = fakeAsk([{ verdict, passages: [{ paragraphId: 'lgp-2', quote: 'Speed is the magnitude of velocity' }] }])
    const result = await judgePdfNote('Speed has a direction.', 'ctx', bigDoc, { sectionId: bigKinematics }, ask)
    assert.equal(calls.length, 1)
    assert.equal(calls[0].extra, undefined)
    assert.match(calls[0].prompt, /## Kinematics\n\[lgp-1\][^\n]*\n\[lgp-2\]/)
    assert.ok(calls[0].prompt.length < 36_000 + 1000)
    assert.equal(result.verdict, verdict)
    assert.deepEqual(result.sources, [judgedBig('section')])
    assert.equal(result.sourcePassages[0].paragraphId, 'lgp-2')
  }
})

await test('not_addressed on the section window escalates once to the source tools, which cite split blocks by base ID', async () => {
  const { ask, calls } = fakeAsk([
    { verdict: 'not_addressed', passages: [] },
    {
      verdict: 'correct',
      passages: [
        { paragraphId: 'lgp-900~2', quote: gyroscope },
        { paragraphId: 'lgp-1', quote: 'A sentence no block holds.' },
      ],
    },
  ])
  const result = await judgePdfNote('A gyroscope keeps its axis.', 'ctx', bigDoc, { sectionId: bigKinematics }, ask)
  assert.equal(calls.length, 2)
  const [, tools] = calls
  assert.equal(tools.system, `${SYSTEM_PROMPT}\n\n${SOURCE_TOOLS_PROMPT}`)
  assert.deepEqual(tools.extra?.allowedTools, SOURCE_TOOL_NAMES)
  assert.equal(tools.extra?.maxTurns, TOOL_MAX_TURNS)
  assert.equal(tools.extra?.mcpServers?.sources.name, 'sources')
  assert.deepEqual(tools.extra?.telemetry?.(), { 'agent.tool_calls': 0, 'agent.tool_chars': 0 })
  assert.match(tools.prompt, /^ctx\n\n<statement>\nA gyroscope keeps its axis\.\n<\/statement>\n\n<source doc="d1" title="Source pdf-big">\n<outline>/)
  assert.match(tools.prompt, /<already_checked>The section "Kinematics" was already read in full/)
  assert.equal(tools.prompt.includes(bigDoc), false)
  assert.deepEqual(result, { verdict: 'correct', sourcePassages: [gyroPassage], sources: [judgedBig('tools')], model: result.model })
})

await test('the tool pass retries once when no passage matches, then gives up', async () => {
  const wrong = { verdict: 'incorrect', passages: [{ paragraphId: 'lgp-900', quote: 'Gyroscopes fall over at once.' }] }
  const { ask, calls } = fakeAsk([{ verdict: 'not_addressed', passages: [] }, wrong, wrong])
  await assert.rejects(judgePdfNote('Gyroscopes fall over.', 'ctx', bigDoc, {}, ask), /did not return a passage/)
  assert.equal(calls.length, 3)
  assert.match(calls[2].prompt, /were not found verbatim in the source:\n- \[lgp-900\] Gyroscopes fall over at once\./)
})

await test('answerIndexedQuestion answers through the source tools in at most two sentences of verified passages', async () => {
  const { ask, calls } = fakeAsk([
    { answer: 'Velocity has a direction. Speed does not. Both are rates.', passages: [{ paragraphId: 'lgp-1', quote: 'Velocity is the rate of change of position' }] },
    {
      answer: 'A gyroscope resists changes to its axis. It keeps spinning.',
      passages: [
        { paragraphId: 'lgp-900~2', quote: gyroscope },
        { paragraphId: 'lgp-2', quote: 'A sentence no block holds.' },
      ],
    },
  ])
  const answer = await answerIndexedQuestion('What does a gyroscope do?', 'Gyroscope', bigDoc, bigKinematics, ask)
  assert.deepEqual(answer, { text: 'A gyroscope resists changes to its axis. It keeps spinning.', sourcePassages: [gyroPassage] })
  assert.equal(calls.length, 2)
  assert.ok(calls.every((c) => c.system.endsWith(SOURCE_TOOLS_PROMPT) && c.extra?.allowedTools === SOURCE_TOOL_NAMES))
  assert.match(calls[0].prompt, /^The learner's question is about the concept "Gyroscope"\.\n\n<question>\nWhat does a gyroscope do\?\n<\/question>\n\n<source doc="d1"/)
  assert.match(calls[0].prompt, /<asked_in_section>\n<article title="Source pdf-big">\n## Kinematics\n\[lgp-1\]/)
  assert.match(calls[1].prompt, /Your previous answer had 3 sentences\. Answer in at most 2\.$/)

  const long = { answer: 'One sentence here. Two sentences here. Three sentences here.', passages: [{ paragraphId: 'lgp-900', quote: gyroscope }] }
  const capped = await answerIndexedQuestion('Say more.', 'Gyroscope', bigDoc, undefined, fakeAsk([long, long]).ask)
  assert.deepEqual(capped, { text: 'One sentence here. Two sentences here.', sourcePassages: [gyroPassage] })
  await assert.rejects(answerIndexedQuestion('Q?', 'T', 'missing', undefined, fakeAsk([]).ask), /No source article/)
})

await test('a section too big for the window is reported to the tool pass as only partly read', async () => {
  const magnetar = 'A magnetar slows its spin as its magnetic field decays.'
  const huge = section(
    'Huge',
    Array.from({ length: 40 }, (_, i): [string, string] => [`lgp-h${i}`, i === 35 ? `${magnetar} ${filler(i)}` : filler(i)]),
  )
  pdfSource('pdf-huge', kinematics + huge + Array.from({ length: 30 }, (_, i) => section(`Tail ${i}`, [[`lgp-t${i}`, filler(i)]])).join(''))
  const hugeDoc = ensureWebSourceIndexed('pdf-huge')
  assert.ok(hugeDoc)
  const hugeSection = db
    .select({ id: sourceSections.id })
    .from(sourceSections)
    .where(and(eq(sourceSections.docId, hugeDoc), eq(sourceSections.title, 'Huge')))
    .get()?.id
  const { ask, calls } = fakeAsk([
    { verdict: 'not_addressed', passages: [] },
    { verdict: 'correct', passages: [{ paragraphId: 'lgp-h35', quote: magnetar }] },
  ])
  const result = await judgePdfNote('A magnetar spins down.', 'ctx', hugeDoc, { sectionId: hugeSection }, ask)
  assert.equal(result.verdict, 'correct')
  assert.match(
    calls[1].prompt,
    /<already_checked>Only part of section "Huge" was read in Pass 1 and it did not settle the statement; unread parts of that section or other sections may still address it\.<\/already_checked>/,
  )
  assert.equal(calls[1].prompt.includes('was already read in full'), false)
})

await test('a short structured PDF is judged on its reader paragraphs only', async () => {
  const docId = indexSource({
    kind: 'pdf',
    refKey: 'test:structured-short',
    webSourceId: null,
    title: 'Heat',
    contentVersion: 'v1',
    pageCount: null,
    sections: [{ key: 'body', parentKey: null, title: '1 Heat' }, { key: 'refs', parentKey: null, title: 'References', role: 'references' }],
    blocks: [
      { id: 'pb-para', sectionKey: 'body', type: 'paragraph', text: 'Heat flows from a hotter body to a colder one.' },
      { id: 'pb-tbl', sectionKey: 'body', type: 'table', text: 'metal | conductivity\ncopper | 401' },
      { id: 'pb-ex', sectionKey: 'body', type: 'paragraph', text: 'Exercise 1.1 Compute the heat that melts ice.', calloutKind: 'exercise' },
      { id: 'pb-ref', sectionKey: 'refs', type: 'paragraph', text: 'Fourier, J. The Analytical Theory of Heat. Paris, 1822.' },
    ],
  })
  const { ask, calls } = fakeAsk([{ verdict: 'correct', passages: [{ paragraphId: 'pb-para', quote: 'Heat flows from a hotter body' }] }])
  await judgePdfNote('Heat flows from hot to cold.', 'ctx', docId, {}, ask)
  assert.match(calls[0].prompt, /\[pb-para\] Heat flows/)
  for (const left of ['pb-tbl', 'pb-ex', 'pb-ref', 'Fourier', 'copper | 401', 'Exercise 1.1']) { assert.equal(calls[0].prompt.includes(left), false, left) }
})

const note = (id: string) => db.select().from(notes).where(eq(notes.id, id)).get()
const indexedFor = (id: string) => db.select().from(sourceDocs).where(eq(sourceDocs.webSourceId, id)).get()

await test('noteJudgeInput indexes a PDF Source and judges it through judgePdfNote, and leaves a web page Note as before', async () => {
  pdfSource('pdf-route', kinematics)
  pdfSource('web-route', kinematics, 'server_fetch')
  for (const [id, webSourceId] of [['n-pdf', 'pdf-route'], ['n-web', 'web-route']]) {
    db.insert(notes).values({ id, webSourceId, text: 'Velocity has a direction.', createdAt: at }).run()
  }
  const pdfNote = note('n-pdf')
  assert.ok(pdfNote)
  assert.equal(indexedFor('pdf-route'), undefined)
  const pdf = await noteJudgeInput(pdfNote)
  assert.ok(!('error' in pdf))
  assert.equal(pdf.context, `The statement is the learner's note written while reading the web article "Source pdf-route".`)
  assert.deepEqual(pdf.sources, [])
  assert.equal(typeof pdf.judge, 'function')
  assert.equal(indexedFor('pdf-route')?.kind, 'pdf')

  const webNote = note('n-web')
  assert.ok(webNote)
  const web = await noteJudgeInput(webNote)
  assert.ok(!('error' in web))
  assert.equal(web.judge, undefined)
  assert.deepEqual(web.sources.map((s) => [s.webSourceId, s.paragraphs.length, s.window]), [['web-route', 2, undefined]])
  assert.equal(indexedFor('web-route'), undefined)
})
