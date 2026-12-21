import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdtemp, readdir, rm } from 'node:fs/promises'
import http from 'node:http'
import { tmpdir } from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { parse } from 'node-html-parser'
import { articleParagraphs } from './articleText.ts'
import {
  createHttpSidecarParser,
  createPdfjsParser,
  createPdfStore,
  createRoutedPdfParser,
  DEFAULT_GATE_THRESHOLDS,
  DEFAULT_MAX_CHUNK_CHARS,
  evaluatePdfGate,
  markdownToHtml,
  PdfSidecarError,
  planPageRanges,
  probePdf,
  resolvePageRange,
} from './pdf/index.ts'
import type { ParsedPdf, PdfPageSignal, PdfParser } from './pdf/index.ts'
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

const TWO_COLUMN_LINES = Array.from({ length: 12 }, (_, i): Array<TextLine> => [
  [72, 720 - i * 14, 10, 'Left column text that runs along'],
  [330, 720 - i * 14, 10, 'Right column text that runs along'],
]).flat()
const TWO_COLUMN = buildPdf([TWO_COLUMN_LINES])

const shifted = (lines: Array<TextLine>, dx: number) => lines.map(([x, ...rest]): TextLine => [x + dx, ...rest])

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
  assert.deepEqual(paragraphs.map((p) => p.id), ['lgp-1', 'lgp-2', 'lgp-3', 'lgp-4', 'lgp-5'])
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

await test('a two-column page is routed to the OCR sidecar and flagged', async () => {
  const { signals } = await probePdf(TWO_COLUMN)
  assert.ok(signals[0].multiColumnLineRatio > DEFAULT_GATE_THRESHOLDS.maxMultiColumnRatio, String(signals[0].multiColumnLineRatio))
  const gate = evaluatePdfGate(signals)
  assert.equal(gate.route, 'ocr_sidecar')
  assert.ok(gate.reasons.includes('multi_column'))
  const parsed = await createPdfjsParser().parse(TWO_COLUMN)
  assert.deepEqual(parsed.warnings.find((w) => w.code === 'multi_column_suspected')?.pages, [1])
})

await test('evaluatePdfGate routes by text density, empty pages, garble, columns, and math', () => {
  assert.deepEqual(evaluatePdfGate([]), { route: 'ocr_sidecar', reasons: ['no_pages_or_text'], signals: [] })
  assert.deepEqual(evaluatePdfGate([signal({ charCount: 0 })]).reasons, ['no_pages_or_text'])
  assert.deepEqual(evaluatePdfGate([signal(), signal({ pageNumber: 2 })]).reasons, [])

  const scanned = [signal({ charCount: 40 }), signal({ pageNumber: 2, charCount: 0 }), signal({ pageNumber: 3, charCount: 0 })]
  assert.deepEqual(evaluatePdfGate(scanned).reasons, ['low_text_density', 'empty_pages'])
  assert.deepEqual(evaluatePdfGate([signal({ garbleRatio: 0.1 })]).reasons, ['garbled_text'])
  assert.deepEqual(evaluatePdfGate([signal({ multiColumnLineRatio: 0.9 })]).reasons, ['multi_column'])
  assert.deepEqual(evaluatePdfGate([signal({ hasMathGlyphs: true }), signal({ pageNumber: 2 })]).reasons, ['math_heavy'])
  assert.deepEqual(
    evaluatePdfGate([signal({ hasMathGlyphs: true }), signal({ pageNumber: 2 })], { ...DEFAULT_GATE_THRESHOLDS, maxMathGlyphPageRatio: 0.5 }).route,
    'text_layer',
  )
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

await test('probePdf finds an 18pt gutter and measures columns from the MediaBox origin', async () => {
  // pdf.js reports 'Left column text runs here' as 115.61pt wide at 10pt, so the gutter is 303.61 - 285.61 = 18pt.
  const gutter = Array.from({ length: 12 }, (_, i): Array<TextLine> => [
    [170, 720 - i * 14, 10, 'Left column text runs here'],
    [303.61, 720 - i * 14, 10, 'Right column text runs on'],
  ]).flat()
  const narrow = evaluatePdfGate((await probePdf(buildPdf([gutter]))).signals)
  assert.equal(narrow.route, 'ocr_sidecar')
  assert.ok(narrow.reasons.includes('multi_column'))

  const singleColumn = PAPER_LINES_PAGE_ONE.filter(([, , size]) => size === 11)
  const offOrigin = await probePdf(buildPdf([shifted(singleColumn, 300)], { mediaBox: [300, 0, 912, 792] }))
  assert.equal(offOrigin.signals[0].multiColumnLineRatio, 0)
  assert.equal(evaluatePdfGate(offOrigin.signals).route, 'text_layer')

  const centered = evaluatePdfGate((await probePdf(buildPdf([shifted(TWO_COLUMN_LINES, -306)], { mediaBox: [-306, 0, 306, 792] }))).signals)
  assert.equal(centered.route, 'ocr_sidecar')
  assert.ok(centered.reasons.includes('multi_column'))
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

    const bytes = TWO_COLUMN.slice()
    const pending = store.put(bytes)
    bytes.fill(0)
    const stored = await pending
    assert.equal(stored.hash, sha256(TWO_COLUMN))
    assert.deepEqual(await store.get(stored.hash), TWO_COLUMN)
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
