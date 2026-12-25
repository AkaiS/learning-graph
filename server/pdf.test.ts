import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { parse } from 'node-html-parser'
import { normalize } from '../shared/articleText.ts'
import { StructuredParsedPdf } from '../shared/pdfTypes.ts'
import { articleParagraphs } from './articleText.ts'
import { buildVocabulary, cleanPdfText, joinPieces } from './pdf/dehyphenate.ts'
import { DEFAULT_SIDECAR_TIMEOUT_MS } from './pdf/httpSidecarParser.ts'
import {
  canonicalParseHash,
  createHttpSidecarParser,
  createPdfjsParser,
  createPdfStore,
  createRoutedPdfParser,
  DEFAULT_GATE_THRESHOLDS,
  DEFAULT_MAX_CHUNK_CHARS,
  evaluatePdfGate,
  markdownToHtml,
  middleJsonToPdf,
  pdfArticleHtml,
  PDF_ID_PATTERN,
  pdfMatchKey,
  pdfParagraphs,
  PdfSidecarError,
  planPageRanges,
  probePdf,
  resolvePageRange,
} from './pdf/index.ts'
import type { ParsedPdf, PdfPageSignal, PdfParser } from './pdf/index.ts'
import { sectionRole } from './pdf/structure.ts'
import { buildPdf } from './testPdf.ts'
import type { TextLine } from './testPdf.ts'

const PAPER_LINES_PAGE_ONE: Array<TextLine> = [
  [72, 720, 20, 'Consensus Basics'],
  [72, 690, 11, 'Raft is a consensus algorithm that is designed to be easy to under-'],
  [72, 676, 11, 'stand, and it elects one leader per term.'],
  [72, 640, 11, 'A server starts an election when it hears nothing from a leader for a while.'],
]

const PAPER = buildPdf(
  [
    PAPER_LINES_PAGE_ONE,
    [
      [72, 720, 11, 'The election continues on the next page with the votes that each server casts.'],
      [72, 690, 20, 'Log Replication'],
      [72, 660, 11, 'The leader appends each client command to its log and replicates it to followers.'],
    ],
    [[72, 720, 11, 'A third page closes the paper with a short summary of the algorithm.']],
  ],
  { title: 'Raft in Brief' },
)

const sha256 = (data: Uint8Array | string) => createHash('sha256').update(data).digest('hex')

function signal(overrides: Partial<PdfPageSignal> = {}): PdfPageSignal {
  return {
    pageNumber: 1,
    charCount: 2000,
    wordCount: 350,
    lineCount: 40,
    avgCharsPerLine: 50,
    garbleRatio: 0,
    multiColumnLineRatio: 0,
    hasMathGlyphs: false,
    ...overrides,
  }
}

function fakeParser(name: PdfParser['name'], behavior: () => Promise<ParsedPdf> | ParsedPdf): PdfParser & { calls: number } {
  const parser = {
    name,
    calls: 0,
    async parse() {
      parser.calls++
      return behavior()
    },
  }
  return parser
}

const goodProbe = async () => ({ signals: [signal()] })
const garbledProbe = async () => ({ signals: [signal({ garbleRatio: 0.5 })] })

function sidecarAnswering(body: unknown, status = 200): PdfParser {
  return createHttpSidecarParser({ baseUrl: 'http://sidecar', fetchImpl: async () => Response.json(body, { status }) })
}

function numberedPages(counts: Array<number>) {
  return counts.map((charCount, i) => ({ pageNumber: i + 1, charCount }))
}

const displayMath = (tex: string) => `<math display="block" data-latex="${tex}">${tex}</math>`
const sidecarPage = (n: number) => ({ page_number: n, html: `<p>Page ${n} has a paragraph long enough to keep.</p>` })
const idAndText = (html: string) => articleParagraphs(html).map((p) => [p.id, p.text])

function parsedStub(parser: ParsedPdf['parser']): ParsedPdf {
  return { title: 't', html: '', contentHash: '', sourceHash: '', totalPages: 1, pageRange: { start: 1, end: 1 }, parser, warnings: [], pages: [] }
}

await test('probePdf measures each page of the text layer', async () => {
  const probe = await probePdf(PAPER)
  assert.equal(probe.totalPages, 3)
  assert.deepEqual(probe.pageRange, { start: 1, end: 3 })
  assert.deepEqual(probe.signals.map((s) => s.pageNumber), [1, 2, 3])
  const [first] = probe.signals
  assert.equal(first.lineCount, 4)
  assert.ok(first.charCount > 150, String(first.charCount))
  assert.ok(first.wordCount > 25)
  assert.equal(first.garbleRatio, 0)
  assert.equal(first.multiColumnLineRatio, 0)
  assert.equal(first.hasMathGlyphs, false)
  assert.equal(evaluatePdfGate(probe.signals).route, 'text_layer')
})

await test('createPdfjsParser builds sectioned, numbered, sanitized HTML across pages', async () => {
  const bytes = PAPER.slice()
  const parsed = await createPdfjsParser().parse(bytes, { filename: 'raft.pdf' })
  assert.equal(bytes.byteLength, PAPER.byteLength, 'the caller keeps its bytes')
  assert.equal(parsed.parser, 'pdfjs')
  assert.equal(parsed.title, 'Raft in Brief', 'the PDF metadata title beats the file name')
  assert.equal(parsed.totalPages, 3)
  assert.equal(parsed.sourceHash, sha256(PAPER))
  assert.equal(parsed.contentHash, sha256(parsed.html))

  const root = parse(parsed.html)
  assert.deepEqual(root.querySelectorAll('section > h2').map((h) => h.text), ['Consensus Basics', 'Log Replication'])
  const paragraphs = articleParagraphs(parsed.html)
  assert.equal(paragraphs.length, 5)
  assert.ok(paragraphs.every((p) => /^pb-[0-9a-f]{12}$/.test(p.id)), paragraphs.map((p) => p.id).join())
  assert.equal(paragraphs[0].text, 'Raft is a consensus algorithm that is designed to be easy to understand, and it elects one leader per term.')
  assert.equal(paragraphs[0].section, 'Consensus Basics')
  assert.equal(paragraphs[2].section, 'Consensus Basics', 'a section continues across the page break')
  assert.equal(paragraphs[3].section, 'Log Replication')
  assert.equal(paragraphs[4].section, 'Log Replication')

  assert.deepEqual(parsed.pages.map((p) => p.pageNumber), [1, 2, 3])
  const pageIds = parsed.pages.flatMap((p) => parse(p.html).querySelectorAll('p').map((el) => el.id))
  assert.deepEqual(pageIds, paragraphs.map((p) => p.id), 'page html shares the document numbering')
  for (const page of parsed.pages) {
    for (const p of articleParagraphs(page.html)) {
      assert.equal(p.text, paragraphs.find((d) => d.id === p.id)?.text)
    }
    assert.equal(page.charCount, articleParagraphs(page.html).reduce((sum, p) => sum + p.text.length, 0))
  }
})

await test('createPdfjsParser parses a page range and warns when it runs past the end', async () => {
  const parsed = await createPdfjsParser().parse(PAPER, { pageRange: { start: 2, end: 9 } })
  assert.deepEqual(parsed.pageRange, { start: 2, end: 3 })
  assert.deepEqual(parsed.pages.map((p) => p.pageNumber), [2, 3])
  assert.equal(parsed.warnings[0].code, 'truncated_range')
  assert.ok(!parsed.html.includes('Consensus Basics'))
  await assert.rejects(createPdfjsParser().parse(PAPER, { pageRange: { start: 4, end: 5 } }), RangeError)
})

await test('evaluatePdfGate routes by text density, empty pages, garble, columns, and math', () => {
  assert.deepEqual(evaluatePdfGate([]), { route: 'ocr_sidecar', reasons: ['no_pages_or_text'], signals: [] })
  assert.deepEqual(evaluatePdfGate([signal({ charCount: 0 })]).reasons, ['no_pages_or_text'])
  assert.deepEqual(evaluatePdfGate([signal(), signal({ pageNumber: 2 })]).reasons, [])

  const scanned = [signal({ charCount: 40 }), signal({ pageNumber: 2, charCount: 0 }), signal({ pageNumber: 3, charCount: 0 })]
  assert.deepEqual(evaluatePdfGate(scanned).reasons, ['low_text_density', 'empty_pages'])
  assert.deepEqual(evaluatePdfGate([signal({ garbleRatio: 0.1 })]).reasons, ['garbled_text'])
  assert.deepEqual(evaluatePdfGate([signal({ multiColumnLineRatio: 0.9 })]).reasons, ['multi_column'])
  const mathOnHalf = [signal({ hasMathGlyphs: true }), signal({ pageNumber: 2 })]
  assert.deepEqual(evaluatePdfGate([signal({ hasMathGlyphs: true })]).reasons, ['math_heavy'])
  assert.equal(evaluatePdfGate(mathOnHalf).route, 'text_layer')
  assert.deepEqual(evaluatePdfGate(mathOnHalf, { ...DEFAULT_GATE_THRESHOLDS, maxMathGlyphPageRatio: 0.2 }).reasons, ['math_heavy'])
})

