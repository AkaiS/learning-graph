import { z } from 'zod/mini'

// The structured PDF parse (docs/plans/pdf-parser-contract.md section 2). Offsets are half-open
// UTF-16 code units. Pages are 1-based physical indices. Named StructuredParsedPdf so it does not
// clash with the reader-facing ParsedPdf in server/pdf/types.ts, which carries it.

/** Bumped only when the normalization rules in section 5 change what `text` contains. */
export const PDF_TEXT_CONTRACT = 1
export const PDF_SCHEMA_VERSION = 1

const Index = z.int().check(z.gte(0))
const PageNum = z.int().check(z.gte(1)) // 1-based physical page index

/**
 * [x0, y0, x1, y1] in PDF points (1/72 inch), origin at the top-left corner of the
 * page's CropBox after `/Rotate` is applied, x0 < x1, y0 < y1, rounded to 2 decimals.
 */
export const PdfBBox = z.tuple([z.number(), z.number(), z.number(), z.number()])
export type PdfBBox = z.infer<typeof PdfBBox>

export const PdfRegion = z.object({ page: PageNum, bbox: PdfBBox })
export type PdfRegion = z.infer<typeof PdfRegion>

/**
 * How a printed line connects to the next printed line of the same block:
 * - space:        one U+0020 sits between them in `text` (next.start === end + 1)
 * - dehyphenated: line-end hyphen removed and halves joined (next.start === end)
 * - hyphen_kept:  line-end hyphen kept in `text` (next.start === end)
 * - none:         joined with nothing between and nothing removed (next.start === end)
 * - end:          last line of the block
 */
export const PdfLineJoin = z.enum(['space', 'dehyphenated', 'hyphen_kept', 'none', 'end'])
export type PdfLineJoin = z.infer<typeof PdfLineJoin>

export const PdfLine = z.object({
  page: PageNum,
  bbox: PdfBBox,
  start: Index,
  end: Index,
  join: PdfLineJoin,
})
export type PdfLine = z.infer<typeof PdfLine>

export const PdfMathFidelity = z.enum(['latex', 'glyph_fallback', 'image_only'])
export type PdfMathFidelity = z.infer<typeof PdfMathFidelity>

const span = { start: Index, end: Index }

/** Offsets are UTF-16 code units into `block.text`, half-open. Sorted by `start`. */
export const PdfInline = z.discriminatedUnion('kind', [
  z.object({
    kind: z.literal('math'),
    ...span,
    /** Non-null iff fidelity === 'latex'. `text.slice(start, end)` is `\(latex\)` or `\[latex\]`. */
    latex: z.nullable(z.string()),
    latexOrigin: z.nullable(z.enum(['tagged', 'reconstructed'])),
    fidelity: PdfMathFidelity,
    display: z.boolean(),
    /** Printed equation number, for example "(2.7)". Excluded from `text`. */
    label: z.nullable(z.string()),
    regions: z.array(PdfRegion),
  }),
  z.object({ kind: z.literal('style'), ...span, style: z.enum(['bold', 'italic', 'mono', 'sup', 'sub']) }),
  z.object({
    kind: z.literal('link'),
    ...span,
    href: z.nullable(z.string()),
    targetBlockId: z.nullable(z.string()),
  }),
  /** Footnote marker removed from `text`; start === end marks where it appeared. */
  z.object({ kind: z.literal('footnote_ref'), ...span, marker: z.string(), footnoteBlockId: z.nullable(z.string()) }),
])
export type PdfInline = z.infer<typeof PdfInline>

export const PdfBlockFlag = z.enum([
  'hyphenation_guess',
  'reading_order_uncertain',
  'math_degraded',
  'garbled_text',
  'ocr',
  'low_ocr_confidence',
  'table_unstructured',
])
export type PdfBlockFlag = z.infer<typeof PdfBlockFlag>

const blockBase = {
  /** Content-derived ID (`pb-<12 hex>` + optional `-<n>`). Valid HTML id. */
  id: z.string(),
  /** 0-based index in `StructuredParsedPdf.blocks`, which is in reading order. */
  ord: Index,
  /** Deepest `PdfSection` containing this block. Never null (`ps-root` always exists). */
  sectionId: z.string(),
  calloutId: z.nullable(z.string()),
  /** 1-based physical pages spanned by this block (`pageStart <= pageEnd`). */
  pageStart: PageNum,
  pageEnd: PageNum,
  /** One box per page and column the block touches, in reading order. Never empty. */
  regions: z.array(PdfRegion),
  /** Cleaned text. `normalize(text) === text` always holds. Empty only for `figure` or `image_only` equation. */
  text: z.string(),
  /** Printed lines making up `text`. Empty for `figure` and `table`. */
  lines: z.array(PdfLine),
  inline: z.array(PdfInline),
  flags: z.array(PdfBlockFlag),
}

