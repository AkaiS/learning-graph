import type Database from 'better-sqlite3'
import { z } from 'zod'
import { normalize, promptChars } from '../articleText.ts'
import type { Paragraph } from '../articleText.ts'
import { db } from '../db.ts'
import type { Source } from '../judge.ts'
import type { SourcePassage } from '../../shared/types.ts'
import type { SourceBlockType, SourceDocKind, SourceSectionRole } from '../schema.ts'
import { searchText, toMatch } from './searchText.ts'

/** A source at or under this many characters goes to the judge whole, as it does today. */
export const INLINE_BUDGET_CHARS = 60_000
const RRF_K = 60
const CANDIDATES_PER_QUERY = 50
const WINDOW_HITS = 30
const QUOTE_PHRASE_TOKENS = 8
const QUOTE_CANDIDATES = 20
const Labelled = z.array(z.object({ label: z.string(), text: z.string(), id: z.string().optional() }))
/** The most a long document's lead section takes of a window, so search hits always have room. */
const LEAD_CHARS = 12_000
/** Section roles a reader shows as text: the same set pdfParagraphs keeps. */
const READER_ROLES: Array<SourceSectionRole> = ['body', 'appendix', 'glossary']

export interface IndexedBlock {
  /** source_blocks.id, the FTS5 rowid. */
  id: number
  docId: string
  sectionId: number
  ordinal: number
  blockId: string
  type: SourceBlockType
  label: string
  text: string
  /** Paragraph.labelled as JSON. */
  labelled: string | null
  caption: string | null
  heading: string
  pageStart: number | null
  pageEnd: number | null
  charCount: number
}

export interface BlockHit extends IndexedBlock {
  /** Reciprocal Rank Fusion score across the queries. Higher is better. */
  score: number
}

export interface SearchScope {
  /** Omit to search every indexed source. */
  docIds?: Array<string>
  /** Only this section and its descendants. */
  sectionId?: number
  /** Only blocks that come before this ordinal in reading order. */
  beforeOrd?: number
  /** Defaults to body, appendix, and glossary sections, plus the role of `sectionId`. */
  includeRoles?: Array<SourceSectionRole>
}

export interface SearchOptions {
  limit?: number
  /** Case-insensitive substring match on block text instead of FTS5. */
  exact?: boolean
}

export interface SearchResult {
  hits: Array<BlockHit>
  /** True when a query matched nothing and its relaxed (all-OR) form ran instead. */
  relaxed: boolean
  /** Query terms no indexed block contains. */
  unknownTerms: Array<string>
}

const BLOCK_COLUMNS = `b.id, b.doc_id AS docId, b.section_id AS sectionId, b.ordinal, b.block_id AS blockId, b.type,
  b.label, b.text, b.labelled, b.caption, b.heading, b.page_start AS pageStart, b.page_end AS pageEnd, b.char_count AS charCount`

/** A SQLite connection to the index. The MCP tools pass their own read-only one. */
export type IndexConnection = Database.Database

const sqlite = (): IndexConnection => db.$client

/** Blocks in reading order, streamed so a caller that stops early never loads a whole book. */
export function blocksBetween(docId: string, from: number, to: number, conn = sqlite()): IterableIterator<IndexedBlock> {
  return conn
    .prepare<[string, number, number], IndexedBlock>(
      `SELECT ${BLOCK_COLUMNS} FROM source_blocks b WHERE b.doc_id = ? AND b.ordinal BETWEEN ? AND ? ORDER BY b.ordinal`,
    )
    .iterate(docId, from, to)
}

interface SectionRange {
  docId: string
  first: number
  last: number
  role: SourceSectionRole
}

function sectionRange(sectionId: number, conn = sqlite()): SectionRange | undefined {
  return conn
    .prepare<[number], SectionRange>(
      'SELECT doc_id AS docId, first_block_ordinal AS first, last_block_ordinal AS last, role FROM source_sections WHERE id = ?',
    )
    .get(sectionId)
}

interface ScopeSql {
  where: string
  params: Array<string | number>
}