await test('createRoutedPdfParser sends each PDF to the parser the gate picks', async () => {
  const text = fakeParser('pdfjs', () => parsedStub('pdfjs'))
  const ocr = fakeParser('http_sidecar', () => parsedStub('http_sidecar'))
  assert.equal((await createRoutedPdfParser({ textParser: text, ocrParser: ocr, probe: goodProbe }).parse(PAPER)).parser, 'pdfjs')
  assert.equal((await createRoutedPdfParser({ textParser: text, ocrParser: ocr, probe: garbledProbe }).parse(PAPER)).parser, 'http_sidecar')
  assert.deepEqual([text.calls, ocr.calls], [1, 1])

  await assert.rejects(createRoutedPdfParser({ textParser: text, probe: garbledProbe }).parse(PAPER), PdfSidecarError)

  const unset = await createRoutedPdfParser({ textParser: text, probe: garbledProbe, allowFallbackToText: true }).parse(PAPER)
  assert.equal(unset.parser, 'pdfjs')
  assert.equal(unset.warnings[0].code, 'sidecar_fallback')
  assert.match(unset.warnings[0].message, /garbled_text/)

  const down = fakeParser('http_sidecar', () => { throw new PdfSidecarError('PDF sidecar returned 503', 503) })
  await assert.rejects(createRoutedPdfParser({ textParser: text, ocrParser: down, probe: garbledProbe }).parse(PAPER), /503/)
  const fellBack = await createRoutedPdfParser({ textParser: text, ocrParser: down, probe: garbledProbe, allowFallbackToText: true }).parse(PAPER)
  assert.equal(fellBack.parser, 'pdfjs')
  assert.match(fellBack.warnings[0].message, /503/)
})

await test('createHttpSidecarParser posts multipart and sanitizes the Markdown it gets back', async () => {
  const requests: Array<{ url: string; method: string; form: FormData }> = []
  const fetchImpl: typeof fetch = async (input, init) => {
    const request = new Request(input, init)
    requests.push({ url: request.url, method: request.method, form: await request.formData() })
    return Response.json({
      title: null,
      markdown: '# Results\n\nEnergy is $E = mc^2$ in this frame of reference.<script>alert(1)</script>\n\n$$\n\\int_0^1 x\\,dx\n$$\n\n<table><tr><td onclick="x()">cell</td></tr></table>',
      total_pages: 4,
      warnings: ['layout model fell back to CPU'],
    })
  }
  const parser = createHttpSidecarParser({ baseUrl: 'http://127.0.0.1:8765/', fetchImpl })
  const parsed = await parser.parse(PAPER, { filename: 'paper.pdf', pageRange: { start: 2, end: 3 } })

  assert.equal(requests.length, 1)
  const [{ url, method, form }] = requests
  assert.equal(url, 'http://127.0.0.1:8765/parse')
  assert.equal(method, 'POST')
  const file = form.get('file')
  assert.ok(file !== null && typeof file !== 'string', 'file is sent as a file part')
  assert.equal(file.type, 'application/pdf')
  assert.equal(file.name, 'paper.pdf')
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), PAPER)
  assert.equal(form.get('start_page'), '2')
  assert.equal(form.get('end_page'), '3')
  assert.equal(form.get('filename'), 'paper.pdf')

  assert.equal(parsed.parser, 'http_sidecar')
  assert.equal(parsed.title, 'paper')
  assert.equal(parsed.totalPages, 4)
  assert.deepEqual(parsed.pageRange, { start: 2, end: 3 })
  assert.equal(parsed.sourceHash, sha256(PAPER))
  assert.deepEqual(parsed.warnings, [{ code: 'sidecar_warning', message: 'layout model fell back to CPU' }])
  for (const banned of ['<script', 'onclick']) { assert.ok(!parsed.html.includes(banned), banned) }

  const root = parse(parsed.html)
  assert.equal(root.querySelector('section > h2')?.text, 'Results')
  assert.equal(root.querySelector('math:not([display])')?.getAttribute('data-latex'), 'E = mc^2')
  assert.equal(root.querySelector('math[display="block"]')?.getAttribute('data-latex'), String.raw`\int_0^1 x\,dx`)
  assert.equal(root.querySelector('td')?.text, 'cell')
  assert.equal(
    articleParagraphs(parsed.html)[0].text,
    String.raw`Energy is \(E = mc^2\) in this frame of reference.<script>alert(1)</script>`,
    'Markdown text that looks like HTML stays text',
  )
})

await test('createHttpSidecarParser uses per-page HTML and rejects bad answers', async () => {
  const paged = await sidecarAnswering({
    total_pages: 2,
    pages: [
      { page_number: 1, html: '<p>The first page has a paragraph long enough to keep.</p>' },
      { page_number: 2, markdown: 'The second page has a paragraph long enough to keep.' },
    ],
  }).parse(PAPER)
  assert.deepEqual(paged.pages.map((p) => parse(p.html).querySelector('p')?.id), ['lgp-1', 'lgp-2'])
  assert.deepEqual(articleParagraphs(paged.html).map((p) => p.id), ['lgp-1', 'lgp-2'])

  await assert.rejects(sidecarAnswering({ html: '<p>x</p>' }).parse(PAPER), (error: unknown) => error instanceof PdfSidecarError && /unexpected response/.test(error.message))
  await assert.rejects(sidecarAnswering({ total_pages: 1 }).parse(PAPER), /no html, markdown, or pages/)
  await assert.rejects(
    sidecarAnswering({ detail: 'MinerU is not installed' }, 503).parse(PAPER),
    (error: unknown) => error instanceof PdfSidecarError && error.status === 503 && /not installed/.test(error.message),
  )
  const unreachable = createHttpSidecarParser({ baseUrl: 'http://sidecar', fetchImpl: async () => { throw new TypeError('fetch failed') } })
  await assert.rejects(unreachable.parse(PAPER), (error: unknown) => error instanceof PdfSidecarError && error.status === null)
})

await test('markdownToHtml converts the Markdown subset MinerU writes', () => {
  const html = markdownToHtml([
    '# Title',
    '',
    'Some **bold**, *italic*, __strong__, _em_, and `a < b` code; snake_case_name stays.',
    String.raw`This line joins the paragraph. Prices of $5 and $10 are not math, nor is \$x\$.`,
    '',
    '- first item',
    '- second item',
    '  continues here',
    '1. one',
    '2) two',
    '',
    '![figure](images/fig1.jpg)',
    '```',
    '<b>not html</b>',
    '```',
    '$$x^2 + y^2$$',
    '###### Deep heading ##',
  ].join('\n'))
  assert.equal(html, [
    '<h1>Title</h1>',
    '<p>Some <strong>bold</strong>, <em>italic</em>, <strong>strong</strong>, <em>em</em>, and <code>a &lt; b</code> code; snake_case_name stays. This line joins the paragraph. Prices of $5 and $10 are not math, nor is $x$.</p>',
    '<ul><li>first item</li><li>second item continues here</li></ul>',
    '<ol><li>one</li><li>two</li></ol>',
    '<pre><code>&lt;b&gt;not html&lt;/b&gt;</code></pre>',
    '<p><math display="block" data-latex="x^2 + y^2">x^2 + y^2</math></p>',
    '<h6>Deep heading</h6>',
  ].join('\n'))
  assert.equal(markdownToHtml('If $a<b$ then "c".'), '<p>If <math data-latex="a&lt;b">a&lt;b</math> then "c".</p>')
  assert.equal(markdownToHtml('A $"quoted"$ formula.'), '<p>A <math data-latex="&quot;quoted&quot;">"quoted"</math> formula.</p>')
})