export const PdfBlock = z.discriminatedUnion('kind', [
  z.object({
    ...blockBase,
    kind: z.literal('heading'),
    level: z.int().check(z.gte(1), z.lte(6)),
    number: z.nullable(z.string()),
    title: z.string(),
  }),
  z.object({ ...blockBase, kind: z.literal('paragraph') }),
  z.object({
    ...blockBase,
    kind: z.literal('list_item'),
    marker: z.nullable(z.string()),
    ordered: z.boolean(),
    depth: Index,
  }),
  /** Standalone display equation between paragraphs. */
  z.object({
    ...blockBase,
    kind: z.literal('equation'),
    latex: z.nullable(z.string()),
    latexOrigin: z.nullable(z.enum(['tagged', 'reconstructed'])),
    fidelity: PdfMathFidelity,
    label: z.nullable(z.string()),
  }),
  z.object({
    ...blockBase,
    kind: z.literal('table'),
    /** Row-major cell text. Null when the grid was not recovered (`table_unstructured`). */
    rows: z.nullable(z.array(z.array(z.string()))),
    headerRows: Index,
  }),
  z.object({ ...blockBase, kind: z.literal('figure') }),
  z.object({
    ...blockBase,
    kind: z.literal('caption'),
    label: z.nullable(z.string()),
    targetBlockId: z.nullable(z.string()),
  }),
  /** `raw` keeps line breaks and indentation. `text` is `normalize(raw)`. */
  z.object({ ...blockBase, kind: z.literal('code'), raw: z.string() }),
  z.object({ ...blockBase, kind: z.literal('footnote'), marker: z.string() }),
])
export type PdfBlock = z.infer<typeof PdfBlock>
export type PdfBlockKind = PdfBlock['kind']

export const PdfSectionRole = z.enum([
  'front_matter',
  'toc',
  'body',
  'exercises',
  'glossary',
  'references',
  'index',
  'appendix',
])
export type PdfSectionRole = z.infer<typeof PdfSectionRole>

/** Preorder flat tree. `sections[0]` is `ps-root` spanning all blocks. */
export const PdfSection = z.object({
  id: z.string(),
  parentId: z.nullable(z.string()),
  /** 0 for root, 1 for chapter/part. */
  level: Index,
  number: z.nullable(z.string()),
  title: z.string(),
  role: PdfSectionRole,
  source: z.enum(['root', 'pdf_outline', 'detected_heading']),
  headingBlockId: z.nullable(z.string()),
  pageStart: PageNum,
  pageEnd: PageNum,
  /** Half-open range into `blocks` covering this section and all descendants. */
  blockStart: Index,
  blockEnd: Index,
})
export type PdfSection = z.infer<typeof PdfSection>

export const PdfCalloutKind = z.enum([
  'example',
  'definition',
  'theorem',
  'proof',
  'note',
  'warning',
  'exercise',
  'summary',
  'sidebar',
  'other',
])
export type PdfCalloutKind = z.infer<typeof PdfCalloutKind>

export const PdfCallout = z.object({
  id: z.string(),
  kind: PdfCalloutKind,
  label: z.nullable(z.string()),
  title: z.nullable(z.string()),
  blockStart: Index,
  blockEnd: Index,
  regions: z.array(PdfRegion),
})
export type PdfCallout = z.infer<typeof PdfCallout>

export const PdfFurniture = z.object({
  role: z.enum(['header', 'footer', 'page_number', 'artifact']),
  text: z.string(),
  bbox: PdfBBox,
})
export type PdfFurniture = z.infer<typeof PdfFurniture>

export const PdfPage = z.object({
  /** 1-based physical page index. */
  page: PageNum,
  /** Printed label seen by the reader (e.g. "xii", "37"), or null if absent. */
  label: z.nullable(z.string()),
  labelSource: z.enum(['page_labels', 'printed_number', 'none']),
  width: z.number(),
  height: z.number(),
  rotation: z.union([z.literal(0), z.literal(90), z.literal(180), z.literal(270)]),
  textSource: z.enum(['text_layer', 'ocr', 'none', 'failed']),
  columns: z.int().check(z.gte(0)),
  furniture: z.array(PdfFurniture),
})
export type PdfPage = z.infer<typeof PdfPage>

