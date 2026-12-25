import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { eq } from 'drizzle-orm'
import { z } from 'zod/mini'
import type { PdfBBox } from '../shared/pdfTypes.ts'
import { WebSourceCapture } from '../shared/types.ts'
import type { PdfParser, PdfStore } from './pdf/index.ts'
import { buildPdf } from './testPdf.ts'

process.env.LG_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lg-pdf-sources-')), 'test.db')
delete process.env.PDF_PARSER_URL
const { db } = await import('./db.ts')
const { nodes, notes, pdfBlockGeometry, questions, sourceBlocks, sourceDocs, sourceSections, webSources } = await import('./schema.ts')
const { capturePdfSource, cleanupOrphanPdf, defaultPdfStore } = await import('./pdfSources.ts')
const { canonicalParseHash, createPdfjsParser } = await import('./pdf/index.ts')
const { webSourceRoutes } = await import('./webSourceRoutes.ts')
const { noteRoutes } = await import('./noteRoutes.ts')
const { questionRoutes } = await import('./questionRoutes.ts')
const ws = await import('./webSources.ts')
const { listSources } = await import('./conceptSources.ts')
const { Hono } = await import('hono')

const app = new Hono().basePath('/api')
app.route('/', webSourceRoutes)
app.route('/', noteRoutes)
app.route('/', questionRoutes)

const pdfDir = path.join(path.dirname(process.env.LG_DB_PATH), 'pdfs')
const storedFile = (hash: string) => path.join(pdfDir, `${hash}.pdf`)
const sha256 = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const urlKeyOf = (id: string) => db.select({ urlKey: webSources.urlKey }).from(webSources).where(eq(webSources.id, id)).get()?.urlKey

function paper(topic: string): Uint8Array {
  return buildPdf(
    [
      [
        [72, 720, 20, `${topic} Basics`],
        [72, 690, 11, `${topic} is a consensus algorithm that is designed to be easy to understand.`],
        [72, 676, 11, 'It elects one leader per term, and the leader replicates its log to followers.'],
        [72, 640, 11, 'A server starts an election when it hears nothing from a leader for a while.'],
      ],
      [
        [72, 720, 11, 'The election continues on the next page with the votes that each server casts.'],
        [72, 690, 20, 'Log Replication'],
        [72, 660, 11, 'The leader appends each client command to its log and replicates it to followers.'],
      ],
      [[72, 720, 11, 'A third page closes the paper with a short summary of the algorithm.']],
    ],
    { title: `${topic} in Brief` },
  )
}

function upload(bytes: Uint8Array | null, fields: Record<string, string> = {}): Promise<Response> {
  const form = new FormData()
  if (bytes) { form.append('file', new File([bytes.slice()], 'paper.pdf', { type: 'application/pdf' })) }
  for (const [key, value] of Object.entries(fields)) { form.append(key, value) }
  return Promise.resolve(app.request('http://127.0.0.1/api/web-sources/pdf', { method: 'POST', body: form }))
}

const request = (method: string, route: string) => Promise.resolve(app.request(`http://127.0.0.1/api${route}`, { method }))