await test('createPdfStore files PDFs by content hash, idempotently and atomically', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'lg-pdf-store-'))
  try {
    const store = createPdfStore(path.join(dir, 'pdfs'))
    const first = await store.put(PAPER)
    assert.equal(first.hash, sha256(PAPER))
    assert.equal(first.path, path.join(dir, 'pdfs', `${first.hash}.pdf`))
    assert.equal(first.created, true)
    assert.deepEqual(await store.put(PAPER.slice()), { ...first, created: false })
    assert.deepEqual(await readdir(path.join(dir, 'pdfs')), [`${first.hash}.pdf`], 'no temporary files are left behind')

    assert.equal(await store.has(first.hash), true)
    assert.deepEqual(await store.get(first.hash), PAPER)
    assert.equal(await store.delete(first.hash), true)
    assert.equal(await store.delete(first.hash), false)
    assert.equal(await store.has(first.hash), false)
    assert.equal(await store.get(first.hash), null)

    for (const hash of ['../../etc/passwd', `${first.hash}/x`, first.hash.toUpperCase(), '']) {
      await assert.rejects(store.get(hash), TypeError)
      await assert.rejects(store.has(hash), TypeError)
      await assert.rejects(store.delete(hash), TypeError)
    }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

await test('planPageRanges packs contiguous pages under the character budget', () => {
  assert.equal(DEFAULT_MAX_CHUNK_CHARS, 60_000)
  assert.deepEqual(planPageRanges([]), [])
  assert.deepEqual(planPageRanges(numberedPages([20_000, 20_000, 20_000, 1])), [{ start: 1, end: 3 }, { start: 4, end: 4 }])
  assert.deepEqual(planPageRanges(numberedPages([10, 70_000, 10, 10])), [{ start: 1, end: 1 }, { start: 2, end: 2 }, { start: 3, end: 4 }])
  assert.deepEqual(planPageRanges(numberedPages([5, 5, 5]), 10), [{ start: 1, end: 2 }, { start: 3, end: 3 }])
  assert.deepEqual(
    planPageRanges([{ pageNumber: 5, charCount: 1 }, { pageNumber: 1, charCount: 1 }, { pageNumber: 2, charCount: 1 }]),
    [{ start: 1, end: 2 }, { start: 5, end: 5 }],
    'pages are sorted and a gap ends a range',
  )
  assert.throws(() => planPageRanges(numberedPages([1]), 0), RangeError)
})

await test('resolvePageRange clamps to the document', () => {
  assert.deepEqual(resolvePageRange(undefined, 3), { pageRange: { start: 1, end: 3 }, warning: null })
  assert.deepEqual(resolvePageRange({ start: 2, end: 3 }, 3), { pageRange: { start: 2, end: 3 }, warning: null })
  assert.equal(resolvePageRange({ start: 2, end: 7 }, 3).warning?.code, 'truncated_range')
  for (const bad of [{ start: 0, end: 1 }, { start: 3, end: 2 }, { start: 4, end: 4 }, { start: 1.5, end: 2 }]) {
    assert.throws(() => resolvePageRange(bad, 3), RangeError)
  }
})

await test('probePdf and createPdfjsParser accept a Node Buffer', async () => {
  const probe = await probePdf(Buffer.from(PAPER))
  assert.equal(probe.totalPages, 3)
  const parsed = await createPdfjsParser().parse(Buffer.from(PAPER))
  assert.equal(parsed.sourceHash, sha256(PAPER))
  assert.equal(articleParagraphs(parsed.html).length, 5)
})

await test('markdownToHtml ends a $$ formula at its closing $$ and keeps the text after it', () => {
  assert.equal(markdownToHtml('$$E = mc^2$$.\n\nNext.'), `<p>${displayMath('E = mc^2')}.</p>\n<p>Next.</p>`)
  assert.equal(markdownToHtml('$$\nE = mc^2\n$$.\n\nNext.'), `<p>${displayMath('E = mc^2')}.</p>\n<p>Next.</p>`)
  assert.equal(markdownToHtml('$$a = b$$ (1)\n\nSecond.\n\n$$c = d$$'), `<p>${displayMath('a = b')} (1)</p>\n<p>Second.</p>\n<p>${displayMath('c = d')}</p>`)
  assert.equal(markdownToHtml('$$a$$ and $$b$$'), `<p>${displayMath('a')} and ${displayMath('b')}</p>`)
  assert.equal(markdownToHtml('$$E = mc^2\n\nSecond.\n\n# Results'), '<p>$$E = mc^2</p>\n<p>Second.</p>\n<h1>Results</h1>', 'an unclosed $$ is text')
})

await test('markdownToHtml passes through only block HTML tags, and only until the block closes', () => {
  assert.equal(
    markdownToHtml(String.raw`<MASK> replaces 15% of tokens, and its loss is $L = -\log p(x)$ with **cross-entropy**.`),
    String.raw`<p>&lt;MASK&gt; replaces 15% of tokens, and its loss is <math data-latex="L = -\log p(x)">L = -\log p(x)</math> with <strong>cross-entropy</strong>.</p>`,
  )
  assert.equal(
    markdownToHtml('<table><tr><td>A</td></tr></table>\n# Next Heading\n$E = mc^2$'),
    '<table><tr><td>A</td></tr></table>\n<h1>Next Heading</h1>\n<p><math data-latex="E = mc^2">E = mc^2</math></p>',
  )
})

await test('createHttpSidecarParser rejects duplicate or out-of-range pages and sorts the rest', async () => {
  const reject = (pages: Array<ReturnType<typeof sidecarPage>>) =>
    assert.rejects(sidecarAnswering({ total_pages: 4, pages }).parse(PAPER, { pageRange: { start: 2, end: 3 } }), PdfSidecarError)
  await reject([sidecarPage(2), sidecarPage(2)])
  await reject([sidecarPage(1), sidecarPage(2)])
  await reject([sidecarPage(3), sidecarPage(4)])

  const sorted = await sidecarAnswering({ total_pages: 4, pages: [sidecarPage(3), sidecarPage(2)] }).parse(PAPER, { pageRange: { start: 2, end: 3 } })
  assert.deepEqual(sorted.pages.map((p) => p.pageNumber), [2, 3])
  assert.deepEqual(articleParagraphs(sorted.html).map((p) => p.text.slice(0, 6)), ['Page 2', 'Page 3'])
})

await test('assembled pages keep lgp ids and text in step with the document', async () => {
  const bare = await sidecarAnswering({
    total_pages: 2,
    pages: [
      { page_number: 1, html: 'Bare text on page one that runs long enough.' },
      { page_number: 2, html: 'Bare text on page two that runs long enough.' },
    ],
  }).parse(PAPER)
  const document = articleParagraphs(bare.html)
  assert.deepEqual(document.map((p) => p.id), ['lgp-1', 'lgp-2'])
  assert.deepEqual(bare.pages.map((p) => idAndText(p.html)), idAndText(bare.html).map((entry) => [entry]))

  const consistent = await sidecarAnswering({
    total_pages: 1,
    html: '<p>The only paragraph of the whole document.</p>',
    pages: [{ page_number: 1, html: '<p>The only paragraph of the whole document.</p>' }],
  }).parse(PAPER)
  assert.equal(consistent.pages[0].charCount, articleParagraphs(consistent.html)[0].text.length)

  for (const html of ['<p>A whole-document paragraph that differs from the page.</p>', '<p>The page paragraph that the document repeats.</p><p>And one more.</p>']) {
    await assert.rejects(
      sidecarAnswering({ total_pages: 1, html, pages: [{ page_number: 1, html: '<p>The page paragraph that the document repeats.</p>' }] }).parse(PAPER),
      PdfSidecarError,
    )
  }
})

await test('a page that continues a skipped section counts no characters', async () => {
  const parsed = await sidecarAnswering({
    total_pages: 3,
    pages: [
      { page_number: 1, markdown: '# Results\n\nThe measured latency stayed under ten milliseconds.' },
      { page_number: 2, markdown: '# References\n\n[1] D. Ongaro and J. Ousterhout. In Search of an Understandable Consensus Algorithm.' },
      { page_number: 3, markdown: '[2] L. Lamport. The Part-Time Parliament. ACM Transactions on Computer Systems.' },
    ],
  }).parse(PAPER)
  assert.deepEqual(parsed.pages.map((p) => p.charCount), [articleParagraphs(parsed.html)[0].text.length, 0, 0])
})

await test('createHttpSidecarParser rejects a bad page range before uploading', async () => {
  let fetchCalls = 0
  const parser = createHttpSidecarParser({ baseUrl: 'http://sidecar', fetchImpl: async () => { fetchCalls++; return Response.json({}) } })
  for (const pageRange of [{ start: 5, end: 2 }, { start: 0, end: 1 }, { start: 1.5, end: 2 }]) {
    await assert.rejects(parser.parse(PAPER, { pageRange }), RangeError)
  }
  assert.equal(fetchCalls, 0)
})

await test('a PDF with no pages is a RangeError', async () => {
  assert.throws(() => resolvePageRange(undefined, 0), RangeError)
  await assert.rejects(createPdfjsParser().parse(buildPdf([])), RangeError)
})

await test('createPdfStore reports one creator among concurrent puts and stores the bytes as passed', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'lg-pdf-store-'))
  try {
    const store = createPdfStore(dir)
    const results = await Promise.all(Array.from({ length: 5 }, () => store.put(PAPER)))
    assert.equal(results.filter((r) => r.created).length, 1)
    assert.deepEqual(await readdir(dir), [`${sha256(PAPER)}.pdf`])

    const other = buildPdf([PAPER_LINES_PAGE_ONE])
    const bytes = other.slice()
    const pending = store.put(bytes)
    bytes.fill(0)
    const stored = await pending
    assert.equal(stored.hash, sha256(other))
    assert.deepEqual(await store.get(stored.hash), other)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
})

