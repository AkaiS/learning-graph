// Serves the Golden Set for a person to review, on 127.0.0.1 only. /judge: ten statements judged without seeing any
// verdict. /set: every statement with its facts and marks. Each answer is saved as it is made, and /answers returns them.
// Usage: npm run eval:synthesis:review -- [--runs <runs file>] [--port <n>]
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { IncomingMessage } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { Verdict } from '../../shared/types.ts'
import { JUDGMENT_LABEL } from '../../shared/verdictLabels.ts'
import { Dataset, documentsOf } from './dataset.ts'
import type { Case, Mark } from './dataset.ts'
import { Outcome, placeCase } from './score.ts'
import type { PlacedCase } from './score.ts'

const { values: args } = parseArgs({ options: { runs: { type: 'string' }, port: { type: 'string', default: '4792' } } })
const port = z.coerce.number().int().positive().parse(args.port)

/** Judged blind. Chosen where people can differ: sound reasoned links, subtle wrong causes, an overstatement, and a missing passage. */
const BLIND_SET = [
  'electromagnet-always', 'ground-charge-wikipedia', 'light-electrons', 'bolt-charge', 'power-line-removed',
  'meissner-zero-resistance', 'thin-wire', 'free-electron-per-atom', 'battery-chemicals', 'slow-electrons',
]
/** Passages shown open for each fact. The others start closed. */
const OPEN_PASSAGES = 2

const dir = mkdtempSync(join(tmpdir(), 'lg-synthesis-review-'))
process.env.LG_DB_PATH = join(dir, 'app.db')
const { db } = await import('../../server/db.ts')
const { saveDocuments } = await import('./sources.ts')
const { VARIANTS } = await import('./variants.ts')

const datasetText = readFileSync(join(import.meta.dirname, 'dataset.json'), 'utf8')
const dataset = Dataset.parse(JSON.parse(datasetText))
const datasetSha = createHash('sha256').update(datasetText).digest('hex').slice(0, 16)
const documents = await saveDocuments(dataset.documents)
db.$client.close()
rmSync(dir, { recursive: true, force: true })

const placed = dataset.cases.map((c) => placeCase(c, new Map([...documents].map(([id, d]) => [id, d.paragraphs]))))
const caseIds = new Set(dataset.cases.map((c) => c.id))
if (BLIND_SET.some((id) => !caseIds.has(id))) { throw new Error('BLIND_SET names a case that is not in the dataset') }

/** The case that a case was made from, or itself. */
const originOf = (c: Case) => c.pair?.of ?? c.id
const blindStatements = new Set(dataset.cases.filter((c) => BLIND_SET.includes(c.id)).map((c) => c.statement))
const blindOrigins = new Set(dataset.cases.filter((c) => blindStatements.has(c.statement)).map(originOf))
/** The ten, and every case with the same statement or origin: its facts and verdict give away those of the ten. */
const hiddenIds = new Set(dataset.cases.filter((c) => blindOrigins.has(originOf(c))).map((c) => c.id))

const Saved = z.object({ id: z.string(), variant: z.enum(VARIANTS), repeat: z.number(), outcome: Outcome })
const saved = args.runs ? readFileSync(args.runs, 'utf8').split('\n').filter(Boolean).map((line) => Saved.parse(JSON.parse(line))) : []

type Placed = Mark & { at: string }

function paragraphOf({ at, document }: Placed) {
  const id = at.slice(document.length + 1)
  const paragraph = documents.get(document)?.paragraphs.find((p) => p.id === id)
  if (!paragraph) { throw new Error(`No paragraph ${at}`) }
  return paragraph
}

/** A sentence that starts like this names its subject in the sentence before it. */
const LEANS_ON_THE_LAST = /^(?:This|That|These|They|Their|It|Its|He|Therefore|Thereafter|As a result|As they|Once|Similarly|However|Instead)\b/u

interface Piece {
  text: string
  /** `quote`: the marked words. `near`: the sentence before, for its subject. */
  as?: 'quote' | 'near'
}