await test('an uploaded PDF becomes a Web Source the reader and the judge can read', async () => {
  const bytes = paper('Raft')
  const hash = sha256(bytes)
  const { source, created, pageChanged } = await capturePdfSource({ bytes, filename: String.raw`C:\papers\raft.pdf` })

  assert.deepEqual([created, pageChanged], [true, false])
  assert.equal(source.captureMethod, 'pdf_upload')
  assert.equal(source.url, `pdf://sha256/${hash}`)
  assert.equal(source.title, 'Raft in Brief')
  const parseHash = source.pdfMeta?.parseHash ?? ''
  assert.match(parseHash, /^[0-9a-f]{64}$/)
  assert.deepEqual(source.pdfMeta && { ...source.pdfMeta, warnings: [], engines: [] }, {
    totalPages: 3,
    pageRange: { start: 1, end: 3 },
    parser: 'pdfjs',
    filename: 'raft.pdf',
    warnings: [],
    parserVersion: '1.2.0',
    parseHash,
    engines: [],
    outlineSource: 'detected_headings',
  })
  assert.deepEqual(source.pdfMeta?.engines?.map((e) => e.name), ['pdfjs-dist'])
  assert.deepEqual(fs.readFileSync(storedFile(hash)), Buffer.from(bytes))
  assert.equal(urlKeyOf(source.id), `pdf:${hash}`)

  const article = ws.getWebSource(source.id)
  assert.equal(article?.canonicalUrl, `/api/web-sources/${source.id}/pdf`)
  assert.equal(article?.pdfMeta?.totalPages, 3)
  const judged = ws.loadWebSource(source.id)
  assert.ok(judged && judged.paragraphs.length > 0)
  assert.ok(judged.paragraphs.some((p) => p.text.includes('elects one leader per term')))

  const indexed = db.select().from(sourceDocs).where(eq(sourceDocs.webSourceId, source.id)).get()
  assert.ok(indexed)
  assert.deepEqual([indexed.kind, indexed.refKey, indexed.contentVersion], ['pdf', `pdf:${source.id}`, `${hash}:${parseHash}`])
  const blocks = db.select().from(sourceBlocks).where(eq(sourceBlocks.docId, indexed.id)).orderBy(sourceBlocks.ordinal).all()
  assert.deepEqual(
    blocks.map((b) => ({ id: b.blockId, section: b.heading, text: b.text })),
    judged.paragraphs,
  )
  assert.ok(blocks.every((b) => /^pb-[0-9a-f]{12}$/.test(b.blockId)))
  assert.deepEqual(blocks.map((b) => [b.type, b.pageStart, b.pageEnd]), [
    ['paragraph', 1, 1],
    ['paragraph', 1, 1],
    ['paragraph', 2, 2],
    ['paragraph', 2, 2],
    ['paragraph', 3, 3],
  ])

  const geometry = db.select().from(pdfBlockGeometry).where(eq(pdfBlockGeometry.webSourceId, source.id)).all()
  assert.equal(geometry.length, 7, 'two headings and five paragraphs')
  const first = geometry.find((g) => g.blockId === blocks[0].blockId)
  assert.deepEqual(first?.linesJson.map((l) => [l.page, l.join]), [[1, 'space'], [1, 'end']])
  assert.deepEqual(first?.regionsJson.map((r) => r.page), [1])
  const again = await capturePdfSource({ bytes })
  assert.equal(again.created, false)
  assert.equal(db.select().from(sourceDocs).where(eq(sourceDocs.webSourceId, source.id)).get()?.indexedAt, indexed.indexedAt)
})

await test('deleting a PDF Web Source deletes its block geometry', async () => {
  const { source } = await capturePdfSource({ bytes: paper('Zab') })
  const rows = () => db.select().from(pdfBlockGeometry).where(eq(pdfBlockGeometry.webSourceId, source.id)).all().length
  assert.ok(rows() > 0)
  assert.equal((await request('DELETE', `/web-sources/${source.id}`)).status, 204)
  assert.equal(rows(), 0)
})

await test('uploading the same bytes again returns the saved Web Source', async () => {
  const bytes = paper('Paxos')
  const first = await capturePdfSource({ bytes })
  const again = await capturePdfSource({ bytes: bytes.slice() })
  assert.deepEqual([again.created, again.pageChanged, again.source.id], [false, false, first.source.id])
  const saved = listSources().filter((s) => s.kind !== 'wikipedia' && s.webSourceId === first.source.id)
  assert.deepEqual(saved.map((s) => [s.kind, s.title]), [['pdf', first.source.title]])
})

await test('a page range is its own Web Source, and the raw PDF stays until no Web Source uses it', async () => {
  const bytes = paper('Viewstamped')
  const hash = sha256(bytes)
  const whole = await capturePdfSource({ bytes })
  const firstPage = await capturePdfSource({ bytes, pageRange: { start: 1, end: 1 } })

  assert.equal(firstPage.created, true)
  assert.notEqual(firstPage.source.id, whole.source.id)
  assert.equal(urlKeyOf(firstPage.source.id), `pdf:${hash}:1-1`)
  assert.deepEqual(firstPage.source.pdfMeta?.pageRange, { start: 1, end: 1 })
  assert.equal(urlKeyOf(whole.source.id), `pdf:${hash}`)
  assert.deepEqual(ws.getWebSource(whole.source.id)?.pdfMeta?.pageRange, { start: 1, end: 3 })

  assert.equal((await request('DELETE', `/web-sources/${whole.source.id}`)).status, 204)
  assert.ok(fs.existsSync(storedFile(hash)), 'the page-range Web Source still uses the PDF')
  assert.equal((await request('DELETE', `/web-sources/${firstPage.source.id}`)).status, 204)
  assert.equal(fs.existsSync(storedFile(hash)), false)
})