function sendSidecarOk(res: http.ServerResponse) {
  if (res.writableEnded || res.destroyed) { return }
  res.writeHead(200, { 'content-type': 'application/json' })
  res.end(JSON.stringify({ title: 'Sidecar OK', total_pages: 1, markdown: '## Intro\n\nGauss law relates electric flux to enclosed charge.' }))
}

await test('createHttpSidecarParser default node:http transport posts multipart and honors timeoutMs', async () => {
  let receivedContentType = ''
  let receivedBody = ''
  let delayMs = 0
  const server = http.createServer((req, res) => {
    receivedContentType = String(req.headers['content-type'] ?? '')
    const chunks: Array<Buffer> = []
    req.on('data', (c: Buffer) => chunks.push(c))
    req.on('end', () => {
      receivedBody = Buffer.concat(chunks).toString('utf8')
      if (delayMs > 0) { setTimeout(() => { sendSidecarOk(res) }, delayMs).unref() }
      else { sendSidecarOk(res) }
    })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  const baseUrl = `http://127.0.0.1:${address.port}`
  try {
    const okParser = createHttpSidecarParser({ baseUrl, timeoutMs: 5000 })
    const parsed = await okParser.parse(PAPER, { filename: 'paper.pdf' })
    assert.match(receivedContentType, /^multipart\/form-data; boundary=/)
    assert.match(receivedBody, /name="filename"/)
    assert.match(receivedBody, /paper\.pdf/)
    assert.equal(parsed.title, 'Sidecar OK')
    assert.equal(articleParagraphs(parsed.html).length, 1)

    delayMs = 400
    const fastTimeout = createHttpSidecarParser({ baseUrl, timeoutMs: 40 })
    await assert.rejects(fastTimeout.parse(PAPER), PdfSidecarError)
  } finally {
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  }
})

const twoDecimals = (n: number) => Math.round(n * 100) / 100 === n

/**
 * Contract §3 invariants. I9 is checked for the parsed range: `pages` lists the parsed pages,
 * and `document.pageCount` is the whole PDF.
 */
function assertInvariants(ir: StructuredParsedPdf, range = { start: 1, end: ir.document.pageCount }): void {
  const pageOf = new Map(ir.pages.map((p) => [p.page, p]))
  const inPage = (page: number, [x0, y0, x1, y1]: ReadonlyArray<number>) => {
    const p = pageOf.get(page)
    return p !== undefined && x0 >= 0 && y0 >= 0 && x1 <= p.width && y1 <= p.height && x0 <= x1 && y0 <= y1
  }
  const ids = [...ir.blocks.map((b) => b.id), ...ir.sections.map((s) => s.id), ...ir.callouts.map((c) => c.id)]
  assert.equal(new Set(ids).size, ids.length, 'I3: unique IDs')
  for (const id of ids) { assert.match(id, PDF_ID_PATTERN, 'I3') }

  ir.blocks.forEach((block, i) => {
    const where = `${block.id} (${block.kind}) ${JSON.stringify(block.text.slice(0, 40))}`
    assert.equal(normalize(block.text), block.text, `I1 ${where}`)
    assert.equal(block.ord, i, `I2 ${where}`)
    assert.ok(block.pageStart <= block.pageEnd, `I2 ${where}`)
    if (i > 0) { assert.ok(ir.blocks[i - 1].pageStart <= block.pageStart, `I2 ${where}`) }
    if (block.lines.length) {
      assert.equal(block.lines[0].start, 0, `I4 ${where}`)
      const last = block.lines.at(-1)
      assert.deepEqual([last?.end, last?.join], [block.text.length, 'end'], `I4 ${where}`)
      block.lines.slice(0, -1).forEach((line, j) => {
        const next = block.lines[j + 1]
        if (line.join === 'space') {
          assert.equal(next.start, line.end + 1, `I4 ${where}`)
          assert.equal(block.text[line.end], ' ', `I4 ${where}`)
        } else {
          assert.equal(next.start, line.end, `I4 ${where}`)
        }
      })
    }
    assert.ok(block.regions.length > 0, `I5 ${where}`)
    for (const r of [...block.regions, ...block.lines]) { assert.ok(inPage(r.page, r.bbox), `I5 ${where} ${JSON.stringify(r)}`) }
    block.inline.forEach((span, j) => {
      assert.ok(span.end <= block.text.length, `I6 ${where}`)
      if (j > 0) { assert.ok(block.inline[j - 1].start <= span.start, `I6 sorted ${where}`) }
      const overlapping = block.inline.slice(0, j).some((o) => o.kind === span.kind && o.end > span.start)
      assert.ok(!overlapping, `I6 overlap ${where}`)
      if (span.kind === 'math' && span.fidelity === 'latex') {
        assert.ok(span.latex !== null, `I6 ${where}`)
        const delimited = span.display ? String.raw`\[${span.latex}\]` : String.raw`\(${span.latex}\)`
        assert.equal(block.text.slice(span.start, span.end), delimited, `I6 ${where}`)
      }
    })
  })

  const [root] = ir.sections
  assert.deepEqual([root.id, root.blockStart, root.blockEnd], ['ps-root', 0, ir.blocks.length], 'I7 root')
  const byId = new Map(ir.sections.map((s) => [s.id, s]))
  ir.sections.forEach((section, i) => {
    if (section.parentId === null) { return }
    const parent = byId.get(section.parentId)
    assert.ok(parent && ir.sections.indexOf(parent) < i, `I7 preorder ${section.id}`)
    assert.ok(parent.blockStart <= section.blockStart && section.blockEnd <= parent.blockEnd, `I7 nested ${section.id}`)
    const prevSibling = ir.sections.slice(0, i).findLast((s) => s.parentId === section.parentId)
    if (prevSibling) { assert.ok(prevSibling.blockEnd <= section.blockStart, `I7 siblings ${section.id}`) }
  })
  ir.blocks.forEach((block, i) => {
    const deepest = ir.sections.findLast((s) => s.blockStart <= i && i < s.blockEnd)
    assert.equal(block.sectionId, deepest?.id, `I7 deepest ${block.id}`)
  })

  const lineTexts = new Set(ir.blocks.flatMap((b) => b.lines.map((l) => b.text.slice(l.start, l.end))))
  for (const page of ir.pages) {
    for (const f of page.furniture) {
      assert.ok(!lineTexts.has(f.text), `I8 furniture ${JSON.stringify(f.text)} is in a block`)
      assert.ok(inPage(page.page, f.bbox), 'I5 furniture')
    }
  }

  assert.deepEqual(ir.pages.map((p) => p.page), Array.from({ length: range.end - range.start + 1 }, (_, i) => range.start + i), 'I9')
  const codes = ir.warnings.map((w) => w.code)
  assert.deepEqual(codes, [...new Set(codes)].toSorted(), 'I10')

  const json = JSON.stringify(ir)
  const roundTripped = StructuredParsedPdf.safeParse(JSON.parse(json))
  assert.ok(roundTripped.success, `I11 ${roundTripped.error?.message}`)
  assert.equal(canonicalParseHash(roundTripped.data), canonicalParseHash(ir), 'I11 survives JSON')
  for (const page of ir.pages) { assert.ok(twoDecimals(page.width) && twoDecimals(page.height), 'I11') }
  for (const b of ir.blocks) {
    for (const r of [...b.regions, ...b.lines]) { assert.ok(r.bbox.every(twoDecimals), `I11 ${b.id}`) }
  }
}

/** The html/paragraph contract: the reader HTML holds exactly the judge paragraphs. */
function assertHtmlContract(ir: StructuredParsedPdf): void {
  assert.deepEqual(articleParagraphs(pdfArticleHtml(ir)), pdfParagraphs(ir.blocks, ir.sections, ir.callouts))
}

await test('the pdfjs structured parse meets the contract invariants', async () => {
  const parsed = await createPdfjsParser().parse(PAPER, { filename: 'raft.pdf' })
  const ir = parsed.structured?.ir
  assert.ok(ir)
  assertInvariants(ir)
  assertHtmlContract(ir)
  assert.equal(parsed.structured?.parseHash, canonicalParseHash(ir))
  assert.equal(ir.document.sourceHash, sha256(PAPER))
  assert.deepEqual([ir.document.title, ir.document.titleSource, ir.document.outlineSource], ['Raft in Brief', 'info', 'detected_headings'])
  assert.deepEqual(ir.sections.map((s) => [s.title, s.level, s.pageStart, s.pageEnd]), [
    ['Raft in Brief', 0, 1, 3],
    ['Consensus Basics', 1, 1, 2],
    ['Log Replication', 1, 2, 3],
  ])
  assert.equal(ir.blocks[1].text, 'Raft is a consensus algorithm that is designed to be easy to understand, and it elects one leader per term.')
  assert.deepEqual(ir.blocks[1].lines.map((l) => l.join), ['dehyphenated', 'end'])
  assert.deepEqual(articleParagraphs(parsed.html), pdfParagraphs(ir.blocks, ir.sections, ir.callouts))

  const again = await createPdfjsParser().parse(PAPER.slice(), { filename: 'raft.pdf' })
  assert.equal(again.structured?.parseHash, parsed.structured?.parseHash, 'I10: the same bytes and options give the same parse')

  const ranged = await createPdfjsParser().parse(PAPER, { pageRange: { start: 2, end: 3 } })
  assert.ok(ranged.structured)
  assertInvariants(ranged.structured.ir, { start: 2, end: 3 })
  assert.equal(ranged.structured.ir.document.pageCount, 3)
})

const runningLines = (n: number): Array<TextLine> => [
  [72, 760, 9, 'Distributed Systems Notes'],
  [300, 40, 9, String(n)],
]

await test('pdfjs drops running headers and page numbers, and joins a paragraph split across pages', async () => {
  // N6 needs the line on 3 of the 8 nearest same-parity pages, so eight pages is the smallest test.
  const body: Array<Array<TextLine>> = [
    [[72, 700, 18, 'Leases'], [72, 670, 11, 'A lease gives its holder the right to act for a bounded time, so a']],
    [[72, 700, 11, 'crashed holder cannot block the others for longer than the lease lasts.']],
    ...Array.from({ length: 6 }, (_, i): Array<TextLine> => [[72, 700, 11, `Renewal ${i + 1} keeps a live holder in charge without another election.`]]),
  ]
  const bytes = buildPdf(body.map((lines, i) => [...runningLines(i + 1), ...lines]))
  const parsed = await createPdfjsParser().parse(bytes)
  const ir = parsed.structured?.ir
  assert.ok(ir)
  assertInvariants(ir)
  assertHtmlContract(ir)
  const pageNumbers = body.map((_, i) => String(i + 1))
  assert.deepEqual(ir.pages.map((p) => p.furniture.map((f) => [f.role, f.text])), pageNumbers.map((n) => [['header', 'Distributed Systems Notes'], ['page_number', n]]))
  assert.deepEqual(ir.pages.map((p) => [p.label, p.labelSource]), pageNumbers.map((n) => [n, 'printed_number']))
  const split = ir.blocks.find((b) => b.text.startsWith('A lease gives'))
  assert.equal(split?.text, 'A lease gives its holder the right to act for a bounded time, so a crashed holder cannot block the others for longer than the lease lasts.')
  assert.deepEqual([split?.pageStart, split?.pageEnd], [1, 2])
  assert.ok(!parsed.html.includes('Distributed Systems Notes'))
})

const bbox = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x1, y1]
const span = (content: string, styles?: Array<string>) => ({ type: 'text', content, ...(styles && { styles }) })
const textBlock = (index: number, box: Array<number>, content: Array<unknown>, extra: { continues_prev?: boolean } = {}) => ({ type: 'text', index, bbox: box, content, ...extra })

/** The last text block on page 1, which the first block on page 2 continues. */
function hookeBlock(math = 'F = -kx', before = "A mass on a spring obeys Hooke's law, ", after = ', so it swings back and forth at a fixed fre-') {
  return textBlock(6, bbox(0.1, 0.8, 0.9, 0.9), [span(before), { type: 'equation_inline', content: math }, span(after)])
}

/** A three-page `docvortex.middle` 2.0 document shaped like MinerU 4.4.6 `--format middle_json` output. */
function docvortexFixture() {
  const furniture = (n: number) => [
    { type: 'header', index: 0, bbox: bbox(0.1, 0.03, 0.6, 0.05), content: [span('Journal of Examples')] },
    { type: 'page_number', index: 99, bbox: bbox(0.48, 0.95, 0.52, 0.97), content: [span(String(n))] },
  ]
  return {
    schema: 'docvortex.middle',
    schema_version: '2.0',
    is_full_document: true,
    metadata: {
      file_suffix: 'pdf',
      producer: { name: 'mineru', version: '4.4.6' },
      document: { title: null, authors: ['A. Author'], subject: null, keywords: [], languages: ['en'], publisher: null, created_at: null, modified_at: null, creator_application: 'LaTeX', producer_application: 'pdfTeX', page_count: 3, page_count_kind: 'pages' },
    },
    extensions: {
      mineru: {},
      docvortex_layout: { version: '1', pages: [0, 1, 2].map((page_idx) => ({ page_idx, width_pt: 612, height_pt: 792 })) },
    },
    pages: [
      {
        page_idx: 0,
        blocks: [
          furniture(1)[0],
          { type: 'doc_title', index: 1, level: 1, bbox: bbox(0.1, 0.08, 0.9, 0.12), content: [span('Waves and Oscillations')] },
          { type: 'paragraph_title', index: 2, level: 2, bbox: bbox(0.1, 0.14, 0.9, 0.17), content: [span('1 Simple Harmonic Motion')] },
          textBlock(3, bbox(0.1, 0.18, 0.9, 0.21), [span('The displacement of the mass satisfies')]),
          { type: 'equation', index: 4, bbox: bbox(0.3, 0.22, 0.7, 0.26), content: String.raw`x(t) = A \cos(\omega t) \tag{1.1}` },
          textBlock(5, bbox(0.1, 0.27, 0.9, 0.3), [span('where '), { type: 'equation_inline', content: 'A' }, span(' is the '), span('amplitude', ['italic']), span(' of the motion.')]),
          hookeBlock(),
          furniture(1)[1],
        ],
      },
      {
        page_idx: 1,
        blocks: [
          furniture(2)[0],
          textBlock(1, bbox(0.1, 0.08, 0.9, 0.12), [span('quency set by the stiffness and the mass; the frequency does not depend on the amplitude.')], { continues_prev: true }),
          { type: 'paragraph_title', index: 2, level: 2, bbox: bbox(0.1, 0.14, 0.9, 0.17), content: [span('2 Damping')] },
          {
            type: 'list',
            index: 3,
            sub_type: 'ordered',
            bbox: bbox(0.1, 0.18, 0.9, 0.26),
            content: [
              textBlock(0, bbox(0.1, 0.18, 0.9, 0.22), [span('1. Light damping lets the oscillation run for many cycles.')]),
              textBlock(1, bbox(0.1, 0.22, 0.9, 0.26), [span('2. Heavy damping returns the mass to rest without swinging.')]),
            ],
          },
          textBlock(4, bbox(0.1, 0.28, 0.9, 0.31), [span('The energy stored in the spring at full stretch is constant.')]),
          { type: 'equation', index: 5, bbox: bbox(0.3, 0.32, 0.7, 0.36), content: String.raw`E = \frac{1}{2} k A^2 \tag{2.1}` },
          {
            type: 'image',
            index: 6,
            bbox: bbox(0.2, 0.4, 0.8, 0.7),
            content: [
              { type: 'image_body', bbox: bbox(0.2, 0.4, 0.8, 0.65), content: 'images/fig1.jpg' },
              { type: 'image_caption', bbox: bbox(0.2, 0.66, 0.8, 0.7), content: [span('Figure 1. A damped oscillation decays over time.')] },
            ],
          },
          furniture(2)[1],
        ],
      },
      {
        page_idx: 2,
        blocks: [
          furniture(3)[0],
          { type: 'paragraph_title', index: 1, level: 2, bbox: bbox(0.1, 0.08, 0.9, 0.11), content: [span('References')] },
          { type: 'ref_text', index: 2, bbox: bbox(0.1, 0.12, 0.9, 0.15), content: [span('[1] A. Author, Waves and their uses, Example Press, 1999.')] },
          furniture(3)[1],
        ],
      },
    ],
  }
}

const MIDDLE_CONTEXT = { sourceHash: 'a'.repeat(64), byteLength: 1000, totalPages: 3, pageRange: { start: 1, end: 3 }, filename: 'waves.pdf' }

await test('middleJsonToPdf reads a docvortex.middle 2.0 document and meets the contract invariants', () => {
  const ir = middleJsonToPdf(docvortexFixture(), MIDDLE_CONTEXT)
  assertInvariants(ir)
  assertHtmlContract(ir)
  assert.deepEqual([ir.parser.name, ir.parser.engines, ir.document.title, ir.document.titleSource], ['mineru', [{ name: 'mineru', version: '4.4.6' }], 'Waves and Oscillations', 'first_heading'])
  assert.deepEqual(ir.sections.map((s) => [s.title, s.number, s.level, s.role, s.parentId === null ? null : ir.sections.find((p) => p.id === s.parentId)?.title]), [
    ['Waves and Oscillations', null, 0, 'body', null],
    ['Waves and Oscillations', null, 1, 'body', 'Waves and Oscillations'],
    ['Simple Harmonic Motion', '1', 2, 'body', 'Waves and Oscillations'],
    ['Damping', '2', 2, 'body', 'Waves and Oscillations'],
    ['References', null, 2, 'references', 'Waves and Oscillations'],
  ])

  // continues_prev joins the paragraph across the page break, and the hyphen goes because "frequency" is in the document.
  const hooke = ir.blocks.find((b) => b.text.startsWith('A mass on a spring'))
  assert.equal(hooke?.text, String.raw`A mass on a spring obeys Hooke's law, \(F = -kx\), so it swings back and forth at a fixed frequency set by the stiffness and the mass; the frequency does not depend on the amplitude.`)
  assert.deepEqual([hooke?.pageStart, hooke?.pageEnd, hooke?.flags], [1, 2, []])
  assert.deepEqual(hooke?.lines.map((l) => [l.page, l.join]), [[1, 'dehyphenated'], [2, 'end']])
  assert.deepEqual(hooke?.inline.map((s) => s.kind), ['math'])

  // N8: the display equation inside a sentence stays in its paragraph, with its \tag as the label.
  const sentence = ir.blocks.find((b) => b.text.startsWith('The displacement'))
  assert.equal(sentence?.text, String.raw`The displacement of the mass satisfies \[x(t) = A \cos(\omega t)\] where \(A\) is the amplitude of the motion.`)
  assert.deepEqual(sentence?.inline.flatMap((s) => (s.kind === 'math' ? [[s.display, s.label]] : [[s.kind]])), [[true, '(1.1)'], [false, null], ['style']])
  assert.ok(articleParagraphs(pdfArticleHtml(ir)).some((p) => p.text === sentence?.text))

  const standalone = ir.blocks.find((b) => b.kind === 'equation')
  assert.deepEqual(standalone?.kind === 'equation' && [standalone.text, standalone.label, standalone.fidelity, standalone.pageStart], [String.raw`\[E = \frac{1}{2} k A^2\]`, '(2.1)', 'latex', 2])

  const items = ir.blocks.filter((b) => b.kind === 'list_item')
  assert.deepEqual(items.map((b) => b.kind === 'list_item' && [b.marker, b.ordered, b.text]), [
    ['1.', true, 'Light damping lets the oscillation run for many cycles.'],
    ['2.', true, 'Heavy damping returns the mass to rest without swinging.'],
  ])
  const figure = ir.blocks.find((b) => b.kind === 'figure')
  const caption = ir.blocks.find((b) => b.kind === 'caption')
  assert.deepEqual(caption?.kind === 'caption' && [caption.label, caption.targetBlockId], ['1', figure?.id])

  assert.deepEqual(ir.pages.map((p) => [p.label, p.textSource, p.furniture.map((f) => f.role)]), [1, 2, 3].map((n) => [String(n), 'ocr', ['header', 'page_number']]))
  assert.ok(ir.blocks.every((b) => !b.text.includes('Journal of Examples')))
  assert.ok(!pdfParagraphs(ir.blocks, ir.sections, ir.callouts).some((p) => p.text.includes('Example Press')), 'references are not judge paragraphs')
  assert.equal(canonicalParseHash(middleJsonToPdf(docvortexFixture(), MIDDLE_CONTEXT)), canonicalParseHash(ir))
})

await test('middleJsonToPdf rejects another schema and pages outside the parsed range', () => {
  assert.throws(() => middleJsonToPdf({ ...docvortexFixture(), schema_version: '1.0' }, MIDDLE_CONTEXT), PdfSidecarError)
  assert.throws(() => middleJsonToPdf({ pdf_info: [] }, MIDDLE_CONTEXT), PdfSidecarError)
  assert.throws(() => middleJsonToPdf(docvortexFixture(), { ...MIDDLE_CONTEXT, pageRange: { start: 1, end: 2 } }), PdfSidecarError)
})

const idOf = (ir: StructuredParsedPdf, prefix: string) => ir.blocks.find((b) => b.text.startsWith(prefix))?.id

await test('block IDs survive LaTeX, punctuation, and hyphenation changes', async () => {
  const base = middleJsonToPdf(docvortexFixture(), MIDDLE_CONTEXT)

  const relatexed = docvortexFixture()
  relatexed.pages[0].blocks[6] = hookeBlock(String.raw`\vec F=-k\,\vec x`, "A mass on a spring obeys Hooke's law ", '; so it swings back and forth, at a fixed fre-')
  const changed = middleJsonToPdf(relatexed, MIDDLE_CONTEXT)
  assert.notEqual(changed.blocks.find((b) => b.text.startsWith('A mass'))?.text, base.blocks.find((b) => b.text.startsWith('A mass'))?.text)
  assert.equal(idOf(changed, 'A mass'), idOf(base, 'A mass'))
  assert.equal(idOf(changed, 'The energy'), idOf(base, 'The energy'), 'other blocks keep their IDs')

  assert.equal(pdfMatchKey(String.raw`Energy \(E = mc^2\) is conserved.`, [{ kind: 'math', start: 7, end: 20, latex: 'E = mc^2', latexOrigin: 'reconstructed', fidelity: 'latex', display: false, label: null, regions: [] }]), 'energyisconserved')

  const hyphenated = await createPdfjsParser().parse(PAPER)
  const oneLine = await createPdfjsParser().parse(buildPdf([
    [
      [72, 720, 20, 'Consensus Basics'],
      [72, 690, 11, 'Raft is a consensus algorithm that is designed to be easy to understand, and it'],
      [72, 676, 11, 'elects one leader per term.'],
    ],
  ]))
  assert.ok(hyphenated.structured && oneLine.structured)
  assert.equal(idOf(oneLine.structured.ir, 'Raft is'), idOf(hyphenated.structured.ir, 'Raft is'))
})

const piece = (text: string) => ({ page: 1, bbox: [0, 0, 10, 10] satisfies [number, number, number, number], text, inline: [] })

await test('N4 keeps a hyphen the document uses and drops one it does not', () => {
  const blocks = [['A self-evident claim needs no proof.'], ['This is self-', 'evident to all.'], ['The fre-', 'quency and the frequency agree.'], ['An unheard-of re-', 'sult.']]
  const vocabulary = buildVocabulary(blocks)
  assert.deepEqual(joinPieces(blocks[1].map(piece), vocabulary).text, 'This is self-evident to all.')
  assert.deepEqual(joinPieces(blocks[2].map(piece), vocabulary).text, 'The frequency and the frequency agree.')
  const guessed = joinPieces(blocks[3].map(piece), vocabulary)
  assert.deepEqual([guessed.text, guessed.flags], ['An unheard-of result.', ['hyphenation_guess']])
})

await test('createHttpSidecarParser asks for middle_json and builds the structured parse from it', async () => {
  const forms: Array<FormData> = []
  const parser = createHttpSidecarParser({
    baseUrl: 'http://sidecar',
    fetchImpl: async (input, init) => {
      forms.push(await new Request(input, init).formData())
      return Response.json({ title: null, middle_json: docvortexFixture(), total_pages: 3, pages: [], warnings: [] })
    },
  })
  const parsed = await parser.parse(PAPER, { filename: 'waves.pdf' })
  assert.equal(forms[0].get('format'), 'middle_json')
  assert.equal(parsed.parser, 'http_sidecar')
  assert.equal(parsed.title, 'Waves and Oscillations')
  const ir = parsed.structured?.ir
  assert.ok(ir)
  assert.equal(ir.document.sourceHash, sha256(PAPER))
  assertInvariants(ir)
  assert.equal(parsed.contentHash, sha256(parsed.html))
  assert.deepEqual(articleParagraphs(parsed.html), pdfParagraphs(ir.blocks, ir.sections, ir.callouts))
  assert.deepEqual(parsed.pages.map((p) => p.pageNumber), [1, 2, 3])
  for (const page of parsed.pages) {
    assert.equal(page.charCount, articleParagraphs(page.html).reduce((sum, p) => sum + p.text.length, 0))
  }
  await assert.rejects(sidecarAnswering({ middle_json: { schema: 'other' }, total_pages: 1 }).parse(PAPER), PdfSidecarError)
})

await test('pdfjs joins a paragraph that runs across three pages into one block', async () => {
  const bytes = buildPdf([
    [[72, 700, 18, 'Leases'], [72, 670, 11, 'A lease gives its holder the right to act for a bounded time, so a']],
    [[72, 700, 11, 'crashed holder cannot block the others for longer than the lease']],
    [[72, 700, 11, 'lasts, and then another server may take over.']],
  ])
  const ir = (await createPdfjsParser().parse(bytes)).structured?.ir
  assert.ok(ir)
  assertInvariants(ir)
  const lease = ir.blocks.filter((b) => b.kind === 'paragraph')
  assert.deepEqual(lease.map((b) => [b.text, b.pageStart, b.pageEnd]), [
    ['A lease gives its holder the right to act for a bounded time, so a crashed holder cannot block the others for longer than the lease lasts, and then another server may take over.', 1, 3],
  ])
})

await test('sectionRole marks exercise sections and not chapters about problems', () => {
  const exercises = [
    'Exercises', 'Problems', 'Review Exercises', 'Practice Problems', 'End-of-Chapter Problems', 'Problems and Exercises',
    'Exercises and Problems', 'Problem Set 3', 'Chapter 4 Problems', 'Section 2.3 Exercises', 'Problems 2.1', 'Exercises: Kinematics', 'Problems - Part A',
    'Homework', 'Review Questions',
  ]
  for (const title of exercises) { assert.equal(sectionRole(title, 'body'), 'exercises', title) }
  for (const title of ['Problems with Classical Mechanics', 'Problems of Measurement', 'Problems in Quantum Gravity', 'Exercise Physiology']) {
    assert.equal(sectionRole(title, 'body'), 'body', title)
  }
})

/** One page of `docvortex.middle` 2.0 holding `blocks`, parsed as a one-page PDF. */
function onePage(blocks: Array<unknown>): StructuredParsedPdf {
  return middleJsonToPdf({ ...docvortexFixture(), pages: [{ page_idx: 0, blocks }] }, { ...MIDDLE_CONTEXT, totalPages: 1, pageRange: { start: 1, end: 1 } })
}

await test('a block with more than 10% unreadable characters is flagged garbled_text and left out of the reader', () => {
  const ir = onePage([
    { type: 'paragraph_title', index: 0, level: 1, bbox: bbox(0.1, 0.05, 0.9, 0.08), content: [span('Garbled Fonts')] },
    textBlock(1, bbox(0.1, 0.1, 0.9, 0.2), [span('Some words survive the font map \uFFFD\uFFFD\uFFFD \uE001\uE002\uE003 \uF8FF\uFFFD.')]),
    textBlock(2, bbox(0.1, 0.2, 0.9, 0.3), [span('This paragraph has one stray replacement character \uFFFD and is still readable.')]),
  ])
  assertInvariants(ir)
  assertHtmlContract(ir)
  assert.deepEqual(ir.blocks.filter((b) => b.kind === 'paragraph').map((b) => b.flags), [['garbled_text'], []])
  assert.deepEqual(ir.warnings.find((w) => w.code === 'garbled_text')?.pages, [[1, 1]])
  assert.deepEqual(pdfParagraphs(ir.blocks, ir.sections, ir.callouts).map((p) => p.text), ['This paragraph has one stray replacement character \uFFFD and is still readable.'])
})

await test('cleanPdfText drops a soft hyphen after a space and keeps one that continues a word (I1)', () => {
  assert.equal(cleanPdfText('Trailing space before soft hyphen \u00AD'), 'Trailing space before soft hyphen')
  assert.equal(cleanPdfText('  the fre\u00AD '), 'the fre\u00AD')
  const joined = joinPieces([piece(cleanPdfText('Trailing space before soft hyphen \u00AD'))], buildVocabulary([]))
  assert.equal(joined.text, normalize(joined.text))
})

await test('middleJsonToPdf clamps boxes to the page, trims a final soft hyphen, and cleans LaTeX like the text (I1, I5, I6)', () => {
  const ir = onePage([
    { type: 'paragraph_title', index: 0, level: 1, bbox: bbox(-0.02, 0.05, 1.03, 0.08), content: [span('Edges and Ligatures')] },
    textBlock(1, bbox(0.1, 0.1, 1.2, 0.2), [span('A paragraph that runs past the right edge of the page and ends before a soft hyphen \u00AD')]),
    textBlock(2, bbox(0.1, 0.2, 0.9, 1.01), [span('The force on the coil is '), { type: 'equation_inline', content: 'F_{\uFB01eld} = q\u200Bv \\times B' }, span(' for a moving charge in a field.')]),
    { type: 'equation', index: 3, bbox: bbox(0.3, 0.3, 0.7, 0.35), content: 'E_{\uFB02ux} = \u2060\\oint B \\cdot dA' },
  ])
  assertInvariants(ir)
  assertHtmlContract(ir)
  assert.ok(ir.blocks.every((b) => b.regions.every((r) => r.bbox[0] >= 0 && r.bbox[2] <= 612 && r.bbox[3] <= 792)))
  assert.equal(ir.blocks[1].text, 'A paragraph that runs past the right edge of the page and ends before a soft hyphen')
  const math = ir.blocks.flatMap((b) => b.inline.flatMap((s) => (s.kind === 'math' ? [s.latex] : [])))
  assert.deepEqual(math, [String.raw`F_{field} = qv \times B`, String.raw`E_{flux} = \oint B \cdot dA`])
})

await test('createHttpSidecarParser waits as long as the sidecar does by default, and PDF_PARSER_TIMEOUT_MS overrides it', async () => {
  const serverPy = readFileSync(new URL('../services/pdf-parser/server.py', import.meta.url), 'utf8')
  const sidecarSeconds = Number(/"PDF_PARSER_TIMEOUT_SECONDS", "(\d+)"/.exec(serverPy)?.[1])
  assert.ok(sidecarSeconds > 0)
  assert.ok(DEFAULT_SIDECAR_TIMEOUT_MS >= sidecarSeconds * 1000)

  const server = http.createServer((req, res) => {
    req.resume()
    req.on('end', () => { setTimeout(() => { sendSidecarOk(res) }, 400).unref() })
  })
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const address = server.address()
  assert.ok(address && typeof address === 'object')
  process.env.PDF_PARSER_TIMEOUT_MS = '40'
  try {
    await assert.rejects(createHttpSidecarParser({ baseUrl: `http://127.0.0.1:${address.port}` }).parse(PAPER), PdfSidecarError)
  } finally {
    delete process.env.PDF_PARSER_TIMEOUT_MS
    await new Promise<void>((resolve) => { server.close(() => { resolve() }) })
  }
})

/** Each block's text, in reading order. */
async function blockTexts(...pages: Array<Array<TextLine>>): Promise<Array<string>> {
  const ir = (await createPdfjsParser().parse(buildPdf(pages))).structured?.ir
  assert.ok(ir)
  assertInvariants(ir)
  assertHtmlContract(ir)
  return ir.blocks.map((b) => b.text)
}

/** Twelve 10pt lines down one column, the last one ending a sentence. */
const columnLines = (x: number, top: number, name: string): Array<TextLine> =>
  Array.from({ length: 12 }, (_, i) => [x, top - i * 14, 10, `${name} line ${i + 1} runs along its own column${i === 11 ? '.' : ''}`])
const textOf = (lines: Array<TextLine>) => lines.map(([, , , text]) => text).join(' ')
const columnText = (name: string) => textOf(columnLines(0, 0, name))

await test('a two-column page is read down the left column and then the right', async () => {
  const page = [...columnLines(72, 720, 'Left'), ...columnLines(330, 720, 'Right')]
  assert.deepEqual(await blockTexts(page), [columnText('Left'), columnText('Right')])

  const bytes = buildPdf([page])
  const { signals } = await probePdf(bytes)
  assert.equal(evaluatePdfGate(signals).route, 'text_layer')
  assert.deepEqual((await createPdfjsParser().parse(bytes)).warnings, [])
})

await test('a full-width line on a two-column page stays whole and keeps its place between the columns', async () => {
  const caption = 'Figure 1. This caption runs across both of the columns from the left margin to the right margin of the page.'
  assert.deepEqual(
    await blockTexts([
      ...columnLines(72, 740, 'Top left'),
      ...columnLines(330, 740, 'Top right'),
      [72, 540, 10, caption],
      ...columnLines(72, 500, 'Low left'),
      ...columnLines(330, 500, 'Low right'),
    ]),
    [columnText('Top left'), columnText('Top right'), caption, columnText('Low left'), columnText('Low right')],
  )
})

await test('a full-width caption under an unfinished column is not joined to it', async () => {
  const unfinished = columnLines(330, 740, 'Right').map(([x, y, size, text]): TextLine => [x, y, size, text.replace('.', '')])
  const caption = 'Figure 1. This caption runs across both of the columns from the left margin to the right margin of the page.'
  const blocks = await blockTexts([...columnLines(72, 740, 'Left'), ...unfinished, [72, 540, 10, caption]])
  assert.equal(blocks.at(-1), caption)
})

await test('a paragraph that runs from the left column into the right is one block with a box in each column', async () => {
  const left = columnLines(72, 720, 'Left').map(([x, y, size, text]): TextLine => [x, y, size, text.replace('.', '')])
  const ir = (await createPdfjsParser().parse(buildPdf([[...left, ...columnLines(330, 720, 'Right')]]))).structured?.ir
  assert.ok(ir)
  assertInvariants(ir)
  assert.deepEqual(ir.blocks.map((b) => b.text), [`${columnText('Left').replace('.', '')} ${columnText('Right')}`])
  const [leftBox, rightBox, ...others] = ir.blocks[0].regions.map((r) => r.bbox)
  assert.deepEqual(others, [])
  assert.ok(leftBox[2] < rightBox[0], `${leftBox.join()} is left of ${rightBox.join()}`)
})

await test('a page without a gutter is read top to bottom', async () => {
  const prose = Array.from({ length: 12 }, (_, i): TextLine => [72, 720 - i * 14, 10, `Line ${i + 1} of this page runs from the left margin, across the middle, to the right margin of the page`])
  const list = Array.from({ length: 12 }, (_, i): TextLine => [72, 500 - i * 14, 10, `Short entry ${i + 1}`])
  assert.deepEqual(await blockTexts([...prose, ...list]), [prose, list].map(textOf))
})

const bodyLine = (x: number, y: number, text: string): TextLine => [x, y, 10, `${text} and it runs on for long enough to be body text`]

await test('only an indent from the line above starts a paragraph', async () => {
  const abstract = [bodyLine(100, 720, 'An abstract is set in on every line'), bodyLine(100, 706, 'so its second line starts at the same place'), bodyLine(100, 692, 'and so does its third')]
  const first = [bodyLine(72, 660, 'The first body paragraph starts at the margin'), bodyLine(72, 646, 'as does its second line')]
  const second = [bodyLine(86, 632, 'The next one is indented'), ...[618, 604, 590, 576].map((y) => bodyLine(72, y, 'and returns to the margin'))]
  assert.deepEqual(await blockTexts([...abstract, ...first, ...second]), [textOf(abstract), textOf(first), textOf(second)])
})

const FIGURE_CAPTION = 'Figure 1. A large figure with this full-width caption leaves room for only four lines in each column.'
/** Four lines in each column, under a full-width caption. */
const figurePage: Array<TextLine> = [
  [72, 200, 10, FIGURE_CAPTION],
  ...columnLines(72, 170, 'Left').slice(-4),
  ...columnLines(330, 170, 'Right').slice(-4),
]
const lastFour = (name: string) => textOf(columnLines(0, 0, name).slice(-4))

await test('a page with too little text to show a gutter is cut where the other pages have theirs', async () => {
  const twoColumns = [...columnLines(72, 720, 'Left'), ...columnLines(330, 720, 'Right')]
  const blocks = await blockTexts(twoColumns, twoColumns, figurePage)
  assert.deepEqual(blocks.slice(-3), [FIGURE_CAPTION, lastFour('Left'), lastFour('Right')])
})

await test('the same page is not cut when most of the document has one column', async () => {
  const oneColumn = Array.from({ length: 12 }, (_, i): TextLine => [72, 720 - i * 14, 10, `Line ${i + 1} of this page runs from the left margin, across the middle, to the right margin of the page`])
  const blocks = await blockTexts([...columnLines(72, 720, 'First'), ...columnLines(330, 720, 'Second')], oneColumn, oneColumn, figurePage)
  assert.ok(!blocks.includes(lastFour('Left')), blocks.join(' | '))
})

await test('a paragraph still crosses columns on a page whose caption is longer than its text', async () => {
  const twoColumns = [...columnLines(72, 720, 'Left'), ...columnLines(330, 720, 'Right')]
  const left = ['The paragraph starts in the left column and', 'it runs on for a few more lines there until', 'it reaches the end of the column and then']
  const right = ['it goes on at the top of the right column', 'where it runs on for a few more lines until', 'it finally comes to an end down here.']
  const caption = Array.from({ length: 12 }, (_, i): TextLine => [72, 300 - i * 11, 9, `Caption line ${i + 1} runs across both of the columns from the left margin to the right margin of the page.`])
  const page = [
    ...left.map((text, i): TextLine => [72, 720 - i * 14, 10.5, text]),
    ...right.map((text, i): TextLine => [330, 720 - i * 14, 10.5, text]),
    ...caption,
  ]
  const blocks = await blockTexts(twoColumns, twoColumns, page)
  assert.deepEqual(blocks.slice(-2), [[...left, ...right].join(' '), textOf(caption)])
})

await test('rows of a one-column list stay whole when a gap in a few of them falls on the usual gutter', async () => {
  const twoColumns = [...columnLines(72, 720, 'Left'), ...columnLines(330, 720, 'Right')]
  const names = Array.from({ length: 12 }, (_, i): Array<TextLine> => i % 3 === 0
    ? [[72, 720 - i * 14, 10, `Ada Lovelace ${i}, Alan Turing, Grace Hopper,`], [330, 720 - i * 14, 10, 'Edsger Dijkstra, Barbara Liskov, Tony Hoare,']]
    : [[72, 720 - i * 14, 10, `Ada Lovelace ${i}, Alan Turing, Grace Hopper, Edsger Dijkstra, Barbara Liskov, Tony Hoare, Donald Knuth,`]]).flat()
  const blocks = await blockTexts(twoColumns, twoColumns, names)
  assert.equal(blocks.at(-1), textOf(names))
})

await test('a page with three columns is not split, and goes to the OCR sidecar', async () => {
  const page = Array.from({ length: 12 }, (_, i): Array<TextLine> => [
    [50, 720 - i * 14, 10, 'One of three narrow columns'],
    [230, 720 - i * 14, 10, 'Two of three narrow columns'],
    [410, 720 - i * 14, 10, 'Three of three narrow ones'],
  ]).flat()
  const bytes = buildPdf([page])
  assert.deepEqual(evaluatePdfGate((await probePdf(bytes)).signals).reasons, ['multi_column'])
  assert.deepEqual((await createPdfjsParser().parse(bytes)).warnings.map((w) => w.code), ['multi_column_suspected'])
})

const narrowGutterRows = (dx: number) => Array.from({ length: 12 }, (_, i): Array<TextLine> => [
  [76.39 + dx, 720 - i * 14, 10, 'Left column text runs here'],
  [210 + dx, 720 - i * 14, 10, 'Right column text runs on'],
]).flat()

await test('an 18pt gutter is found, and the page is measured from the MediaBox origin', async () => {
  // pdf.js reports 'Left column text runs here' as 115.61pt wide at 10pt, so the gutter is 210 - (76.39 + 115.61) = 18pt.
  // The page is 400pt wide so that each column's text is more than a quarter of it.
  const inOrder = [Array(12).fill('Left column text runs here').join(' '), Array(12).fill('Right column text runs on').join(' ')].join(' ')
  for (const dx of [0, 300, -200]) {
    const parsed = await createPdfjsParser().parse(buildPdf([narrowGutterRows(dx)], { mediaBox: [dx, 0, dx + 400, 792] }))
    assert.deepEqual(parsed.structured?.ir.blocks.map((b) => b.text), [inOrder], `MediaBox starts at x = ${dx}`)
    assert.deepEqual(parsed.warnings, [])
  }
})
