import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { articleOption, expect, loadRun, openMenuItem, session } from '../scripts/lib.mjs'
import { sqliteRows, stubNoteJudge } from '../scripts/webFixture.mjs'

const TITLE = 'Gauss Law Verification Notes'
const QUOTE = 'Gauss law states that electric flux through a closed surface depends only on the enclosed charge.'
const NOTE = 'Electric flux through a closed surface depends only on enclosed charge.'

// What the stub OCR sidecar answers for every PDF (the contract is in server/pdf/httpSidecarParser.ts).
const PARSED = {
  title: TITLE,
  total_pages: 2,
  markdown: `${QUOTE}\n\nThe flux is $\\Phi_E$ and the charge is $Q$.\n\n$$\\Phi_E = \\frac{Q}{\\varepsilon_0}$$\n`,
}

async function startSidecar() {
  if (!run.PDF_PARSER_URL) {
    throw new Error('launch this run with PDF_PARSER_URL=http://127.0.0.1:<free port> scripts/launch.sh')
  }
  const server = http.createServer((req, res) => {
    req.resume().on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(PARSED))
    })
  })
  const { hostname, port } = new URL(run.PDF_PARSER_URL)
  await new Promise((resolve, reject) => server.once('error', reject).listen(Number(port), hostname, resolve))
  return server
}

// Minimal valid 1-page PDF with no text layer so the heuristic gate routes to the OCR sidecar.
function minimalPdfBytes() {
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R >>\nendobj\n',
    '4 0 obj\n<< /Length 0 >>\nstream\n\nendstream\nendobj\n',
  ]
  let out = '%PDF-1.4\n'
  const offsets = [0]
  for (const obj of objects) {
    offsets.push(Buffer.byteLength(out, 'utf8'))
    out += obj
  }
  const xrefAt = Buffer.byteLength(out, 'utf8')
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  for (let i = 1; i < offsets.length; i++) {
    out += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`
  }
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefAt}\n%%EOF\n`
  return Buffer.from(out, 'utf8')
}

const run = loadRun(process.argv[2])
const s = await session(run, 'pdf-upload', { viewport: { width: 1280, height: 800 } })
const { page, step } = s
let ok = false
let sidecar = null

const pdfPath = path.join(run.RUN_DIR, 'state', 'sample.pdf')
fs.writeFileSync(pdfPath, minimalPdfBytes())