function scopeSql(scope: SearchScope, conn: IndexConnection): ScopeSql | null {
  const where: Array<string> = []
  const params: Array<string | number> = []
  if (scope.docIds) {
    if (scope.docIds.length === 0) { return null }
    where.push(`b.doc_id IN (${scope.docIds.map(() => '?').join(', ')})`)
    params.push(...scope.docIds)
  }
  const roles = new Set(scope.includeRoles ?? READER_ROLES)
  if (scope.sectionId !== undefined) {
    const range = sectionRange(scope.sectionId, conn)
    if (!range) { return null }
    where.push('b.doc_id = ? AND b.ordinal BETWEEN ? AND ?')
    params.push(range.docId, range.first, range.last)
    roles.add(range.role)
  }
  if (scope.beforeOrd !== undefined) {
    where.push('b.ordinal < ?')
    params.push(scope.beforeOrd)
  }
  where.push(`s.role IN (${[...roles].map(() => '?').join(', ')})`)
  params.push(...roles)
  return { where: where.join(' AND '), params }
}

function ftsRanked(match: string, scope: ScopeSql, conn: IndexConnection): Array<IndexedBlock> {
  return conn
    .prepare<Array<string | number>, IndexedBlock>(
      `SELECT ${BLOCK_COLUMNS}
       FROM source_blocks_fts
       JOIN source_blocks b ON b.id = source_blocks_fts.rowid
       JOIN source_sections s ON s.id = b.section_id
       WHERE source_blocks_fts MATCH ? AND ${scope.where}
       ORDER BY bm25(source_blocks_fts, 2.0, 1.0, 1.5)
       LIMIT ?`,
    )
    .all(match, ...scope.params, CANDIDATES_PER_QUERY)
}

/** Blocks that contain `needle` in any case. SQLite's lower() folds only ASCII, so the match runs in JS. */
function substringRanked(needle: string, scope: ScopeSql, conn: IndexConnection): Array<IndexedBlock> {
  const folded = needle.toLowerCase()
  const out: Array<IndexedBlock> = []
  const rows = conn
    .prepare<Array<string | number>, IndexedBlock>(
      `SELECT ${BLOCK_COLUMNS}
       FROM source_blocks b
       JOIN source_sections s ON s.id = b.section_id
       WHERE ${scope.where}
       ORDER BY b.doc_id, b.ordinal`,
    )
    .iterate(...scope.params)
  for (const block of rows) {
    if (!block.text.toLowerCase().includes(folded)) { continue }
    out.push(block)
    if (out.length >= CANDIDATES_PER_QUERY) { break }
  }
  return out
}

/** Terms that appear in no indexed block. The vocab table holds stems, so a miss there is confirmed through FTS5. */
function unknownTerms(terms: Array<string>, conn: IndexConnection): Array<string> {
  const inVocab = conn.prepare<[string], unknown>('SELECT 1 FROM source_blocks_vocab WHERE term = ?')
  const inIndex = conn.prepare<[string], unknown>('SELECT 1 FROM source_blocks_fts WHERE source_blocks_fts MATCH ? LIMIT 1')
  return [...new Set(terms)].filter((t) => !inVocab.get(t) && !inIndex.get(`"${t}"`))
}

/**
 * Ranks blocks for up to a few phrasings of one question, fusing each query's ranking with
 * Reciprocal Rank Fusion (k = 60). FTS5 ranks by bm25 with heading and math terms weighted
 * above body text.
 */
export function searchBlocks(
  scope: SearchScope,
  queries: Array<string>,
  { limit = 8, exact = false }: SearchOptions = {},
  conn = sqlite(),
): SearchResult {
  const sql = scopeSql(scope, conn)
  const lists: Array<Array<IndexedBlock>> = []
  const terms: Array<string> = []
  let relaxed = false
  for (const query of queries) {
    if (exact) {
      const needle = normalize(query)
      if (needle && sql) { lists.push(substringRanked(needle, sql, conn)) }
      continue
    }
    const fts = toMatch(query)
    if (!fts) { continue }
    terms.push(...fts.terms)
    if (!sql) { continue }
    let ranked = ftsRanked(fts.match, sql, conn)
    if (ranked.length === 0 && fts.relaxed !== fts.match) {
      ranked = ftsRanked(fts.relaxed, sql, conn)
      relaxed ||= ranked.length > 0
    }
    lists.push(ranked)
  }

  const fused = new Map<number, BlockHit>()
  for (const list of lists) {
    list.forEach((block, i) => {
      const hit = fused.get(block.id) ?? { ...block, score: 0 }
      hit.score += 1 / (RRF_K + i + 1)
      fused.set(block.id, hit)
    })
  }
  const hits = [...fused.values()]
    .sort((a, b) => b.score - a.score || a.docId.localeCompare(b.docId) || a.ordinal - b.ordinal)
    .slice(0, limit)
  return { hits, relaxed, unknownTerms: exact ? [] : unknownTerms(terms, conn) }
}

