// The source block index: one FTS5-searchable table of blocks for Wikipedia articles, Web
// Sources, and PDF Sources. The only entry point. Nothing outside imports server/sourceIndex/.
export { ensureWebSourceIndexed, ensureWikipediaIndexed, indexSource, MAX_BLOCK_CHARS } from './sourceIndex/indexer.ts'
export type { ParsedBlock, ParsedSection, ParsedSource } from './sourceIndex/indexer.ts'
export {
  BUDGET_USED,
  buildSeedPrompt,
  createSourceTools,
  openReadOnlyIndex,
  SOURCE_TOOL_NAMES,
  SOURCE_TOOLS_PROMPT,
  TOOL_BUDGET_CALLS,
  TOOL_BUDGET_CHARS,
  TOOL_MAX_TURNS,
  TOOL_RESULT_CHARS,
} from './sourceIndex/mcpTools.ts'
export type { OutlineArgs, ReadArgs, SearchArgs, SourceTools } from './sourceIndex/mcpTools.ts'
export {
  anchorSection,
  baseBlockId,
  blockSectionId,
  indexedDoc,
  indexedPassage,
  INLINE_BUDGET_CHARS,
  outline,
  readBlocks,
  searchBlocks,
  sectionWindow,
  sourceWindow,
  validateQuote,
} from './sourceIndex/query.ts'
export type {
  BlockHit,
  CheckedSection,
  IndexConnection,
  IndexedBlock,
  IndexedDoc,
  ObservedBlock,
  OutlineSection,
  QuoteMatch,
  ReadOptions,
  ReadResult,
  ReadStart,
  SearchOptions,
  SearchResult,
  SearchScope,
  SectionAnchor,
  SectionWindowOptions,
} from './sourceIndex/query.ts'
export { mathTerms, SEARCH_TEXT_VERSION, searchText, toMatch } from './sourceIndex/searchText.ts'
export type { FtsQuery } from './sourceIndex/searchText.ts'