try {
  sidecar = await startSidecar()
  const judge = await stubNoteJudge(page.context(), run, step)
  judge.quotes = [QUOTE]

  await page.goto(run.WEB_URL)

  const upload = async (file) => {
    const [chooser] = await Promise.all([
      page.waitForEvent('filechooser'),
      page.getByRole('button', { name: 'Upload PDF' }).click(),
    ])
    await chooser.setFiles(file)
  }

  step('open Sources and upload sample.pdf')
  await openMenuItem(page, 'Sources')
  await page.getByRole('heading', { name: 'Sources', exact: true }).waitFor()
  await upload(pdfPath)

  await page.waitForURL((url) => url.searchParams.has('src'), { timeout: 15000 })
  await page.locator('article h1').filter({ hasText: TITLE }).waitFor({ timeout: 15000 })
  await s.capture('pdf-reader-open')

  step('check the ⋯ menu, KaTeX math rendering, and Open original PDF endpoint')
  const openOriginal = await articleOption(page, 'Open original')
  await openOriginal.getByText(/PDF · 2 pages · OCR/).waitFor()
  const href = await openOriginal.getAttribute('href')
  await page.keyboard.press('Escape')
  const mathCheck = await page.evaluate(() => ({
    katexCount: document.querySelectorAll('article .katex').length,
    katexErrors: document.querySelectorAll('article .katex-error').length,
    displayCount: document.querySelectorAll('article .katex-display').length,
  }))
  expect(
    mathCheck.katexCount >= 2 && mathCheck.displayCount >= 1 && mathCheck.katexErrors === 0,
    `KaTeX rendered inline + display math with 0 errors (got ${JSON.stringify(mathCheck)})`,
  )

  const sources = await s.api('/web-sources')
  expect(sources.length === 1 && sources[0].title === TITLE && sources[0].captureMethod === 'pdf_upload', `one PDF source saved (got ${JSON.stringify(sources)})`)
  const sourceId = sources[0].id

  expect(href === `/api/web-sources/${sourceId}/pdf`, `Open original href matches PDF route (got ${href})`)
  const pdfResp = await fetch(`${run.WEB_URL}${href}`)
  expect(pdfResp.status === 200, `GET ${href} returned ${pdfResp.status}`)
  expect((pdfResp.headers.get('content-type') ?? '').includes('application/pdf'), `content-type is application/pdf (got ${pdfResp.headers.get('content-type')})`)
  expect(pdfResp.headers.get('x-content-type-options') === 'nosniff', `nosniff header present`)
  const rawHead = Buffer.from(await pdfResp.arrayBuffer()).subarray(0, 5).toString('utf8')
  expect(rawHead === '%PDF-', `raw PDF bytes start with %PDF- (got ${rawHead})`)

  step('verify Indexing P1 populated source_docs and source_blocks in SQLite')
  const docs = sqliteRows(run, `SELECT id, kind, block_count FROM source_docs WHERE web_source_id = '${sourceId}'`)
  expect(docs.length === 1 && docs[0].kind === 'pdf' && docs[0].block_count >= 1, `PDF auto-indexed in source_docs (got ${JSON.stringify(docs)})`)

  step('write a Note on the PDF and verify stubbed Note Judgment')
  await page.getByRole('button', { name: 'Notes', exact: true }).click()
  const composer = page.getByPlaceholder('Write what you understood from this page…')
  await composer.fill(NOTE)
  await composer.press('Enter')
  await page.getByText(NOTE).waitFor()
  await page.getByText('Substantiated', { exact: true }).first().waitFor()
  expect(judge.calls === 1, `judge stub answered once (got ${judge.calls})`)
  await s.capture('pdf-note-judged')

  step('a file that is not a PDF is refused, and the same PDF again opens the saved one')
  await openMenuItem(page, 'Sources')
  await upload({ name: 'fake.pdf', mimeType: 'application/pdf', buffer: Buffer.from('plain text') })
  await page.getByText('The file is not a PDF').waitFor()
  await s.capture('refused')
  await upload(pdfPath)
  await page.getByRole('heading', { name: 'Sources', exact: true }).waitFor({ state: 'detached' })
  expect(new URL(page.url()).searchParams.get('src') === sourceId, 'the second upload opens the same Web Source')
  expect((await s.api('/web-sources')).length === 1, 'the second upload adds no row')

  step('return to Sources, confirm PDF row, and delete with raw-file cleanup')
  await openMenuItem(page, 'Sources')
  await page.getByText('PDF · 2 pages').waitFor()
  await s.capture('sources-list')
  page.once('dialog', (dialog) => dialog.accept())
  await page.getByRole('button', { name: `Delete ${TITLE}` }).click()
  await page.getByText(/^No sources yet\./).waitFor({ timeout: 10000 })

  const afterSources = await s.api('/web-sources')
  expect(afterSources.length === 0, `GET /api/web-sources is [] after delete (got ${afterSources.length})`)
  const afterDocs = sqliteRows(run, `SELECT id FROM source_docs WHERE web_source_id = '${sourceId}'`)
  expect(afterDocs.length === 0, `source_docs cascaded on delete (got ${afterDocs.length})`)
  const pdfDir = path.join(path.dirname(run.LG_DB_PATH), 'pdfs')
  const remainingPdfs = fs.existsSync(pdfDir) ? fs.readdirSync(pdfDir).filter((f) => f.endsWith('.pdf')) : []
  expect(remainingPdfs.length === 0, `raw PDF cleaned up from disk (remaining: ${JSON.stringify(remainingPdfs)})`)
  await s.capture('pdf-deleted')

  step('phone: upload the PDF from Sources')
  const phone = await page.context().browser().newPage({ viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true })
  const shot = (name) => phone.screenshot({ path: path.join(run.evidence, `pdf-upload/phone-${name}.png`) })
  try {
    await phone.goto(`${run.WEB_URL}/#read`)
    await phone.getByRole('button', { name: 'Sources', exact: true }).tap()
    await phone.getByText(/^No sources yet\./).waitFor()
    const phoneUpload = async (file) => {
      const [chooser] = await Promise.all([
        phone.waitForEvent('filechooser'),
        phone.getByRole('button', { name: 'Upload PDF' }).tap(),
      ])
      await chooser.setFiles(file)
    }
    await phoneUpload({ name: 'fake.pdf', mimeType: 'application/pdf', buffer: Buffer.from('plain text') })
    await phone.getByText('The file is not a PDF').waitFor()
    await shot('refused')
    await phoneUpload(pdfPath)
    await phone.waitForURL((url) => url.searchParams.has('src'), { timeout: 15000 })
    await phone.locator('article h1').filter({ hasText: TITLE }).waitFor({ timeout: 15000 })
    await (await articleOption(phone, 'Open original')).getByText(/PDF · 2 pages · OCR/).waitFor()
    await phone.keyboard.press('Escape')
    const phoneSources = await s.api('/web-sources')
    expect(
      phoneSources.length === 1 && phoneSources[0].id === new URL(phone.url()).searchParams.get('src'),
      `the phone reader shows the one saved PDF (got ${JSON.stringify(phoneSources)})`,
    )
    const widths = await phone.evaluate(() => [document.documentElement.scrollWidth, innerWidth])
    expect(widths[0] <= widths[1], `the PDF does not widen the phone page (got ${widths})`)
    await shot('reader')
  } catch (error) {
    await shot('failure').catch(() => {})
    throw error
  }

  ok = true
} catch (error) {
  step(`ERROR ${error.stack ?? error}`)
  await s.capture('failure').catch(() => {})
} finally {
  sidecar?.close()
  await s.close(ok)
  console.log(ok ? 'RESULT pass' : 'RESULT fail')
  process.exitCode = ok ? 0 : 1
}