export interface ReadResult {
  blocks: Array<IndexedBlock>
  /** The blockId to read from next, or null at the end of the document or section. */
  next: string | null
}

export type ReadStart = { blockId: string } | { sectionId: number }

export interface ReadOptions {
  /** Blocks to add ahead of the start block, nearest first, within half the room it leaves. */
  before?: number
  maxChars?: number
  /** The size of a result: the blocks in reading order and the block to read next. Defaults to their characters. */
  measure?: (blocks: Array<IndexedBlock>, next: string | null) => number
}

const blockChars = (blocks: Array<IndexedBlock>) => blocks.reduce((n, b) => n + b.charCount, 0)

/**
 * Consecutive whole blocks in reading order from a block or the start of a section. The start
 * block always comes first, even alone past maxChars. Then up to `before` blocks ahead of it and
 * the blocks after it join while `measure` stays within maxChars. Reading from a section stops at
 * its end.
 */
export function readBlocks(
  docId: string,
  start: ReadStart,
  { before = 0, maxChars = 8000, measure = blockChars }: ReadOptions = {},
  conn = sqlite(),
): ReadResult {
  let from: number
  let to: number
  if ('blockId' in start) {
    const row = conn
      .prepare<[string, string], { ordinal: number }>('SELECT ordinal FROM source_blocks WHERE doc_id = ? AND block_id = ?')
      .get(docId, start.blockId)
    if (!row) { return { blocks: [], next: null } }
    from = row.ordinal
    to = Number.MAX_SAFE_INTEGER
  } else {
    const range = sectionRange(start.sectionId, conn)
    if (range?.docId !== docId) { return { blocks: [], next: null } }
    from = range.first
    to = range.last
  }
  const rows = blocksBetween(docId, from, to, conn)
  try {
    const first = rows.next()
    if (first.done) { return { blocks: [], next: null } }
    let ahead = rows.next()
    const nextId = () => (ahead.done ? null : ahead.value.blockId)
    let blocks = [first.value]
    const alone = measure(blocks, nextId())

    const earlier = before > 0 ? [...blocksBetween(docId, Math.max(0, from - before), from - 1, conn)].toReversed() : []
    const beforeCap = alone + Math.floor((maxChars - alone) / 2)
    for (const block of earlier) {
      const trial = [block, ...blocks]
      if (measure(trial, nextId()) > beforeCap) { break }
      blocks = trial
    }
    while (!ahead.done) {
      const after = rows.next()
      const trial = [...blocks, ahead.value]
      if (measure(trial, after.done ? null : after.value.blockId) > maxChars) { break }
      blocks = trial
      ahead = after
    }
    return { blocks, next: nextId() }
  } finally {
    rows.return?.()
  }
}

export interface OutlineSection {
  id: number
  parentId: number | null
  depth: number
  title: string
  path: string
  role: SourceSectionRole
  pageStart: number | null
  pageEnd: number | null
  charCount: number
  blockCount: number
}

/** Sections down to `depth` levels: the top of the document, or the descendants of one section. */
export function outline(
  docId: string,
  { sectionId, depth = 2 }: { sectionId?: number; depth?: number } = {},
  conn = sqlite(),
): Array<OutlineSection> {
  const sections = conn
    .prepare<[string], OutlineSection & { ordinal: number }>(
      `SELECT id, parent_id AS parentId, depth, title, path, role, page_start AS pageStart, page_end AS pageEnd,
         char_count AS charCount, max(0, last_block_ordinal - first_block_ordinal + 1) AS blockCount, ordinal
       FROM source_sections WHERE doc_id = ? ORDER BY ordinal`,
    )
    .all(docId)
  let rows = sections
  let maxDepth = depth
  if (sectionId !== undefined) {
    const at = sections.findIndex((s) => s.id === sectionId)
    if (at < 0) { return [] }
    const root = sections[at]
    const end = sections.findIndex((s, i) => i > at && s.depth <= root.depth)
    rows = sections.slice(at + 1, end < 0 ? undefined : end)
    maxDepth = root.depth + depth
  }
  return rows.filter((s) => s.depth <= maxDepth).map(({ ordinal: _, ...s }) => s)
}

