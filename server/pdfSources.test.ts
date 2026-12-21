import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { eq } from 'drizzle-orm'
import { z } from 'zod/mini'
import { WebSourceCapture } from '../shared/types.ts'
import { buildPdf } from './testPdf.ts'

process.env.LG_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lg-pdf-sources-')), 'test.db')
delete process.env.PDF_PARSER_URL
const { db } = await import('./db.ts')
const { pdfBlockGeometry, sourceBlocks, sourceDocs, webSources } = await import('./schema.ts')
const { capturePdfSource } = await import('./pdfSources.ts')
const { webSourceRoutes } = await import('./webSourceRoutes.ts')
const ws = await import('./webSources.ts')
const { Hono } = await import('hono')

const app = new Hono().basePath('/api')
app.route('/', webSourceRoutes)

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
    parserVersion: '1.0.0',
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
