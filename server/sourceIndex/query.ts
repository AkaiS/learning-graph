import { normalize } from '../articleText.ts'
import type { Paragraph } from '../articleText.ts'
import { db } from '../db.ts'
import type { Source } from '../judge.ts'
import type { SourceBlockType, SourceSectionRole } from '../schema.ts'
import { searchText, toMatch } from './searchText.ts'

/** A source at or under this many characters goes to the judge whole, as it does today. */
export const INLINE_BUDGET_CHARS = 60_000
const RRF_K = 60
const CANDIDATES_PER_QUERY = 50
const WINDOW_HITS = 30
const QUOTE_PHRASE_TOKENS = 8
const QUOTE_CANDIDATES = 20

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
  /** Defaults to body sections only. */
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
  b.label, b.text, b.heading, b.page_start AS pageStart, b.page_end AS pageEnd, b.char_count AS charCount`

const sqlite = () => db.$client

/** Blocks in reading order, streamed so a caller that stops early never loads a whole book. */
function blocksBetween(docId: string, from: number, to: number): IterableIterator<IndexedBlock> {
  return sqlite()
    .prepare<[string, number, number], IndexedBlock>(
      `SELECT ${BLOCK_COLUMNS} FROM source_blocks b WHERE b.doc_id = ? AND b.ordinal BETWEEN ? AND ? ORDER BY b.ordinal`,
    )
    .iterate(docId, from, to)
}

interface SectionRange {
  docId: string
  first: number
  last: number
}

function sectionRange(sectionId: number): SectionRange | undefined {
  return sqlite()
    .prepare<[number], SectionRange>(
      'SELECT doc_id AS docId, first_block_ordinal AS first, last_block_ordinal AS last FROM source_sections WHERE id = ?',
    )
    .get(sectionId)
}

interface ScopeSql {
  where: string
  params: Array<string | number>
}

function scopeSql(scope: SearchScope): ScopeSql | null {
  const where: Array<string> = []
  const params: Array<string | number> = []
  if (scope.docIds) {
    if (scope.docIds.length === 0) { return null }
    where.push(`b.doc_id IN (${scope.docIds.map(() => '?').join(', ')})`)
    params.push(...scope.docIds)
  }
  if (scope.sectionId !== undefined) {
    const range = sectionRange(scope.sectionId)
    if (!range) { return null }
    where.push('b.doc_id = ? AND b.ordinal BETWEEN ? AND ?')
    params.push(range.docId, range.first, range.last)
  }
  if (scope.beforeOrd !== undefined) {
    where.push('b.ordinal < ?')
    params.push(scope.beforeOrd)
  }
  const roles = scope.includeRoles ?? ['body']
  where.push(`s.role IN (${roles.map(() => '?').join(', ')})`)
  params.push(...roles)
  return { where: where.join(' AND '), params }
}

function ftsRanked(match: string, scope: ScopeSql): Array<IndexedBlock> {
  return sqlite()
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

function substringRanked(needle: string, scope: ScopeSql): Array<IndexedBlock> {
  return sqlite()
    .prepare<Array<string | number>, IndexedBlock>(
      `SELECT ${BLOCK_COLUMNS}
       FROM source_blocks b
       JOIN source_sections s ON s.id = b.section_id
       WHERE instr(lower(b.text), lower(?)) > 0 AND ${scope.where}
       ORDER BY b.doc_id, b.ordinal
       LIMIT ?`,
    )
    .all(needle, ...scope.params, CANDIDATES_PER_QUERY)
}

/** Terms that appear in no indexed block. The vocab table holds stems, so a miss there is confirmed through FTS5. */
function unknownTerms(terms: Array<string>): Array<string> {
  const inVocab = sqlite().prepare<[string], unknown>('SELECT 1 FROM source_blocks_vocab WHERE term = ?')
  const inIndex = sqlite().prepare<[string], unknown>('SELECT 1 FROM source_blocks_fts WHERE source_blocks_fts MATCH ? LIMIT 1')
  return [...new Set(terms)].filter((t) => !inVocab.get(t) && !inIndex.get(`"${t}"`))
}

/**
 * Ranks blocks for up to a few phrasings of one question, fusing each query's ranking with
 * Reciprocal Rank Fusion (k = 60). FTS5 ranks by bm25 with heading and math terms weighted
 * above body text.
 */
export function searchBlocks(scope: SearchScope, queries: Array<string>, { limit = 8, exact = false }: SearchOptions = {}): SearchResult {
  const sql = scopeSql(scope)
  const lists: Array<Array<IndexedBlock>> = []
  const terms: Array<string> = []
  let relaxed = false
  for (const query of queries) {
    if (exact) {
      const needle = normalize(query)
      if (needle && sql) { lists.push(substringRanked(needle, sql)) }
      continue
    }
    const fts = toMatch(query)
    if (!fts) { continue }
    terms.push(...fts.terms)
    if (!sql) { continue }
    let ranked = ftsRanked(fts.match, sql)
    if (ranked.length === 0 && fts.relaxed !== fts.match) {
      ranked = ftsRanked(fts.relaxed, sql)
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
  return { hits, relaxed, unknownTerms: exact ? [] : unknownTerms(terms) }
}

export interface ReadResult {
  blocks: Array<IndexedBlock>
  /** The blockId to read from next, or null at the end of the document or section. */
  next: string | null
}

export type ReadStart = { blockId: string } | { sectionId: number }

/**
 * Consecutive whole blocks in reading order, starting `before` blocks ahead of a block or a
 * section, up to maxChars (always at least one block). Reading from a section stops at its end.
 */
export function readBlocks(
  docId: string,
  start: ReadStart,
  { before = 0, maxChars = 8000 }: { before?: number; maxChars?: number } = {},
): ReadResult {
  let from: number
  let to: number
  if ('blockId' in start) {
    const row = sqlite()
      .prepare<[string, string], { ordinal: number }>('SELECT ordinal FROM source_blocks WHERE doc_id = ? AND block_id = ?')
      .get(docId, start.blockId)
    if (!row) { return { blocks: [], next: null } }
    from = row.ordinal
    to = Number.MAX_SAFE_INTEGER
  } else {
    const range = sectionRange(start.sectionId)
    if (range?.docId !== docId) { return { blocks: [], next: null } }
    from = range.first
    to = range.last
  }
  const rows = blocksBetween(docId, Math.max(0, from - before), to)
  const blocks: Array<IndexedBlock> = []
  let used = 0
  let next: string | null = null
  for (const block of rows) {
    if (blocks.length > 0 && used + block.charCount > maxChars) {
      next = block.blockId
      break
    }
    blocks.push(block)
    used += block.charCount
  }
  return { blocks, next }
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
export function outline(docId: string, { sectionId, depth = 2 }: { sectionId?: number; depth?: number } = {}): Array<OutlineSection> {
  const sections = sqlite()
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
  blockId: string
  /** The quote after normalize(), as it appears in the block. */
  quote: string
}

/**
 * Finds the block that holds a quote verbatim: first the named block in `observed` (blockId to
 * text the caller already read), then the named block in the index, then any block in the
 * document that FTS5 finds for the quote's first eight words.
 */
export function validateQuote(
  docId: string,
  blockId: string,
  rawQuote: string,
  observed?: ReadonlyMap<string, string>,
): QuoteMatch | null {
  const quote = normalize(rawQuote)
  if (!quote) { return null }
  if (observed?.get(blockId)?.includes(quote)) { return { blockId, quote } }
  const named = sqlite()
    .prepare<[string, string], { text: string }>('SELECT text FROM source_blocks WHERE doc_id = ? AND block_id = ?')
    .get(docId, blockId)
  if (named?.text.includes(quote)) { return { blockId, quote } }

  const words = searchText(quote).toLowerCase().split(/[^\p{L}\p{N}]+/u).filter(Boolean).slice(0, QUOTE_PHRASE_TOKENS)
  if (words.length === 0) { return null }
  const candidates = sqlite()
    .prepare<[string, string, number], { blockId: string; text: string }>(
      `SELECT b.block_id AS blockId, b.text
       FROM source_blocks_fts
       JOIN source_blocks b ON b.id = source_blocks_fts.rowid
       WHERE source_blocks_fts MATCH ? AND b.doc_id = ?
       ORDER BY b.ordinal
       LIMIT ?`,
    )
    .all(`search_text : "${words.join(' ')}"`, docId, QUOTE_CANDIDATES)
  const hit = candidates.find((c) => c.text.includes(quote))
  return hit ? { blockId: hit.blockId, quote } : null
}

interface DocRow {
  kind: 'wikipedia' | 'web' | 'pdf'
  webSourceId: string | null
  title: string
  contentVersion: string
  charCount: number
}

const baseBlockId = (blockId: string) => blockId.replace(/~\d+$/u, '')

/** Paragraphs for a judge Source, with the pieces of a split block joined back into one paragraph. */
function paragraphsOf(blocks: Array<IndexedBlock>): Array<Paragraph> {
  const out: Array<Paragraph> = []
  let previous: IndexedBlock | undefined
  for (const b of blocks) {
    const base = baseBlockId(b.blockId)
    const continues = previous && base !== b.blockId && base === baseBlockId(previous.blockId) && b.ordinal === previous.ordinal + 1
    const last = out.at(-1)
    if (continues && last) {
      last.text = `${last.text} ${b.text}`
    } else {
      out.push({ id: b.blockId, section: b.heading, text: b.text })
    }
    previous = b
  }
  return out
}

const charsOf = (paragraphs: Array<Paragraph>) => paragraphs.reduce((n, p) => n + p.text.length, 0)


/**
 * The judge Source for an indexed document. At or under INLINE_BUDGET_CHARS it is the whole
 * document. Above, it is the lead section, then the top searchBlocks hits for `queries` with one
 * neighbor on each side, in reading order up to the budget; with no hits, the head of the document.
 */
export function sourceWindow(docId: string, queries: Array<string>): Source | null {
  const doc = sqlite()
    .prepare<[string], DocRow>(
      `SELECT kind, web_source_id AS webSourceId, title, content_version AS contentVersion, char_count AS charCount
       FROM source_docs WHERE id = ?`,
    )
    .get(docId)
  if (!doc) { return null }
  const identity = {
    title: doc.title,
    revision: doc.kind === 'wikipedia' && /^\d+$/u.test(doc.contentVersion) ? Number(doc.contentVersion) : null,
  }
  const source = (paragraphs: Array<Paragraph>): Source =>
    doc.webSourceId ? { ...identity, paragraphs, webSourceId: doc.webSourceId, contentHash: doc.contentVersion } : { ...identity, paragraphs }

  if (doc.charCount <= INLINE_BUDGET_CHARS) {
    const whole = paragraphsOf([...blocksBetween(docId, 0, Number.MAX_SAFE_INTEGER)])
    if (charsOf(whole) <= INLINE_BUDGET_CHARS) { return source(whole) }
  }

  const picked = new Map<number, IndexedBlock>()
  let used = 0
  const take = (block: IndexedBlock | undefined) => {
    if (!block || picked.has(block.ordinal) || used + block.charCount > INLINE_BUDGET_CHARS) { return }
    picked.set(block.ordinal, block)
    used += block.charCount
  }
  const lead = sqlite()
    .prepare<[string], { first: number; last: number }>(
      'SELECT first_block_ordinal AS first, last_block_ordinal AS last FROM source_sections WHERE doc_id = ? ORDER BY ordinal LIMIT 1',
    )
    .get(docId)
  if (lead) {
    for (const block of blocksBetween(docId, lead.first, lead.last)) { take(block) }
  }

  const { hits } = searchBlocks({ docIds: [docId] }, queries, { limit: WINDOW_HITS })
  for (const hit of hits) {
    for (const block of blocksBetween(docId, hit.ordinal - 1, hit.ordinal + 1)) { take(block) }
  }
  if (hits.length === 0) {
    for (const block of blocksBetween(docId, 0, Number.MAX_SAFE_INTEGER)) {
      if (used + block.charCount > INLINE_BUDGET_CHARS) { break }
      take(block)
    }
  }
  return source(paragraphsOf([...picked.values()].sort((a, b) => a.ordinal - b.ordinal)))
}