export const PdfDocument = z.object({
  sourceHash: z.string(), // lowercase hex SHA-256 of raw PDF bytes
  byteLength: Index,
  pdfVersion: z.nullable(z.string()),
  pageCount: Index,
  title: z.string(),
  titleSource: z.enum(['xmp', 'info', 'first_heading', 'filename']),
  authors: z.array(z.string()),
  edition: z.nullable(z.string()),
  publisher: z.nullable(z.string()),
  subject: z.nullable(z.string()),
  keywords: z.array(z.string()),
  language: z.nullable(z.string()), // BCP 47
  license: z.nullable(z.string()), // verbatim XMP rights; never inferred from body text
  /** Check-digit-verified ISBN-13 digits only, or null. */
  isbn: z.nullable(z.string()),
  doi: z.nullable(z.string()),
  creator: z.nullable(z.string()),
  producer: z.nullable(z.string()),
  createdAt: z.nullable(z.string()), // ISO 8601 from file metadata, not upload time
  modifiedAt: z.nullable(z.string()),
  encryption: z.enum(['none', 'permissions_only']),
  tagged: z.boolean(),
  outlineSource: z.enum(['pdf_outline', 'detected_headings', 'none']),
})
export type PdfDocument = z.infer<typeof PdfDocument>

export const PdfParseOptions = z.object({
  filename: z.nullable(z.string()),
  ocr: z.enum(['off', 'pages_without_text']),
})
export type PdfParseOptions = z.infer<typeof PdfParseOptions>

/** Limits decide between `ok` and `failed`. Excluded from provenance. */
export interface PdfParseLimits {
  maxBytes: number
  maxPages: number
  timeoutMs: number
}

export const PdfParserProvenance = z.object({
  name: z.string(),
  version: z.string(), // semver; bumped on any output-changing edit
  textContract: z.literal(PDF_TEXT_CONTRACT),
  engines: z.array(z.object({ name: z.string(), version: z.string() })),
  options: PdfParseOptions,
})
export type PdfParserProvenance = z.infer<typeof PdfParserProvenance>

export const PdfWarningCode = z.enum([
  'outline_missing',
  'outline_entries_unresolved',
  'pages_without_text',
  'partial_page_failure',
  'ocr_used',
  'low_ocr_confidence',
  'garbled_text',
  'reading_order_uncertain',
  'math_degraded',
  'table_unstructured',
  'hyphenation_guess',
  'unsupported_script',
])
export type PdfWarningCode = z.infer<typeof PdfWarningCode>

export const PdfWarning = z.object({
  code: PdfWarningCode,
  severity: z.enum(['info', 'warn']),
  message: z.string(),
  /** Inclusive [firstPage, lastPage] 1-based ranges, merged and ascending. Empty means whole doc. */
  pages: z.array(z.tuple([PageNum, PageNum])),
  count: Index,
})
export type PdfWarning = z.infer<typeof PdfWarning>

export const PdfQuality = z.object({
  grade: z.enum(['good', 'degraded', 'poor']),
  pagesTextLayer: Index,
  pagesOcr: Index,
  pagesWithoutText: Index,
  pagesFailed: Index,
  garbledCharRatio: z.number(),
  mathSpans: Index,
  mathSpansWithLatex: Index,
  hyphenationGuesses: Index,
  uncertainOrderPages: Index,
})
export type PdfQuality = z.infer<typeof PdfQuality>

export const StructuredParsedPdf = z.object({
  schemaVersion: z.literal(PDF_SCHEMA_VERSION),
  parser: PdfParserProvenance,
  document: PdfDocument,
  pages: z.array(PdfPage),
  sections: z.array(PdfSection),
  callouts: z.array(PdfCallout),
  blocks: z.array(PdfBlock),
  warnings: z.array(PdfWarning),
  quality: PdfQuality,
})
export type StructuredParsedPdf = z.infer<typeof StructuredParsedPdf>

export const PdfFailureCode = z.enum([
  'not_a_pdf',
  'corrupt',
  'password_required',
  'no_extractable_text',
  'too_large',
  'timeout',
  'internal_error',
])
export type PdfFailureCode = z.infer<typeof PdfFailureCode>

export const PdfParseFailure = z.object({
  code: PdfFailureCode,
  message: z.string(),
  retryable: z.boolean(),
  sourceHash: z.string(), // lowercase hex SHA-256 of raw PDF bytes
  parser: PdfParserProvenance,
  document: z.nullable(z.partial(PdfDocument)),
})
export type PdfParseFailure = z.infer<typeof PdfParseFailure>

export const PdfParseResult = z.discriminatedUnion('status', [
  z.object({ status: z.literal('ok'), parsed: StructuredParsedPdf }),
  z.object({ status: z.literal('failed'), failure: PdfParseFailure }),
])
export type PdfParseResult = z.infer<typeof PdfParseResult>

export const PdfReconciliation = z.object({
  priorParseHash: z.string(),
  nextParseHash: z.string(),
  kept: Index,
  aliases: z.record(z.string(), z.string()),
  retired: z.array(z.string()),
})
export type PdfReconciliation = z.infer<typeof PdfReconciliation>