/** The whole sentences that hold the quote, with the sentence before them when they lean on it. A display equation ends a sentence. */
function piecesOf(text: string, quote: string): Array<Piece> {
  const start = text.indexOf(quote)
  const end = start + quote.length
  const breaks = [0, ...[...text.matchAll(/(?:[.!?]["”)]?|\\\])\s+(?=["“(]?[A-Z0-9])|\s+(?=\\\[)/gu)].map((m) => m.index + m[0].length), text.length]
  const first = breaks.findLastIndex((b) => b <= start)
  const from = breaks[first]
  const to = breaks.find((b) => b >= end) ?? text.length
  const near = first > 0 && LEANS_ON_THE_LAST.test(text.slice(from)) ? text.slice(breaks[first - 1], from) : ''
  const pieces: Array<Piece> = [{ text: near, as: 'near' }, { text: text.slice(from, start) }, { text: quote, as: 'quote' }, { text: text.slice(end, to).trimEnd() }]
  return pieces.filter((p) => p.text !== '')
}

function passageOf(m: Placed) {
  const { section, text, id } = paragraphOf(m)
  return { key: `${m.at} ${m.quote.slice(0, 24)}`, document: m.document, paragraph: id, section, stance: m.stance, pieces: piecesOf(text, m.quote) }
}

/** The first mark of each stance, then the rest in the order of the dataset, which has the clearest first. */
function clearestFirst(marks: Array<Placed>) {
  const lead = (['supports', 'contradicts'] as const).flatMap((stance) => marks.find((m) => m.stance === stance) ?? [])
  return [...lead, ...marks.filter((m) => !lead.includes(m))]
}

const partOf = (title: string, status: string | null, marks: Array<Placed>) => {
  const passages = clearestFirst(marks).map(passageOf)
  return { title, status, open: passages.slice(0, OPEN_PASSAGES), closed: passages.slice(OPEN_PASSAGES) }
}

const partsOf = ({ case: c, facts, linkMarks }: PlacedCase) => {
  const parts = facts.map((f, i) => partOf(c.facts[i].claim, f.status, f.marks))
  return linkMarks.length > 0 ? [...parts, partOf('', null, linkMarks)] : parts
}

const stated = (c: Case) => ({ a: c.a.term, b: c.b.term, statement: c.statement, sources: documentsOf(c) })

const neutral = (passages: Array<ReturnType<typeof passageOf>>) => passages.map(({ stance: _stance, ...passage }) => passage)

/** The statement and its passages. No fact, stance, or id, because each of them can give the verdict away. */
function blindView(id: string, i: number) {
  const p = placed.find((q) => q.case.id === id)
  if (!p) { throw new Error(`No case ${id}`) }
  const parts = partsOf(p)
  const once = new Set<string>()
  const unseen = ({ document, paragraph, pieces }: ReturnType<typeof passageOf>) => {
    const key = `${document} ${paragraph} ${pieces.map((x) => x.text).join('')}`
    return once.has(key) ? false : Boolean(once.add(key))
  }
  // In the order of the documents, so that the order does not follow the facts.
  const order = documentsOf(p.case)
  const sorted = (passages: Array<ReturnType<typeof passageOf>>) => passages.filter(unseen).toSorted((a, b) => order.indexOf(a.document) - order.indexOf(b.document))
  const open = sorted(parts.flatMap((part) => part.open))
  const closed = sorted(parts.flatMap((part) => part.closed))
  return { n: String(i + 1), ...stated(p.case), open: neutral(open), closed: neutral(closed) }
}

/** A text of the dataset in the words of the app: verdict labels and Source titles, not stored values and ids. */
function readable(text: string | undefined): string | undefined {
  const labelled = text?.replaceAll(/\b(?:partially_correct|not_addressed|incorrect|correct)\b/gu, (value) => `“${JUDGMENT_LABEL[Verdict.parse(value)]}”`)
  const untagged = labelled?.replaceAll(/ \(pb-[0-9a-f]+\)/gu, '')
  return untagged?.replaceAll(/\b(?:[a-z]+-)+[a-z]+\b/gu, (id) => { const title = documents.get(id)?.title; return title ? `“${title}”` : id })
}

function setView(p: PlacedCase) {
  const { case: c } = p
  const blind = BLIND_SET.includes(c.id)
  const finished = answers.blind.finishedAt !== null
  if (hiddenIds.has(c.id) && !finished) { return { id: c.id, locked: true, blind, ...stated(c) } }
  const statuses = new Set(c.facts.map((f) => f.status))
  return {
    id: c.id, locked: false, ...stated(c), kind: c.kind, expected: c.expected, link: c.link, step: readable(c.step), absence: readable(c.absence), doubt: readable(c.doubt), pair: c.pair,
    parts: partsOf(p),
    openRule: c.expected === 'incorrect' && statuses.has('contradicted') && statuses.has('supported'),
    own: blind ? answers.blind.answers[c.id] : undefined,
    judged: finished ? saved.filter((r) => r.id === c.id).map(({ variant, repeat, outcome: { verdict, error, parts } }) => ({ variant, repeat, verdict, error, link: parts?.link, facts: parts?.facts })) : [],
  }
}

const BlindAnswer = z.object({ verdict: z.nullable(Verdict), comment: z.string() })
const Review = z.object({
  status: z.enum(['approved', 'change']).nullable(),
  /** The right verdict, when a change is asked and the expected one is wrong. */
  verdict: z.nullable(Verdict),
  comment: z.string(),
  /** Passages flagged as wrong, by key. */
  passages: z.record(z.string(), z.object({ comment: z.string() })),
})
const at = { updatedAt: z.string() }
const Answers = z.object({
  dataset: z.string(),
  datasetSha: z.string(),
  updatedAt: z.string().nullable(),
  blind: z.object({ finishedAt: z.string().nullable(), answers: z.record(z.string(), BlindAnswer.extend(at)) }),
  cases: z.record(z.string(), Review.extend(at)),
})

const folder = join(import.meta.dirname, 'runs/review')
mkdirSync(folder, { recursive: true })
const answersFile = join(folder, `answers-${dataset.version}.json`)
const answers: z.infer<typeof Answers> = existsSync(answersFile)
  ? Answers.parse(JSON.parse(readFileSync(answersFile, 'utf8')))
  : { dataset: dataset.version, datasetSha, updatedAt: null, blind: { finishedAt: null, answers: {} }, cases: {} }
if (answers.datasetSha !== datasetSha) { throw new Error(`${answersFile} answers an older dataset.json. Move it away to start again.`) }

function save(change: (now: string) => void) {
  const now = new Date().toISOString()
  change(now)
  answers.updatedAt = now
  writeFileSync(`${answersFile}.tmp`, `${JSON.stringify(answers, null, 2)}\n`)
  renameSync(`${answersFile}.tmp`, answersFile)
}

async function bodyOf(req: IncomingMessage): Promise<string> {
  let text = ''
  for await (const chunk of req) {
    text += String(chunk)
    if (text.length > 100_000) { throw new Error('Too large') }
  }
  return text
}

interface Reply { status: number; type: string; body: string }
const json = (body: string, status = 200): Reply => ({ status, type: 'application/json', body })
const refused = (error: string, status: number) => json(JSON.stringify({ error }), status)

const titled = { wikipedia: 'Wikipedia', web: 'Web Source', pdf: 'PDF Source' }
const sourcesJson = JSON.stringify(Object.fromEntries(dataset.documents.map((d) => [d.id, { title: documents.get(d.id)?.title, kind: titled[d.kind], license: d.license, paragraphs: documents.get(d.id)?.paragraphs }])))

function read(pathname: string): Reply {
  const common = { version: dataset.version, labels: JUDGMENT_LABEL, finished: answers.blind.finishedAt !== null, datasetSha, updatedAt: answers.updatedAt }
  if (pathname === '/judge' || pathname === '/set') { return { status: 200, type: 'text/html; charset=utf-8', body: readFileSync(join(import.meta.dirname, 'review.html'), 'utf8') } }
  if (pathname === '/sources.json') { return json(sourcesJson) }
  if (pathname === '/answers') { return json(JSON.stringify(answers)) }
  if (pathname === '/judge.json') { return json(JSON.stringify({ ...common, cases: BLIND_SET.map(blindView), answers: Object.fromEntries(BLIND_SET.map((id, i) => [i + 1, answers.blind.answers[id]])) })) }
  if (pathname === '/set.json') { return json(JSON.stringify({ ...common, cases: placed.map(setView), answers: answers.cases })) }
  return refused('Not found', 404)
}

function write(pathname: string, body: string): Reply {
  const [, page, name] = /^\/answers\/(judge|set)\/([\w-]+)$/u.exec(pathname) ?? []
  const { blind, cases } = answers
  if (page === 'judge') {
    // The answers are from before the expected verdicts were shown, so they are fixed once those are.
    if (blind.finishedAt !== null) { return refused('The ten statements are finished', 409) }
    if (name === 'finish') {
      if (BLIND_SET.some((id) => !blind.answers[id]?.verdict)) { return refused('Not every statement has an answer', 409) }
      save((now) => { blind.finishedAt = now })
      return json('{"ok":true}')
    }
    const id = BLIND_SET[Number(name) - 1]
    if (id) {
      const answer = BlindAnswer.parse(JSON.parse(body))
      save((updatedAt) => { blind.answers[id] = { ...answer, updatedAt } })
      return json('{"ok":true}')
    }
  }
  if (page === 'set' && caseIds.has(name)) {
    if (blind.finishedAt === null && hiddenIds.has(name)) { return refused('Judge the ten statements first', 409) }
    const review = Review.parse(JSON.parse(body))
    save((updatedAt) => { cases[name] = { ...review, updatedAt } })
    return json('{"ok":true}')
  }
  return refused('Not found', 404)
}

const host = `127.0.0.1:${port}`
async function answer(req: IncomingMessage): Promise<Reply> {
  // Only these pages, opened at this address, may read or write answers.
  if (req.headers.host !== host) { return refused('Wrong host', 403) }
  if (req.headers.origin && req.headers.origin !== `http://${host}`) { return refused('Wrong origin', 403) }
  const { pathname } = new URL(req.url ?? '/', `http://${host}`)
  if (req.method === 'GET') { return read(pathname) }
  if (req.method === 'PUT' && req.headers['content-type'] === 'application/json') { return write(pathname, await bodyOf(req)) }
  return refused('Not found', 404)
}

createServer((req, res) => {
  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(302, { location: answers.blind.finishedAt === null ? '/judge' : '/set' }).end()
    return
  }
  void answer(req)
    .catch((error: unknown) => refused(String(error), 400))
    .then(({ status, type, body }) => { res.writeHead(status, { 'content-type': type, 'cache-control': 'no-store' }).end(body) })
}).listen(port, '127.0.0.1', () => { console.log(`Review: http://${host}/\nAnswers: http://${host}/answers, saved in ${answersFile}`) })