export interface QuoteMatch {
  /** The base block ID: a split block's pieces `X~2`, `X~3` all cite `X`. */
  blockId: string
  /** The quote after normalize(), as it appears in the block. */
  quote: string
  /** The block's section path. */
  heading: string
}

/** A block the agent already read in full, keyed by its source_blocks.block_id. */
export interface ObservedBlock {
  text: string
  heading: string
}

/** `X~2` is the second piece of block `X`, split at index time. */
const wholeBlockId = (blockId: string) => blockId.replace(/~\d+$/u, '')

/** The id of the page element a block comes from: `X@2` is the second block whose element is `X`. */
export const baseBlockId = (blockId: string) => wholeBlockId(blockId).replace(/@\d+$/u, '')

/**
 * Finds the block that holds a quote verbatim: first the named block in `observed` (blocks the
 * caller already read), then the named block in the index with its split pieces joined back,
 * then any block in the document that FTS5 finds for the quote's first eight words. A quote
 * may name either a base block ID or one of its `~<n>` pieces. The match cites the base ID.
 */
export function validateQuote(
  docId: string,
  blockId: string,
  rawQuote: string,
  observed?: ReadonlyMap<string, ObservedBlock>,
): QuoteMatch | null {
  const quote = normalize(rawQuote)
  if (!quote) { return null }
  const base = baseBlockId(blockId)
  const whole = wholeBlockId(blockId)
  for (const seen of [observed?.get(blockId), observed?.get(whole)]) {
    if (seen?.text.includes(quote)) { return { blockId: base, quote, heading: seen.heading } }
  }
  const pieces = joinedPieces(docId, whole)
  if (pieces.length > 0 && pieces.map((p) => p.text).join(' ').includes(quote)) {
    return { blockId: base, quote, heading: pieces[0].heading }
  }

  const words = searchText(quote).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, QUOTE_PHRASE_TOKENS)
  if (words.length === 0) { return null }
  const candidates = sqlite()
    .prepare<[string, string, number], { blockId: string; text: string; heading: string }>(
      `SELECT b.block_id AS blockId, b.text, b.heading
       FROM source_blocks_fts
       JOIN source_blocks b ON b.id = source_blocks_fts.rowid
       WHERE source_blocks_fts MATCH ? AND b.doc_id = ?
       ORDER BY b.ordinal
       LIMIT ?`,
    )
    .all(`search_text : "${words.join(' ')}"`, docId, QUOTE_CANDIDATES)
  for (const c of candidates) {
    const id = baseBlockId(c.blockId)
    if (c.text.includes(quote)) { return { blockId: id, quote, heading: c.heading } }
    const joined = joinedPieces(docId, wholeBlockId(c.blockId))
    if (joined.length > 1 && joined.map((p) => p.text).join(' ').includes(quote)) { return { blockId: id, quote, heading: c.heading } }
  }
  return null
}

/** The pieces of block `base` (itself, `base~2`, `base~3`, ...) in reading order. */
function joinedPieces(docId: string, base: string): Array<{ text: string; heading: string }> {
  return sqlite()
    .prepare<[string, string, string, string], { text: string; heading: string }>(
      `SELECT text, heading FROM source_blocks
       WHERE doc_id = ? AND (block_id = ? OR block_id BETWEEN ? AND ?) ORDER BY ordinal`,
    )
    .all(docId, base, `${base}~0`, `${base}~:`)
}

/** A quote the agent cited, as a SourcePassage of this document, or null when no block holds it verbatim. */
export function indexedPassage(
  docId: string,
  blockId: string,
  rawQuote: string,
  observed?: ReadonlyMap<string, ObservedBlock>,
): SourcePassage | null {
  const doc = indexedDoc(docId)
  const match = doc ? validateQuote(docId, blockId, rawQuote, observed) : null
  if (!doc || !match) { return null }
  const passage: SourcePassage = { articleTitle: doc.title, sectionTitle: match.heading, paragraphId: match.blockId, quote: match.quote }
  if (doc.webSourceId) { passage.webSourceId = doc.webSourceId }
  return passage
}

