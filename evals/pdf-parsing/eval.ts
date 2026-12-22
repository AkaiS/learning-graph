import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { parseArgs } from 'node:util'
import { z } from 'zod'
import { normalize } from '../../shared/articleText.ts'
import { articleParagraphs } from '../../server/articleText.ts'
import {
  createHttpSidecarParser,
  createPdfjsParser,
  evaluatePdfGate,
  planPageRanges,
  probePdf,
} from '../../server/pdf/index.ts'
import type { PdfParser, PdfParserName } from '../../server/pdf/index.ts'

const DIR = import.meta.dirname
const REPORT_PATH = join(DIR, 'last-report.json')

const Manifest = z.object({
  papers: z.record(
    z.string(),
    z.object({ tags: z.array(z.string()).default([]), quotes: z.array(z.string()).default([]) }),
  ),
})
type ManifestEntry = z.infer<typeof Manifest>['papers'][string]

type ParserResult =
  | {
    parser: PdfParserName
    ok: true
    elapsedMs: number
    paragraphs: number
    chars: number
    /** Null when the parser returned no page boundaries to plan chunks from. */
    chunks: number | null
    warnings: Array<string>
    quotesFound: number
    quotesTotal: number
    missedQuotes: Array<string>
  }
  | { parser: PdfParserName; ok: false; elapsedMs: number; error: string }

interface PaperReport {
  file: string
  tags: Array<string>
  totalPages: number | null
  gate: { route: string; reasons: Array<string> } | null
  probeMs: number
  probeError?: string
  results: Array<ParserResult>
}

const { values } = parseArgs({ options: { sidecar: { type: 'string' }, dir: { type: 'string' } } })
const dir = resolve(values.dir ?? join(DIR, 'fixtures'))
const sidecarUrl = values.sidecar ?? process.env.PDF_PARSER_URL
const files = existsSync(dir) ? readdirSync(dir).filter((f) => f.toLowerCase().endsWith('.pdf')).toSorted() : []

if (files.length === 0) {
  console.log(`No PDFs found in ${dir}.`)
  console.log('Drop papers into evals/pdf-parsing/fixtures/ (see evals/pdf-parsing/README.md), then rerun `npm run eval:pdf`.')
  process.exit(0)
}

const manifest = loadManifest(join(dir, 'manifest.json'))
const parsers: Array<PdfParser> = [
  createPdfjsParser(),
  ...(sidecarUrl ? [createHttpSidecarParser({ baseUrl: sidecarUrl, timeoutMs: 30 * 60_000 })] : []),
]
console.log(`Parsing ${files.length} PDF(s) from ${dir} with ${parsers.map((p) => p.name).join(', ')}\n`)

const papers: Array<PaperReport> = []
for (const file of files) {
  const bytes = new Uint8Array(readFileSync(join(dir, file)))
  const entry = manifest.papers[file] ?? { tags: [], quotes: [] }
  const started = performance.now()
  const paper: PaperReport = { file, tags: entry.tags, totalPages: null, gate: null, probeMs: 0, results: [] }
  try {
    const probe = await probePdf(bytes)
    const gate = evaluatePdfGate(probe.signals)
    paper.totalPages = probe.totalPages
    paper.gate = { route: gate.route, reasons: gate.reasons }
  } catch (error) {
    paper.probeError = errorMessage(error)
  }
  paper.probeMs = Math.round(performance.now() - started)
  for (const parser of parsers) { paper.results.push(await runParser(parser, bytes, file, entry)) }
  papers.push(paper)
}

console.log(markdownTable(papers))
writeFileSync(REPORT_PATH, `${JSON.stringify({ createdAt: new Date().toISOString(), dir, sidecarUrl: sidecarUrl ?? null, papers }, null, 2)}\n`)
console.log(`\nWrote ${REPORT_PATH}`)

async function runParser(
  parser: PdfParser,
  bytes: Uint8Array,
  file: string,
  entry: ManifestEntry,
): Promise<ParserResult> {
  const started = performance.now()
  try {
    const parsed = await parser.parse(bytes, { filename: file })
    const elapsedMs = Math.round(performance.now() - started)
    const paragraphs = articleParagraphs(parsed.html)
    // Mirrors locatePassage in server/judge.ts: a quote counts when one paragraph contains it verbatim.
    const missedQuotes = entry.quotes.filter((q) => !paragraphs.some((p) => p.text.includes(normalize(q))))
    return {
      parser: parser.name,
      ok: true,
      elapsedMs,
      paragraphs: paragraphs.length,
      chars: paragraphs.reduce((sum, p) => sum + p.text.length, 0),
      chunks: parsed.pages.length > 0 ? planPageRanges(parsed.pages).length : null,
      warnings: parsed.warnings.map((w) => (w.pages ? `${w.code} (p. ${w.pages.join(',')})` : w.code)),
      quotesFound: entry.quotes.length - missedQuotes.length,
      quotesTotal: entry.quotes.length,
      missedQuotes,
    }
  } catch (error) {
    return { parser: parser.name, ok: false, elapsedMs: Math.round(performance.now() - started), error: errorMessage(error) }
  }
}

function markdownTable(reports: Array<PaperReport>): string {
  const rows = [
    '| PDF | Tags | Pages | Gate | Parser | Paragraphs | Chars | 60k chunks | Quotes | Warnings | ms |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ]
  for (const paper of reports) {
    const gate = paper.gate ? `${paper.gate.route}${paper.gate.reasons.length ? ` (${paper.gate.reasons.join(', ')})` : ''}` : `probe failed: ${paper.probeError}`
    const lead = [paper.file, paper.tags.join(', ') || '-', String(paper.totalPages ?? '-'), gate]
    for (const r of paper.results) {
      const cells = r.ok
        ? [String(r.paragraphs), String(r.chars), String(r.chunks ?? 'n/a'), r.quotesTotal ? `${r.quotesFound}/${r.quotesTotal}` : '-', r.warnings.join('; ') || '-']
        : ['-', '-', '-', '-', `error: ${r.error}`]
      rows.push(`| ${[...lead, r.parser, ...cells, String(r.elapsedMs)].map((c) => c.replaceAll('|', '/')).join(' | ')} |`)
    }
  }
  return rows.join('\n')
}

function loadManifest(path: string): z.infer<typeof Manifest> {
  if (!existsSync(path)) { return { papers: {} } }
  return Manifest.parse(JSON.parse(readFileSync(path, 'utf8')))
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