await test('a file that is not a readable PDF, or a bad page range, is refused before anything is stored', async () => {
  const before = fs.existsSync(pdfDir) ? fs.readdirSync(pdfDir).length : 0
  const bytes = paper('Refused')
  const refusals: Array<[string, Parameters<typeof capturePdfSource>[0]]> = [
    ['empty', { bytes: new Uint8Array() }],
    ['not a PDF', { bytes: new TextEncoder().encode('<html>not a pdf</html>') }],
    ['corrupt', { bytes: new TextEncoder().encode('%PDF-1.4\ngarbage') }],
    ['backwards range', { bytes, pageRange: { start: 2, end: 1 } }],
    ['range past the end', { bytes, pageRange: { start: 5, end: 6 } }],
    ['no sidecar configured', { bytes, parser: 'http_sidecar' }],
  ]
  for (const [label, input] of refusals) {
    await assert.rejects(capturePdfSource(input), ws.WebSourceInputError, label)
  }
  assert.equal(fs.existsSync(pdfDir) ? fs.readdirSync(pdfDir).length : 0, before)
})

await test('POST /web-sources/pdf saves an upload, and GET /web-sources/:id/pdf serves its bytes', async () => {
  const bytes = paper('Chubby')
  const created = await upload(bytes, { title: 'Chubby lock service' })
  assert.equal(created.status, 201)
  const { source } = WebSourceCapture.parse(await created.json())
  assert.equal(source.title, 'Chubby lock service')
  assert.equal((await upload(bytes)).status, 200)

  const served = await request('GET', `/web-sources/${source.id}/pdf`)
  assert.equal(served.status, 200)
  assert.equal(served.headers.get('content-type'), 'application/pdf')
  assert.equal(served.headers.get('x-content-type-options'), 'nosniff')
  assert.match(served.headers.get('content-disposition') ?? '', /^inline; filename="paper\.pdf"/)
  assert.deepEqual(new Uint8Array(await served.arrayBuffer()), bytes)

  assert.equal((await request('GET', '/web-sources/missing/pdf')).status, 404)
  assert.equal((await request('DELETE', `/web-sources/${source.id}`)).status, 204)
  assert.equal(fs.existsSync(storedFile(sha256(bytes))), false)
  assert.equal((await request('GET', `/web-sources/${source.id}/pdf`)).status, 404)
})

await test('POST /web-sources/pdf answers 400 for a missing file, a half page range, or an unknown parser', async () => {
  const ErrorBody = z.object({ error: z.string() })
  const bytes = paper('Spanner')
  for (const [res, error] of [
    [await upload(null), 'file is required'],
    [await upload(bytes, { startPage: '2' }), 'startPage and endPage go together'],
    [await upload(bytes, { startPage: 'two', endPage: '3' }), 'Page range NaN-3 is not a valid 1-based range'],
    [await upload(bytes, { parser: 'tesseract' }), 'parser must be auto, pdfjs, or http_sidecar'],
    [await upload(new TextEncoder().encode('hello')), 'The file is not a PDF'],
  ] as const) {
    assert.deepEqual([res.status, ErrorBody.parse(await res.json()).error], [400, error])
  }
})