/** An indexed document's judge Source identity (no paragraphs), its kind, and its size. */
export interface IndexedDoc extends Omit<Source, 'paragraphs'> {
  kind: SourceDocKind
  charCount: number
}

export function indexedDoc(docId: string): IndexedDoc | null {
  const doc = sqlite()
    .prepare<
      [string],
      {
        kind: SourceDocKind
        webSourceId: string | null
        title: string
        contentVersion: string
        charCount: number
        webContentHash: string | null
        pdfMeta: string | null
      }
    >(
      `SELECT d.kind, d.web_source_id AS webSourceId, d.title, d.content_version AS contentVersion, d.char_count AS charCount,
              w.content_hash AS webContentHash, w.pdf_meta AS pdfMeta
       FROM source_docs d
       LEFT JOIN web_sources w ON w.id = d.web_source_id
       WHERE d.id = ?`,
    )
    .get(docId)
  if (!doc) { return null }
  const identity: IndexedDoc = {
    title: doc.title,
    revision: doc.kind === 'wikipedia' && /^\d+(\+|$)/u.test(doc.contentVersion) ? Number.parseInt(doc.contentVersion, 10) : null,
    kind: doc.kind,
    charCount: doc.charCount,
  }
  if (!doc.webSourceId) { return identity }
  identity.webSourceId = doc.webSourceId
  identity.contentHash = doc.webContentHash ?? doc.contentVersion
  if (doc.pdfMeta) {
    try {
      const meta: unknown = JSON.parse(doc.pdfMeta)
      if (typeof meta === 'object' && meta !== null && 'parseHash' in meta && typeof meta.parseHash === 'string' && meta.parseHash.length > 0) {
        identity.parseHash = meta.parseHash
      }
    } catch {
      // Ignore malformed legacy metadata JSON; contentHash still identifies the stored copy.
    }
  }
  return identity
}

/**
 * Paragraphs for a judge Source, with the pieces of a split block joined back into one
 * paragraph. Every paragraph carries its base block ID, even a lone `X~2` piece.
 */
export function paragraphsOf(blocks: Array<IndexedBlock>): Array<Paragraph> {
  const out: Array<Paragraph> = []
  let previous: IndexedBlock | undefined
  for (const b of blocks) {
    const whole = wholeBlockId(b.blockId)
    const continues = previous && whole !== b.blockId && whole === wholeBlockId(previous.blockId) && b.ordinal === previous.ordinal + 1
    const last = out.at(-1)
    if (continues && last) {
      last.text = `${last.text} ${b.text}`
    } else {
      const paragraph: Paragraph = { id: baseBlockId(b.blockId), section: b.heading, text: b.text }
      if (b.labelled) { paragraph.labelled = Labelled.parse(JSON.parse(b.labelled)) }
      if (b.caption) { paragraph.caption = b.caption }
      out.push(paragraph)
    }
    previous = b
  }
  return out
}

const charsOf = (paragraphs: Array<Paragraph>) => paragraphs.reduce((n, p) => n + promptChars(p), 0)

function sourceOf(doc: IndexedDoc, paragraphs: Array<Paragraph>): Source {
  const { kind: _kind, charCount: _charCount, ...identity } = doc
  return { ...identity, paragraphs }
}

/**
 * The SQL condition (on `b` and its section `s`) for blocks a judge Source may hold. A PDF's index
 * also holds tables, captions, footnotes, exercise callouts, and back matter, which pdfParagraphs
 * and the reader leave out. Wikipedia and Web Source indexes hold only reader paragraphs.
 */
const readerSql = (doc: IndexedDoc) =>
  doc.kind === 'pdf'
    ? `s.role IN (${READER_ROLES.map((r) => `'${r}'`).join(', ')}) AND (b.callout_kind IS NULL OR b.callout_kind != 'exercise')
       AND b.type IN ('paragraph', 'list_item', 'equation')`
    : '1'

/** The blocks between two ordinals that `reader` (a readerSql condition) keeps, in reading order. */
function readerBlocks(docId: string, reader: string, from: number, to: number): IterableIterator<IndexedBlock> {
  return sqlite()
    .prepare<[string, number, number], IndexedBlock>(
      `SELECT ${BLOCK_COLUMNS} FROM source_blocks b JOIN source_sections s ON s.id = b.section_id
       WHERE b.doc_id = ? AND b.ordinal BETWEEN ? AND ? AND ${reader} ORDER BY b.ordinal`,
    )
    .iterate(docId, from, to)
}

