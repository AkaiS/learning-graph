// The source block index: one FTS5-searchable table of blocks for Wikipedia articles, Web
// Sources, and PDF Sources. The only entry point. Nothing outside imports server/sourceIndex/.
export { ensureWebSourceIndexed, ensureWikipediaIndexed, indexSource, MAX_BLOCK_CHARS } from './sourceIndex/indexer.ts'
export type { ParsedBlock, ParsedSection, ParsedSource } from './sourceIndex/indexer.ts'
export {
  INLINE_BUDGET_CHARS,
  outline,
  readBlocks,
  searchBlocks,
  sourceWindow,
  validateQuote,
} from './sourceIndex/query.ts'
export type {
  BlockHit,
  IndexedBlock,
  OutlineSection,
  QuoteMatch,
  ReadResult,
  ReadStart,
  SearchOptions,
  SearchResult,
  SearchScope,
} from './sourceIndex/query.ts'
export { mathTerms, SEARCH_TEXT_VERSION, searchText, toMatch } from './sourceIndex/searchText.ts'
export type { FtsQuery } from './sourceIndex/searchText.ts'