const postJson = (route: string, body: unknown) =>
  Promise.resolve(app.request(`http://127.0.0.1/api${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }))
const sleep = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })

const nudged = (bbox: PdfBBox): PdfBBox => [bbox[0] + 1, bbox[1], bbox[2] + 1, bbox[3]]

/** A pdfjs parser that calls `onParse` and waits for the promise it returns before parsing. */
function pausedParser(onParse: () => Promise<void>): PdfParser {
  const pdfjs = createPdfjsParser()
  return { name: 'pdfjs', parse: async (bytes, options) => { await onParse(); return pdfjs.parse(bytes, options) } }
}

await test('deleting a PDF Web Source while the same PDF uploads again keeps the raw file for the upload', async () => {
  const bytes = paper('Bully')
  const hash = sha256(bytes)
  const { source } = await capturePdfSource({ bytes })
  let parsing!: () => void
  const started = new Promise<void>((resolve) => { parsing = resolve })
  let resume!: () => void
  const paused = new Promise<void>((resolve) => { resume = resolve })
  const upload = capturePdfSource({ bytes, parser: 'pdfjs' }, { store: defaultPdfStore(), textParser: pausedParser(() => { parsing(); return paused }) })
  await started

  assert.equal((await request('DELETE', `/web-sources/${source.id}`)).status, 204)
  assert.ok(fs.existsSync(storedFile(hash)), 'the upload in progress still needs the file')
  resume()
  const again = await upload
  assert.equal(again.created, true)
  assert.equal((await request('GET', `/web-sources/${again.source.id}/pdf`)).status, 200)
})

await test('an upload waits for a delete of the same raw PDF that already started, then stores the file again', async () => {
  const bytes = paper('Gossip')
  const hash = sha256(bytes)
  const store = defaultPdfStore()
  await store.put(bytes)
  let finishDelete!: () => void
  const deleteHeld = new Promise<void>((resolve) => { finishDelete = resolve })
  const slowDelete: PdfStore = { ...store, delete: async (h) => { await deleteHeld; return store.delete(h) } }
  const deletion = cleanupOrphanPdf(hash, slowDelete)

  const upload = capturePdfSource({ bytes }, { store, textParser: createPdfjsParser() })
  assert.equal(await Promise.race([upload.then(() => 'saved'), sleep(200).then(() => 'waiting')]), 'waiting')
  finishDelete()
  await deletion
  const { source } = await upload
  assert.ok(fs.existsSync(storedFile(hash)))
  assert.equal((await request('GET', `/web-sources/${source.id}/pdf`)).status, 200)
})

await test('a re-upload whose parse changes only geometry replaces the geometry and re-indexes, and a rename alone does not', async () => {
  const bytes = paper('Chord')
  const hash = sha256(bytes)
  const first = await capturePdfSource({ bytes, filename: 'chord.pdf' })
  const indexedAt = () => db.select().from(sourceDocs).where(eq(sourceDocs.webSourceId, first.source.id)).get()?.indexedAt
  const before = indexedAt()
  const renamed = await capturePdfSource({ bytes, filename: 'renamed.pdf' })
  assert.deepEqual([renamed.source.pdfMeta?.filename, renamed.source.pdfMeta?.parseHash, indexedAt()], ['chord.pdf', first.source.pdfMeta?.parseHash, before])

  const pdfjs = createPdfjsParser()
  const correctedGeometry: PdfParser = {
    name: 'pdfjs',
    parse: async (b, options) => {
      const parsed = await pdfjs.parse(b, options)
      assert.ok(parsed.structured)
      const ir = { ...parsed.structured.ir, blocks: parsed.structured.ir.blocks.map((block) => ({ ...block, lines: block.lines.map((l) => ({ ...l, bbox: nudged(l.bbox) })) })) }
      return { ...parsed, structured: { ir, parseHash: canonicalParseHash(ir) } }
    },
  }
  const again = await capturePdfSource({ bytes, filename: 'chord.pdf', parser: 'pdfjs' }, { store: defaultPdfStore(), textParser: correctedGeometry })
  const parseHash = again.source.pdfMeta?.parseHash
  assert.equal(again.pageChanged, false)
  assert.notEqual(parseHash, first.source.pdfMeta?.parseHash)
  assert.equal(ws.getWebSource(first.source.id)?.pdfMeta?.parseHash, parseHash)
  const geometry = db.select().from(pdfBlockGeometry).where(eq(pdfBlockGeometry.webSourceId, first.source.id)).all()
  assert.ok(geometry.every((g) => g.linesJson.every((l) => l.bbox[0] === 73)))
  assert.equal(db.select().from(sourceDocs).where(eq(sourceDocs.webSourceId, first.source.id)).get()?.contentVersion, `${hash}:${parseHash}`)
})

/** An indexed PDF Source and the id of one of its sections. */
async function indexedPdf(topic: string) {
  const { source } = await capturePdfSource({ bytes: paper(topic) })
  const doc = db.select().from(sourceDocs).where(eq(sourceDocs.webSourceId, source.id)).get()
  assert.ok(doc)
  const section = db.select().from(sourceSections).where(eq(sourceSections.docId, doc.id)).all().find((s) => s.title.includes('Log Replication'))
  assert.ok(section)
  return { webSourceId: source.id, docId: doc.id, sectionId: section.id }
}

await test('POST /nodes/:id/questions saves the Source and the section of the block a PDF Question was asked at', async () => {
  const pbft = await indexedPdf('PBFT')
  const tendermint = await indexedPdf('Tendermint')
  const nodeId = 'node-consensus'
  db.insert(nodes).values({ id: nodeId, term: 'Consensus', x: 0, y: 0, createdAt: new Date().toISOString() }).run()
  const ask = async (extra: { webSourceId?: string; readingBlockId?: string | number }) => {
    const res = await postJson(`/nodes/${nodeId}/questions`, { text: 'Who replicates the log?', ...extra })
    const body = z.object({ id: z.optional(z.string()), error: z.optional(z.string()) }).parse(await res.json())
    const row = body.id ? db.select().from(questions).where(eq(questions.id, body.id)).get() : undefined
    return [res.status, row ? [row.sourceDocId, row.sourceSectionId] : body.error]
  }

  const { webSourceId, docId, sectionId } = pbft
  const readingBlockId = db.select().from(sourceBlocks).where(eq(sourceBlocks.sectionId, sectionId)).get()?.blockId
  const foreignBlockId = db.select().from(sourceBlocks).where(eq(sourceBlocks.docId, tendermint.docId)).all().find((b) => b.text.includes('Tendermint'))?.blockId
  assert.ok(readingBlockId && foreignBlockId)
  assert.deepEqual(await ask({ webSourceId, readingBlockId }), [201, [docId, sectionId]])
  assert.deepEqual(await ask({ webSourceId }), [201, [docId, null]])
  assert.deepEqual(await ask({ webSourceId, readingBlockId: foreignBlockId }), [201, [docId, null]])
  assert.deepEqual(await ask({}), [201, [null, null]])
  assert.deepEqual(await ask({ webSourceId: 'missing', readingBlockId }), [404, 'Web source not found'])
  assert.deepEqual(await ask({ readingBlockId }), [400, 'A reading position needs a web source'])
  assert.deepEqual(await ask({ webSourceId, readingBlockId: 2 }), [400, 'readingBlockId must be a block id'])
})

await test('POST /notes saves the reading position a PDF Note was written at', async () => {
  const hotstuff = await indexedPdf('HotStuff')
  const other = await indexedPdf('Narwhal')
  const blockId = db.select().from(sourceBlocks).where(eq(sourceBlocks.docId, hotstuff.docId)).get()?.blockId
  const write = async (extra: { sourceSectionId?: number; sourcePage?: number; readingBlockId?: string; webSourceId?: null; nodeIds?: Array<string> }) => {
    const res = await postJson('/notes', { text: 'The leader replicates its log.', webSourceId: hotstuff.webSourceId, ...extra })
    const body = z.object({ id: z.optional(z.string()), error: z.optional(z.string()) }).parse(await res.json())
    const row = body.id ? db.select().from(notes).where(eq(notes.id, body.id)).get() : undefined
    return [res.status, row ? [row.sourceSectionId, row.sourcePage, row.readingBlockId] : body.error]
  }

  assert.deepEqual(await write({ sourceSectionId: hotstuff.sectionId, sourcePage: 2, readingBlockId: blockId }), [201, [hotstuff.sectionId, 2, blockId]])
  assert.deepEqual(await write({}), [201, [null, null, null]])
  assert.deepEqual(await write({ sourceSectionId: other.sectionId }), [400, 'sourceSectionId is not a section of this web source'])
  assert.deepEqual(await write({ sourcePage: 0 }), [400, 'sourcePage must be a positive integer'])
  assert.deepEqual(await write({ readingBlockId: '' }), [400, 'readingBlockId must be a block id'])
  assert.deepEqual(await write({ webSourceId: null, nodeIds: ['node-consensus'], sourcePage: 1 }), [400, 'A reading position needs a web source'])
})