interface Picker {
  take: (block: IndexedBlock | undefined) => void
  readonly used: number
  readonly left: number
}

/** Adds blocks to `picked` by ordinal while their characters fit `budget`, skipping any that would overflow it. */
function picker(picked: Map<number, IndexedBlock>, budget: number): Picker {
  let used = 0
  return {
    take: (block) => {
      if (!block || picked.has(block.ordinal) || used + block.charCount > budget) { return }
      picked.set(block.ordinal, block)
      used += block.charCount
    },
    get used() {
      return used
    },
    get left() {
      return budget - used
    },
  }
}

const inReadingOrder = (picked: Map<number, IndexedBlock>) => [...picked.values()].sort((a, b) => a.ordinal - b.ordinal)

function windowSource(doc: IndexedDoc, docId: string, queries: Array<string>, budget: number): Source {
  const reader = readerSql(doc)
  if (doc.charCount <= budget) {
    const whole = paragraphsOf([...readerBlocks(docId, reader, 0, Number.MAX_SAFE_INTEGER)])
    if (charsOf(whole) <= budget) { return sourceOf(doc, whole) }
  }

  const picked = new Map<number, IndexedBlock>()
  // The opening of the lead section's own blocks: a PDF chapter's intro, not its subsections.
  const lead = picker(picked, Math.min(LEAD_CHARS, Math.floor(budget / 3)))
  const leadBlocks = sqlite()
    .prepare<[string, string], IndexedBlock>(
      `SELECT ${BLOCK_COLUMNS} FROM source_blocks b JOIN source_sections s ON s.id = b.section_id
       WHERE b.doc_id = ? AND ${reader} AND b.section_id = (
         SELECT s.id FROM source_sections s
         WHERE s.doc_id = ? AND EXISTS (SELECT 1 FROM source_blocks b WHERE b.section_id = s.id AND ${reader})
         ORDER BY s.role = 'body' DESC, s.ordinal LIMIT 1)
       ORDER BY b.ordinal`,
    )
    .iterate(docId, docId)
  for (const block of leadBlocks) {
    if (block.charCount > lead.left) { break }
    lead.take(block)
  }

  const rest = picker(picked, budget - lead.used)
  const { hits } = searchBlocks({ docIds: [docId] }, queries, { limit: WINDOW_HITS })
  for (const hit of hits) {
    for (const block of readerBlocks(docId, reader, hit.ordinal - 1, hit.ordinal + 1)) { rest.take(block) }
  }
  if (hits.length === 0) {
    for (const block of readerBlocks(docId, reader, 0, Number.MAX_SAFE_INTEGER)) {
      if (block.charCount > rest.left) { break }
      rest.take(block)
    }
  }
  return sourceOf(doc, paragraphsOf(inReadingOrder(picked)))
}

/**
 * The judge Source for an indexed document. At or under INLINE_BUDGET_CHARS it is the whole
 * document. Above, it is the opening of the lead section (the own blocks of the first non-empty
 * `body` section, up to 12,000 chars), then the top searchBlocks hits for `queries` with one
 * neighbor on each side, in reading order up to the budget; with no hits, the head of the
 * document. A PDF keeps only the blocks its reader shows as paragraphs.
 */
export function sourceWindow(docId: string, queries: Array<string>): Source | null {
  const doc = indexedDoc(docId)
  return doc ? windowSource(doc, docId, queries, INLINE_BUDGET_CHARS) : null
}

/** Where the learner was reading. Any field may be missing. */
export interface SectionAnchor {
  sectionId?: number | null
  page?: number | null
  readingBlockId?: string | null
}

export interface SectionWindowOptions extends SectionAnchor {
  queries: Array<string>
  sectionBudgetChars?: number
  chapterSupplementChars?: number
}

const SECTION_BUDGET_CHARS = 24_000
const SMALL_SECTION_CHARS = 6000
const PARENT_INTRO_CHARS = 4000
const SIBLING_CHARS = 4000
const SECTION_HIT_NEIGHBORS = 2

