# PDF parser contract and metadata schema

Status: implemented in `server/pdf/` (PR #42), except the re-parse audit (`reconcilePdfParses`), which is in Backlog item 15. Synthesized from Arena 1 (`candidate-1` base + grafts from `candidate-2` and `candidate-3`), reconciled with [indexing-strategy.md](./indexing-strategy.md) and aligned with the implemented Slice 1 and Slice 2 code on `t3/research-pdf-parsing-options` (`e233933` + uncommitted Slice 2).

Scope: The target structured `ParsedPdf` IR (`sections` + `blocks`), invariants, deterministic IDs, storage boundary, and mapping into Learning Graph's existing `Paragraph`, `Source`, `JudgedSource`, `Article`, and `SourcePassage` types.

## Alignment with Slice 1 and Slice 2 (implemented)

Slice 1 and Slice 2 already ship working PDF upload and reading without a separate `pdf_sources` table:
- **Storage reuse:** Migration `server/migrations/0021_shocking_supreme_intelligence.sql` adds nullable `pdf_hash` (indexed) and `pdf_meta` JSON to `web_sources`, with `WebCaptureMethod = 'pdf_upload'`, `urlKey = pdf:<hash>` (or `pdf:<hash>:<start>-<end>`), and branded `SafePdfUrl` (`pdf://sha256/<64-hex>`). Notes, concept links, `judge.ts`, and `SourcePassage.webSourceId` are reused as-is.
- **Raw PDF path:** `server/pdf/store.ts` stores raw bytes in a flat directory at `<dir(dbPath)>/pdfs/<64-hex>.pdf` using atomic `.tmp` + `link` + `rm`, with orphan cleanup after delete.
- **Math markup:** `shared/articleText.ts`, `server/articleText.ts`, and `src/lib/cleanArticle.ts` read `<math data-latex="...">` (with optional `display="block"`) before Parsoid `data-mw`. `server/webCapture.ts` (`sanitizeAndStructureHtml`) preserves `data-latex` and `display` exclusively on `<math>` via DOMPurify's `uponSanitizeAttribute` hook (so colon-containing LaTeX such as `f: A \to B` survives).
- **Hash naming:** In Slice 1/2 `ParsedPdf` (`server/pdf/types.ts`), `sourceHash` is SHA-256 of the raw PDF bytes and `contentHash` is SHA-256 of the rendered HTML (matching `web_sources.content_hash`). Keep that distinction when adding Slice 3 provenance fields.
- **Slice 3 upgrade path:** Slice 2 stays as-is (HTML + sequential `lgp-<n>` IDs; MinerU 4.4.6 sidecar currently returns Markdown via `mineru-kit parse`). In Slice 3, upgrade to the structured IR below using `pdfjs-dist` layout and MinerU's `--format middle_json`. Verified on a real page (`hep-th-9108001-legacy.pdf`, page 1, 1.32s): MinerU 4.4.6 emits **`docvortex.middle` v2.0** (not legacy `pdf_info`/`lines`/`spans`), with normalized `[0, 1]` top-left block-level `bbox` values, `lines` stripped in post-processing, delimiter-free LaTeX (`equation_inline` / `equation`), 0-based physical `page_idx` (`+ 1` = `PageNum`), inline `header`/`footer`/`page_number`/`aside_text` blocks, and `continues_prev: true` for cross-page splits. `pdfVersion`, `rotation`, `/PageLabels`, `encryption`, `tagged`, `/Outlines`, and line-level boxes remain `pdfjs-dist`'s job (for MinerU-only pages, synthesize block-level highlights or align against `pdfjs-dist` lines). Adding optional `parserVersion`, `engines`, and `parseHash` to `PdfSourceMeta` (`pdf_meta` JSON) requires no DB migration.

## 0. Decisions

1. **`parsePdf(bytes, options, limits)` is pure.** It uses no database, no clock, no randomness, and no model call. Identical bytes, `parser.version`, `parser.engines`, and `options` yield byte-identical canonical JSON.
2. **The output unit is `PdfBlock`.** Each block is one heading, paragraph, list item, standalone equation, table, figure, caption, code listing, or footnote in reading order. For every block, `normalize(block.text) === block.text` using `normalize` from `shared/articleText.ts`, so `locatePassage` and `findTextRange` work unchanged.
3. **Pages are 1-based physical indices everywhere.** `pages[i].page === i + 1` (matching `PdfPageRange` in Slice 1/2, MinerU `--pages`, and PDF.js). Printed labels such as `"xii"` or `"37"` live in `pages[i].label`.
4. **`PdfBlock.id` is content-derived and excludes math spans.** It hashes `pdfMatchKey` (NFKC, lowercased, letters and digits only, with `math` spans stripped), scoped to `sectionId` when shorter than 24 characters. Line-wrap, hyphenation, ligature, punctuation, page-label, and LaTeX-recovery improvements leave the ID unchanged. Downstream indexing uses this exact ID as `source_blocks.block_id` and `SourcePassage.paragraphId` (replacing Slice 2's sequential `lgp-<n>` IDs for newly indexed Slice 3 parses).
5. **Cross-page paragraphs and mid-sentence display equations stay in one block.** A paragraph crossing a page or column break is one `PdfBlock` with `lines` on both pages. A display equation inside a sentence stays in that paragraph's `text` as `\[latex\]`. Both rules satisfy `docs/DECOMPOSITION_PRINCIPLES.md` rule 8 (one verbatim `SourcePassage` from one paragraph).
6. **Geometry is line-level.** Each text block carries `PdfLine` entries with UTF-16 half-open offsets and an explicit `join` rule (`space`, `dehyphenated`, `hyphen_kept`, `none`, `end`). Glyph-level boxes are out of scope.
7. **Raw bytes stay on disk.** Stored once per `sourceHash` (raw PDF SHA-256) at `<dir(dbPath)>/pdfs/<sourceHash>.pdf` via `server/pdf/store.ts`. No multi-MB PDF BLOBs enter SQLite.
8. **Minimal edits to existing types.** PDFs reuse `web_sources` and `SourcePassage.webSourceId`, so `SourcePassage` needs no new ID column. `Source` and `JudgedSource` gain optional `parseHash?: string`. `Paragraph` does not change. Page numbers and geometry are never persisted inside `SourcePassage`; they are looked up at read time.
9. **HTML projection reuses the reader.** A pure function `pdfArticleHtml(parse, { sectionId? })` emits `<section>`, `<h2..h6>`, `<p id>`, and `<math data-latex="...">` markup (matching Slice 1) so the existing reader, KaTeX math rendering, and `findTextRange` work without new code.

## 1. Entry points (`server/pdf/index.ts`)

```ts
/** Never throws for a bad PDF: every bad input is returned as `{ status: 'failed', failure }`. */
export function parsePdf(
  bytes: Uint8Array,
  options: PdfParseOptions,
  limits: PdfParseLimits,
): Promise<PdfParseResult>

/** Pure. Maps block IDs of an earlier parse of the same bytes onto a later parse. */
export function reconcilePdfParses(prior: ParsedPdf, next: ParsedPdf): PdfReconciliation

/** Pure. Projects a run of blocks into the existing `Paragraph` type (`server/articleText.ts`). */
export function pdfParagraphs(
  blocks: ReadonlyArray<PdfBlock>,
  sections: ReadonlyArray<PdfSection>,
  callouts?: ReadonlyArray<PdfCallout>,
): Array<Paragraph>

/** Pure. Emits reader-compatible HTML (`<section>`, `<p id>`, `<math data-latex>`). */
export function pdfArticleHtml(parse: ParsedPdf, opts?: { sectionId?: string }): string
```

## 2. Schema (`shared/pdfTypes.ts`, `zod/mini`)

Follows `shared/types.ts` conventions: functional `zod/mini` wrappers, one exported schema and inferred type per name, zero Node or `server/` imports. Offsets are half-open UTF-16 code units. Pages are 1-based physical indices.

```ts
import { z } from 'zod/mini'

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
  /** 0-based index in `ParsedPdf.blocks`, which is in reading order. */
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

export const ParsedPdf = z.object({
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
export type ParsedPdf = z.infer<typeof ParsedPdf>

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
  z.object({ status: z.literal('ok'), parsed: ParsedPdf }),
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
```

## 3. Invariants (testable on every `ParsedPdf`)

| # | Invariant |
|---|---|
| I1 | `normalize(block.text) === block.text` for every block. |
| I2 | `blocks[i].ord === i`. `blocks[i].pageStart` is non-decreasing. `block.pageStart <= block.pageEnd`. |
| I3 | Block, section, and callout IDs are unique within one parse and match `^p[bsc]-[0-9a-f]{12}(-(?:[2-9]|[1-9]\d+))?$` or `ps-root`. |
| I4 | For blocks with `lines`: `lines[0].start === 0`, last line has `end === text.length` and `join === 'end'`. For consecutive lines, `next.start === line.end + 1` (and `text[line.end] === ' '`) when `join === 'space'`, otherwise `next.start === line.end`. |
| I5 | `regions` is non-empty for every block. Every `bbox` lies within `[0, 0, page.width, page.height]`. |
| I6 | `inline` is sorted by `start`; spans of the same `kind` do not overlap; `end <= text.length`. A `math` span with `fidelity === 'latex'` has `latex !== null` and `text.slice(start, end) === (display ? '\\[' + latex + '\\]' : '\\(' + latex + '\\)')`. |
| I7 | `sections[0].id === 'ps-root'`, spanning `[0, blocks.length)`. `sections` is in preorder; child ranges lie inside parents; siblings do not overlap; `block.sectionId` is the deepest enclosing section. |
| I8 | No text in `pages[n].furniture` appears in any block. Every other glyph on a page with `textSource !== 'none'` and `textSource !== 'failed'` belongs to one block (except figure axis text inside `figure.regions`). |
| I9 | `pages.length === document.pageCount` and `pages[i].page === i + 1`. |
| I10 | `quality` and `warnings` are deterministic functions of `pages` and `blocks`. `warnings` has at most one entry per `code`, sorted by `code`. |
| I11 | `JSON.parse(JSON.stringify(parsed))` passes `ParsedPdf`. No `undefined`, `NaN`, or `Date`. Numbers in `bbox`, `width`, and `height` are rounded to 2 decimals. |

## 4. Deterministic IDs and re-parse stability

### 4.1 ID derivation (`server/pdf/ids.ts`)

- `pdfMatchKey(text, inline)`: strip all `math` spans, apply `normalize('NFKC')`, lowercase, and remove everything matching `/[^\p{L}\p{N}]/gu`.
- `digest(parts)`: first 12 lowercase hex chars of SHA-256 over `parts.join('\u0000')`.
- `PdfSection.id`: `ps-root` for root; otherwise `ps-${digest([parentId, pdfMatchKey(headingText)])}`.
- `PdfBlock.id`: if `pdfMatchKey` is empty (figure or bare equation), `pb-${digest(['pos', sectionId, kind, String(ordinalOfKindInSection)])}`. Otherwise `pb-${digest(['text', key.length < 24 ? sectionId : '', key])}`.
- `PdfCallout.id`: `pc-${digest(key === '' ? ['pos', sectionId, String(ordinalInSection)] : ['text', sectionId, key])}`.
- Collisions inside one parse get `-2`, `-3`, and so on in reading order via a per-prefix deduper.
- `parseHash`: SHA-256 of canonical JSON (object keys sorted recursively, no whitespace).

### 4.2 Re-parse safety and the 7 stored `SourcePassage` locations

Every promotion audit checks all **seven** places where `SourcePassage` is persisted in `server/schema.ts`:
1. `judgments.source_passages`
2. `questions.answer_source_passages`
3. `challenges.source_passage`
4. `challenges.source_passages`
5. `prerequisites.source_passages`
6. `source_claims.source_passage`
7. `nodes.last_understanding_check` (`gaps[].sourcePassage`, per `shared/types.ts:24-30`)

`reconcilePdfParses(prior, next)` matches missing prior block IDs against new unmatched block IDs by (1) merged containment, (2) split containment, or (3) 8-char shingle Jaccard `>= 0.8` within 2 pages (starting threshold; validate on real parser diffs before relying on it).

Storage promotion policy (reconciled with [indexing-strategy.md](./indexing-strategy.md)):
- **No Notes reference the PDF:** replace the active parse and indexed blocks in place.
- **Notes reference the PDF (v1):** keep the prior parse active (`ON DELETE RESTRICT` on `notes.source_section_id`). A new parser version may be imported as a separate `source_docs` row with `supersedes_id` set, matching the Web Source rule.
- **Notes reference the PDF (v2, when alias promotion is wired):** run the 7-location audit using `reconcilePdfParses` aliases. Promote in place only when zero passages are `lost`, writing composed aliases to `pdf_block_aliases` and remapping `notes.source_section_id` in the same transaction. Otherwise leave the prior parse active and record the audit counts.

## 5. Text normalization contract (`textContract: 1`)

- **N1 Characters.** Map glyphs via ToUnicode, apply **NFC** (not NFKC, which turns `x²` into `x2`). Expand Latin ligatures (`U+FB00` to `U+FB06`). Convert Unicode spaces and tabs to `U+0020`. Strip zero-width and control characters. Keep quotes, dashes, primes, and Greek letters as encoded. Flag `garbled_text` when `> 10%` of characters are `U+FFFD` or private-use (`U+E000` to `U+F8FF`).
- **N2 Whitespace.** `normalize(text) === text`.
- **N3 Line wraps.** Join lines with `U+0020` (`join: 'space'`). Join lines ending in en dash, em dash, or slash with nothing (`join: 'none'`).
- **N4 Hyphenation.** Build a first-pass vocabulary `V` of whole mid-line words and hyphenated compounds from the document itself (no external dictionary). Always strip `U+00AD` (`dehyphenated`). Keep the hyphen when the next line starts with uppercase or a digit (`hyphen_kept`). Otherwise compare `V[L+R]` vs `V[L-R]`; if neither appears, drop the hyphen and add `hyphenation_guess`.
- **N5 Page and column breaks.** Merge consecutive blocks across a column or page break when both are `paragraph` (or one `list_item`), font family matches and size differs by `<= 0.5 pt`, the first does not end in terminal punctuation (`.`, `?`, `!`, `:` ignoring closing quote/bracket) or ends in a hyphen handled by N4, and the second has no first-line indent. Skip intervening furniture, floats, footnotes, and callouts.
- **N6 Furniture.** In tagged PDFs remove `/Artifact` pagination lines first. Otherwise remove lines in the top or bottom 12% of page height whose digit-masked text (`#`) repeats at the same vertical position (`± 6 pt`) on at least 3 of the 8 nearest same-parity pages. Keep removed lines in `pages[n].furniture`.
- **N7 Reading order.** Use the tagged structure tree if it covers `>= 95%` of the page's glyphs; otherwise recursive XY-cut (12 pt vertical gutter spanning `>= 80%` of band height). Flag uncertain pages with `reading_order_uncertain`. Emit floats after any paragraph they interrupt.
- **N8 Math.** Detect math via `/Formula` tags or math font names (`/CM(MI|SY|EX)|STIX.*Math|Cambria Math|Latin Modern Math|XITS/`). Recover LaTeX in priority order: (a) tagged `/Formula` `/Alt`, `/ActualText`, or MathML (`latexOrigin: 'tagged'`), (b) glyph-geometry reconstruction (`latexOrigin: 'reconstructed'`). Otherwise set `latex: null` with `fidelity: 'glyph_fallback'` (or `'image_only'` for vector-path/bitmap equations) and flag `math_degraded`. Embed a display equation inside the surrounding paragraph when preceding text does not end in `.`, `?`, or `!`, or following text starts lowercase; otherwise emit a standalone `equation` block. Strip equation numbers into `label`.
- **N9 Lists, N10 Tables, N11 Figures/Captions, N12 Callouts, N13 Footnotes, N15 Code.** Emit flat `list_item` blocks (`depth` from indent, marker in `marker`). Emit `table` blocks with `rows` matrix (`text` is `normalize()`d rows with ` | ` between cells so I1 holds; null `rows` sets `table_unstructured`). Emit `figure` (empty `text`) followed by `caption` with `label` and `targetBlockId`. Emit `PdfCallout` ranges over blocks (boxed/shaded/ruled or matching `^(Example|Definition|Theorem|Lemma|Corollary|Proposition|Proof|Note|Remark|Warning|Caution|Exercise|Problem|Summary)\b`). Emit `footnote` blocks separately and strip inline markers into zero-width `footnote_ref` spans. Emit `code` with `raw` preserved and `text = normalize(raw)`.
- **N14 Headings and roles.** Build `sections` from `/Outlines` entries matched to headings within 40 pt (`pdf_outline`), plus uncovered detected headings (`detected_heading`). Classify `role` by lowercase title (`toc`, `front_matter`, `references` from `FOLDED_SECTIONS`, `index`, `glossary`, `exercises`, `appendix`, default `body`); `body` children inherit a non-`body` parent's role.

Note: all numeric layout thresholds above (0.5 pt, 12%, 6 pt, 3 of 8 pages, 12 pt gutter, 80%, 40 pt) are starting values (guess) and must be tuned against sample textbooks; each threshold change bumps `parser.version`.

## 6. Failures, warnings, and quality

- **Failures (`status: 'failed'`):** `not_a_pdf` (`retryable: false`), `corrupt` (`false`), `password_required` (`false`), `no_extractable_text` (`false`), `too_large` (`false` for same limits), `timeout` (`true`), `internal_error` (`true`). Store non-retryable failures in `pdf_parse_failures(source_hash, parser_version)` so the same file is not retried automatically. A file opening with an empty user password succeeds with `encryption: 'permissions_only'`.
- **Single-page crash:** mark that page `textSource: 'failed'` and emit `partial_page_failure` instead of failing the whole book.
- **`quality.grade`:** `poor` if `(pagesWithoutText + pagesFailed) / pageCount > 0.2`, `garbledCharRatio > 0.02`, or `uncertainOrderPages / pageCount > 0.2`; `degraded` if any warning has `severity: 'warn'`; `good` otherwise.

## 7. Storage boundary (reconciled with Slice 1/2 and indexing)

The parser touches neither disk nor SQLite. Persistence owns:
- **Raw PDF bytes:** `<dir(dbPath)>/pdfs/<sourceHash>.pdf` (owned by `server/pdf/store.ts`; flat directory, atomic `.tmp` + `link` + `rm`, write-once, orphan-cleaned after delete).
- **Lossless parse archive (optional/disposable):** `<dir(dbPath)>/parsed/pdf/<sourceHash>/<parseHash>.json.gz` (kept outside `pdfs/` so `pdfs/` holds only raw `<64-hex>.pdf` files).
- **SQLite tables (reusing `web_sources`):**
  - `web_sources` (existing, extended in Slice 2 migration `0021`): `pdf_hash` (indexed raw SHA-256) and `pdf_meta` JSON (`PdfSourceMeta`). In Slice 3, extend `PdfSourceMeta` with optional `parserVersion`, `engines`, `parseHash`, `quality`, and `outlineSource` (no migration needed).
  - `pdf_block_geometry` (`web_source_id`, `block_id`, `lines_json`, `regions_json`, `inline_json`, `ON DELETE CASCADE` to `web_sources.id`) for on-demand highlight resolution without decompressing the whole book or bloating text scans.
  - `pdf_block_aliases` (`web_source_id`, `old_id`, `block_id`, `ON DELETE CASCADE`) and `pdf_parse_failures` (`source_hash`, `parser_version`, `failure`, `created_at`).
  - **Shared text and search index:** `source_docs`, `source_sections`, `source_blocks`, and `source_blocks_fts` (defined in [indexing-strategy.md](./indexing-strategy.md), starting at migration `0022`). There is no duplicate `pdf_blocks` or `pdf_sources` table.

## 8. Mapping into existing types

- `Paragraph` (`server/articleText.ts`): unchanged. `pdfParagraphs` maps `paragraph` and `list_item` (`text.length >= 20`) plus `equation` (`fidelity === 'latex'`), in sections with `role` in `{'body', 'appendix', 'glossary'}`, excluding `exercise` callouts and `garbled_text` blocks. `Paragraph.section` is `Chapter › Section` via `pdfSectionLabel`.
- `pdfArticleHtml(parse, { sectionId? })`: renders flat lists (depth via `data-depth` so `articleParagraphs` never skips a parent `li`) and `<math data-latex="..." display="block"?>` (matching Slice 1's `parseMathDataLatex` and `sanitizeAndStructureHtml`). Contract test: `articleParagraphs(pdfArticleHtml(parse))` deep-equals `pdfParagraphs(parse)`.
- `SourcePassage` (`shared/types.ts`): unchanged; PDFs reuse the existing `webSourceId` field.
- `Source` (`server/judge.ts`) and `JudgedSource` (`server/schema.ts`): add optional `parseHash?: string` alongside the existing `webSourceId` and `contentHash`. Copy it in `judgedSource()` (not `locatePassage()`, because `SourcePassage` does not carry `parseHash`).
- **Highlight interpolation:** find `[a, b)` of `normalize(quote)` in `block.text`, intersect with `lines`, and proportionally slice `bbox` x-coordinates for partial lines. Fall back to `regions` if `indexOf` returns `-1`.

## 9. Proposed `GLOSSARY.md` entry

> **PDF Source**: A PDF file the learner added to read and write Notes on, stored once per content hash as the original file plus a parsed copy whose blocks keep content-derived IDs across re-parsing, so Source Passages keep pointing at the same text.
> _Avoid_: Document, book, upload, attachment

## 10. Ownership boundary

- **Parser:** schema validity, invariants I1 to I11, determinism, content-derived IDs, normalization, `reconcilePdfParses`, `pdfParagraphs`, `pdfArticleHtml`. Zero DB, filesystem, or LLM calls.
- **Persistence:** raw PDF file (`server/pdf/store.ts`), optional `.json.gz` archive, `web_sources` (`pdf_hash`, `pdf_meta`), `pdf_block_geometry`, `pdf_block_aliases`, `pdf_parse_failures`, 7-location audit.
- **Indexing:** populates `source_docs`, `source_sections`, `source_blocks`, and FTS5 using `PdfBlock.id` verbatim. Owns context windowing and MCP tools.
- **Judge / UI:** unchanged prompts and `locatePassage`; renders `pdfArticleHtml` or PDF.js canvas with interpolated `PdfLine` rectangles; displays `pages[n].label`.