interface SectionRow {
  id: number
  path: string
  parentId: number | null
  ordinal: number
  depth: number
  first: number
  last: number
}

const SECTION_COLUMNS = `id, path, parent_id AS parentId, ordinal, depth, first_block_ordinal AS first, last_block_ordinal AS last`

function sectionRow(docId: string, where: string, ...params: Array<string | number | null>): SectionRow | undefined {
  return sqlite()
    .prepare<Array<string | number | null>, SectionRow>(`SELECT ${SECTION_COLUMNS} FROM source_sections WHERE doc_id = ? AND ${where}`)
    .get(docId, ...params)
}

/** The section a sectionWindow anchored on, and whether the window held all of it. */
export interface CheckedSection {
  path: string
  full: boolean
}

/** The section sectionWindow anchors on, or null when it falls back to sourceWindow. */
export function anchorSection(docId: string, anchor: SectionAnchor, sectionBudgetChars = SECTION_BUDGET_CHARS): CheckedSection | null {
  const doc = indexedDoc(docId)
  const resolved = doc && resolveAnchor(docId, anchor)
  if (!resolved) { return null }
  const { section } = resolved
  return { path: section.path, full: blockChars(bodyBlocks(docId, section, readerSql(doc))) <= sectionBudgetChars }
}

function blockPosition(docId: string, blockId: string): { sectionId: number; ordinal: number } | undefined {
  return sqlite()
    .prepare<[string, string], { sectionId: number; ordinal: number }>(
      'SELECT section_id AS sectionId, ordinal FROM source_blocks WHERE doc_id = ? AND block_id = ?',
    )
    .get(docId, blockId)
}

/** The source_sections id of a block, or null when the document has no such block. */
export function blockSectionId(docId: string, blockId: string): number | null {
  return blockPosition(docId, blockId)?.sectionId ?? null
}

/** The anchor section, and the ordinal of the block the learner was reading when it is known. */
function resolveAnchor(docId: string, anchor: SectionAnchor): { section: SectionRow; at: number | null } | null {
  const { sectionId = null, page = null, readingBlockId } = anchor
  const reading = readingBlockId ? blockPosition(docId, readingBlockId) : undefined
  const onPage =
    !reading && page !== null
      ? sqlite()
          .prepare<[string, number, number], { sectionId: number; ordinal: number }>(
            `SELECT section_id AS sectionId, ordinal FROM source_blocks
             WHERE doc_id = ? AND page_start <= ? AND coalesce(page_end, page_start) >= ? ORDER BY ordinal LIMIT 1`,
          )
          .get(docId, page, page)
      : undefined
  const position = reading ?? onPage
  const section =
    (sectionId !== null ? sectionRow(docId, 'id = ?', sectionId) : undefined) ??
    (position ? sectionRow(docId, 'id = ?', position.sectionId) : undefined) ??
    (page !== null
      ? sectionRow(docId, 'page_start <= ? AND coalesce(page_end, page_start) >= ? ORDER BY depth DESC, ordinal LIMIT 1', page, page)
      : undefined)
  if (!section) { return null }
  const at = position && position.ordinal >= section.first && position.ordinal <= section.last ? position.ordinal : null
  return { section, at }
}

/** The section's blocks in reader roles, plus the section's own blocks whatever its role, that `reader` keeps. */
function bodyBlocks(docId: string, section: SectionRow, reader: string): Array<IndexedBlock> {
  return sqlite()
    .prepare<[string, number, number, number], IndexedBlock>(
      `SELECT ${BLOCK_COLUMNS} FROM source_blocks b JOIN source_sections s ON s.id = b.section_id
       WHERE b.doc_id = ? AND b.ordinal BETWEEN ? AND ?
         AND (s.role IN (${READER_ROLES.map((r) => `'${r}'`).join(', ')}) OR s.id = ?) AND ${reader}
       ORDER BY b.ordinal`,
    )
    .all(docId, section.first, section.last, section.id)
}

/** A page-local window around `at`, two parts before it to one part after; a side that runs out of blocks gives its share to the other. */
function takeAround(blocks: Array<IndexedBlock>, at: number | null, pick: Picker, chars: number): void {
  const found = at === null ? 0 : blocks.findIndex((b) => b.ordinal >= at)
  const start = found < 0 ? blocks.length : found
  let after = Math.round(chars / 3)
  let before = chars - after
  let next = start
  let prev = start - 1
  const forward = () => {
    while (next < blocks.length && blocks[next].charCount <= after) {
      after -= blocks[next].charCount
      pick.take(blocks[next++])
    }
  }
  const backward = () => {
    while (prev >= 0 && blocks[prev].charCount <= before) {
      before -= blocks[prev].charCount
      pick.take(blocks[prev--])
    }
  }
  forward()
  if (next >= blocks.length) { before += after }
  backward()
  if (prev < 0) {
    after += before
    forward()
  }
}

/**
 * The judge Source for a Note read inside one section of a long document (Path (a)). An anchor
 * section up to `sectionBudgetChars` goes in whole (its `body` blocks); a short one gets its
 * parent's intro and the end of the preceding sibling section before it. A longer one gets a
 * window around the reading position plus in-section search hits with two neighbors each. Then
 * up to `chapterSupplementChars` of search hits from the rest of the chapter. Falls back to
 * sourceWindow capped at the same total when nothing names a section.
 */
export function sectionWindow(
  docId: string,
  { queries, sectionBudgetChars = SECTION_BUDGET_CHARS, chapterSupplementChars = 12_000, ...anchor }: SectionWindowOptions,
): Source | null {
  const doc = indexedDoc(docId)
  if (!doc) { return null }
  const total = sectionBudgetChars + chapterSupplementChars
  const fallback = () => ({ ...windowSource(doc, docId, queries, total), window: 'section' as const })
  const resolved = resolveAnchor(docId, anchor)
  if (!resolved) { return fallback() }
  const { section, at } = resolved
  const reader = readerSql(doc)

  const picked = new Map<number, IndexedBlock>()
  const inSection = picker(picked, sectionBudgetChars)
  const body = bodyBlocks(docId, section, reader)
  const bodyChars = blockChars(body)
  if (bodyChars <= sectionBudgetChars) {
    for (const block of body) { inSection.take(block) }
    if (bodyChars < SMALL_SECTION_CHARS) {
      const intro = picker(picked, Math.min(PARENT_INTRO_CHARS, inSection.left))
      const parent = section.parentId === null ? undefined : sectionRow(docId, 'id = ?', section.parentId)
      if (parent) {
        for (const block of readerBlocks(docId, reader, parent.first, section.first - 1)) {
          if (block.sectionId !== parent.id) { continue }
          if (block.charCount > intro.left) { break }
          intro.take(block)
        }
      }
      const sibling = sectionRow(docId, 'parent_id IS ? AND ordinal < ? ORDER BY ordinal DESC LIMIT 1', section.parentId, section.ordinal)
      const tail = picker(picked, Math.min(SIBLING_CHARS, inSection.left - intro.used))
      for (const block of sibling ? bodyBlocks(docId, sibling, reader).toReversed() : []) {
        if (block.charCount > tail.left) { break }
        tail.take(block)
      }
    }
  } else {
    takeAround(body, at, inSection, Math.floor(sectionBudgetChars / 2))
    const byOrdinal = new Map(body.map((b) => [b.ordinal, b]))
    const { hits } = searchBlocks({ docIds: [docId], sectionId: section.id }, queries, { limit: WINDOW_HITS })
    for (const hit of hits) {
      for (let o = hit.ordinal - SECTION_HIT_NEIGHBORS; o <= hit.ordinal + SECTION_HIT_NEIGHBORS; o++) { inSection.take(byOrdinal.get(o)) }
    }
  }

  const chapter = section.depth === 1 ? section : sectionRow(docId, 'depth = 1 AND ordinal < ? ORDER BY ordinal DESC LIMIT 1', section.ordinal)
  if (chapter) {
    const supplement = picker(picked, chapterSupplementChars)
    const { hits } = searchBlocks({ docIds: [docId], sectionId: chapter.id }, queries, { limit: WINDOW_HITS })
    for (const hit of hits) {
      for (const block of readerBlocks(docId, reader, Math.max(chapter.first, hit.ordinal - 1), Math.min(chapter.last, hit.ordinal + 1))) {
        supplement.take(block)
      }
    }
  }
  if (picked.size === 0) { return fallback() }
  return { ...sourceOf(doc, paragraphsOf(inReadingOrder(picked))), window: 'section' }
}
