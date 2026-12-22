import Database from 'better-sqlite3'
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { dbPath } from '../db.ts'
import { renderSource } from '../judge.ts'
import type { AgentExtraOptions } from '../judge.ts'
import { blocksBetween, indexedDoc, outline, paragraphsOf, readBlocks, searchBlocks } from './query.ts'
import type { CheckedSection, IndexConnection, IndexedBlock, ObservedBlock, OutlineSection } from './query.ts'

export const TOOL_RESULT_CHARS = 8000
export const TOOL_BUDGET_CHARS = 60_000
export const TOOL_BUDGET_CALLS = 12
export const TOOL_MAX_TURNS = 16
export const BUDGET_USED = 'Budget used. Answer now from what you have read.'
const HIT_CHARS = 1200
const OBSERVED_HIT_CHARS = 450
const OUTLINE_LINES = 150
const SEED_OUTLINE_CHARS = 6000
const SEED_HITS = 6
const SEED_HIT_CHARS = 12_000
const SEED_FOCUS_CHARS = 4000

export const SOURCE_TOOL_NAMES = ['mcp__sources__search', 'mcp__sources__read', 'mcp__sources__outline']

/** The one paragraph a system prompt gains when its call gets the source tools. */
export const SOURCE_TOOLS_PROMPT = `The source is too long to give you whole. The <source> block holds its outline and the blocks that best match the request, and three read-only tools read the rest: search finds blocks by words, read returns whole blocks from a block or a section, and outline lists sections. Block ids appear in [brackets], and they are the paragraph ids your passages name. Quote only from blocks you saw in the <source> block or in a tool result. Stop calling tools once you can answer, and when a tool says the budget is used, answer from what you have read.`

/** Opens the index read-only, so nothing a tool runs can write. WAL lets it read beside the app's own connection. */
export function openReadOnlyIndex(file: string = dbPath): IndexConnection {
  return new Database(file, { readonly: true, fileMustExist: true })
}

export interface SearchArgs {
  queries: Array<string>
  doc?: string
  sectionId?: number
  beforeOrd?: number
  exact?: boolean
  limit?: number
}

export interface ReadArgs {
  doc?: string
  blockId?: string
  sectionId?: number
  before?: number
}

export interface OutlineArgs {
  doc?: string
  sectionId?: number
  depth?: number
}

export interface SourceTools {
  extraOptions: AgentExtraOptions
  /** Every block a tool returned whole, by source_blocks.block_id, for validateQuote. */
  observedBlocks: Map<string, ObservedBlock>
  getStats: () => { calls: number; chars: number }
  /** The tool bodies, callable without an agent. Each returns the text the agent would see. */
  handlers: {
    search: (args: SearchArgs) => string
    read: (args: ReadArgs) => string
    outline: (args: OutlineArgs) => string
  }
  close: () => void
}

const clamp = (value: number | undefined, min: number, max: number, fallback: number) =>
  value === undefined || !Number.isFinite(value) ? fallback : Math.min(max, Math.max(min, Math.trunc(value)))

const pages = (start: number | null, end: number | null) =>
  start === null ? '' : end === null || end === start ? `p. ${start}, ` : `pp. ${start}-${end}, `

function outlineLines(sections: Array<OutlineSection>): Array<string> {
  const top = Math.min(...sections.map((s) => s.depth))
  return sections.map((s) => {
    const role = s.role === 'body' ? '' : ` {${s.role}}`
    return `${'  '.repeat(s.depth - top)}[section ${s.id}] ${s.title}${role} (${pages(s.pageStart, s.pageEnd)}${s.charCount} chars, ${s.blockCount} blocks)`
  })
}

/** Outline lines from `depth` down to 1 until they fit both caps; at depth 1 the overflow is cut with a count. */
function fittedOutline(
  docId: string,
  { sectionId, depth, maxLines, maxChars }: { sectionId?: number; depth: number; maxLines: number; maxChars: number },
  conn?: IndexConnection,
): Array<string> {
  for (let d = depth; d >= 1; d--) {
    const lines = outlineLines(outline(docId, { sectionId, depth: d }, conn))
    const fits = lines.length <= maxLines && lines.join('\n').length <= maxChars
    if (fits) { return lines }
    if (d > 1) { continue }
    const kept: Array<string> = []
    let used = 0
    for (const line of lines) {
      if (kept.length >= maxLines - 1 || used + line.length + 1 > maxChars - 40) { break }
      kept.push(line)
      used += line.length + 1
    }
    return [...kept, `... ${lines.length - kept.length} more sections`]
  }
  return []
}

function renderBlocks(title: string, blocks: Array<IndexedBlock>): string {
  return renderSource({ title, revision: null, paragraphs: paragraphsOf(blocks) })
}

/** One search hit under its stored block ID, so a hit on piece `X~3` reads from that piece. */
function renderHit(title: string, hit: IndexedBlock): string {
  const text = hit.text.length > HIT_CHARS ? `${hit.text.slice(0, HIT_CHARS)}... [cut; read this block for the rest]` : hit.text
  return renderSource({ title, revision: null, paragraphs: [{ id: hit.blockId, section: hit.heading, text }] })
}

const text = (body: string) => ({ content: [{ type: 'text' as const, text: body }] })

interface ScopedDoc {
  alias: string
  docId: string
  title: string
}

/**
 * Three read-only tools (search, read, outline) over the indexed documents in `scope`, as one
 * in-process MCP server named `sources`. The agent sees each document only as an alias (`d1`,
 * `d2`, ...). Results are capped per call and across the session; once the budget is used, each
 * tool answers BUDGET_USED without querying. Call `close` in a `finally`.
 */
export function createSourceTools(scope: { docs: Array<string> }, { file = dbPath }: { file?: string } = {}): SourceTools {
  const conn = openReadOnlyIndex(file)
  const docs: Array<ScopedDoc> = scope.docs.map((docId, i) => ({
    alias: `d${i + 1}`,
    docId,
    title: conn.prepare<[string], { title: string }>('SELECT title FROM source_docs WHERE id = ?').get(docId)?.title ?? '',
  }))
  const observedBlocks = new Map<string, ObservedBlock>()
  let calls = 0
  let chars = 0

  /** What the budget holds after the call being run, which metered counts once it returns. */
  const budgetLeft = () => `calls=${TOOL_BUDGET_CALLS - calls - 1} chars=${Math.max(0, TOOL_BUDGET_CHARS - chars)}`
  const resultCap = () => Math.min(TOOL_RESULT_CHARS, TOOL_BUDGET_CHARS - chars)
  const observe = (b: IndexedBlock) => observedBlocks.set(b.blockId, { text: b.text, heading: b.heading })
  const aliases = docs.map((d) => d.alias).join(', ')

  /** One doc by alias, or the only doc when the alias is omitted. */
  function pickDoc(alias: string | undefined): ScopedDoc | string {
    if (alias === undefined) { return docs.length === 1 ? docs[0] : `Name a doc: ${aliases}.` }
    return docs.find((d) => d.alias === alias) ?? `Unknown doc "${alias}". Use one of: ${aliases}.`
  }

  /**
   * Runs a tool body under the budgets and counts its result. A body sizes its result to
   * resultCap(); one that cannot fit (null, or a result past the chars left) uses up the budget.
   */
  function metered(body: () => string | null): string {
    if (calls >= TOOL_BUDGET_CALLS || chars >= TOOL_BUDGET_CHARS) { return BUDGET_USED }
    const text = body()
    if (text === null || chars + text.length > TOOL_BUDGET_CHARS) {
      chars = TOOL_BUDGET_CHARS
      return BUDGET_USED
    }
    calls++
    chars += text.length
    return text
  }

  function search({ queries, doc, sectionId, beforeOrd, exact, limit }: SearchArgs): string {
    return metered(() => {
      const picked = doc === undefined ? docs : pickDoc(doc)
      if (typeof picked === 'string') { return picked }
      const inScope = Array.isArray(picked) ? picked : [picked]
      const { hits, relaxed, unknownTerms } = searchBlocks(
        { docIds: inScope.map((d) => d.docId), sectionId, beforeOrd },
        queries.slice(0, 4),
        { limit: clamp(limit, 1, 12, 8), exact: exact ?? false },
        conn,
      )
      const cap = resultCap()
      const unknown = unknownTerms.length > 0 ? ` unknown_terms="${unknownTerms.join(', ')}"` : ''
      const lines = [`<search hits="${hits.length}" relaxed="${relaxed}"${unknown} budget_left="${budgetLeft()}">`]
      let used = lines[0].length
      for (const hit of hits) {
        const d = inScope.find((x) => x.docId === hit.docId)
        const rendered = `<hit doc="${d?.alias}">\n${renderHit(d?.title ?? '', hit)}\n</hit>`
        if (used + rendered.length > cap - 20) { break }
        lines.push(rendered)
        used += rendered.length + 1
        if (hit.charCount <= OBSERVED_HIT_CHARS) { observe(hit) }
      }
      lines.push('</search>')
      return lines.join('\n')
    })
  }

  function read({ doc, blockId, sectionId, before }: ReadArgs): string {
    return metered(() => {
      const picked = pickDoc(doc)
      if (typeof picked === 'string') { return picked }
      if ((blockId === undefined) === (sectionId === undefined)) { return 'Give exactly one of blockId or sectionId.' }
      const start = blockId === undefined ? { sectionId: sectionId ?? 0 } : { blockId }
      // Sized with the most section_chars_left could be, so the real <next/> is never longer.
      const docChars = conn.prepare<[string], { n: number }>('SELECT char_count AS n FROM source_docs WHERE id = ?').get(picked.docId)?.n ?? 0
      const render = (blocks: Array<IndexedBlock>, next: string | null, left = docChars) =>
        `<read doc="${picked.alias}">\n${renderBlocks(picked.title, blocks)}\n${next === null ? '<end/>' : `<next blockId="${next}" section_chars_left="${left}"/>`}\n</read>`
      const cap = resultCap()
      const { blocks, next } = readBlocks(picked.docId, start, { before: clamp(before, 0, 10, 0), maxChars: cap, measure: (b, n) => render(b, n).length }, conn)
      if (blocks.length === 0) { return blockId === undefined ? `No section ${sectionId} in ${picked.alias}.` : `No block "${blockId}" in ${picked.alias}.` }
      const result = render(blocks, next, next === null ? 0 : sectionCharsLeft(picked.docId, next))
      if (result.length > cap) { return null }
      for (const b of blocks) { observe(b) }
      return result
    })
  }

  /** Characters from block `next` to the end of its section. */
  function sectionCharsLeft(docId: string, next: string): number {
    const row = conn
      .prepare<[string, string], { left: number }>(
        `SELECT coalesce(sum(b.char_count), 0) AS left FROM source_blocks n
         JOIN source_sections s ON s.id = n.section_id
         JOIN source_blocks b ON b.doc_id = n.doc_id AND b.ordinal BETWEEN n.ordinal AND s.last_block_ordinal
         WHERE n.doc_id = ? AND n.block_id = ?`,
      )
      .get(docId, next)
    return row?.left ?? 0
  }

  function outlineTool({ doc, sectionId, depth }: OutlineArgs): string {
    return metered(() => {
      const picked = pickDoc(doc)
      if (typeof picked === 'string') { return picked }
      const lines = fittedOutline(picked.docId, { sectionId, depth: clamp(depth, 1, 3, 2), maxLines: OUTLINE_LINES, maxChars: resultCap() - 100 }, conn)
      if (lines.length === 0) { return sectionId === undefined ? `${picked.alias} has no sections.` : `Section ${sectionId} has no subsections in ${picked.alias}.` }
      return `<outline doc="${picked.alias}" title="${picked.title}">\n${lines.join('\n')}\n</outline>`
    })
  }

  const docArg = z.string().optional().describe(`Document alias (${aliases}). Optional when there is one document.`)
  const server = createSdkMcpServer({
    name: 'sources',
    version: '1.0.0',
    alwaysLoad: true,
    tools: [
      tool(
        'search',
        'Search the source for blocks that match 1 to 4 phrasings of what you are looking for. Returns the best blocks, cut at 1200 characters each.',
        {
          queries: z.array(z.string()).min(1).max(4).describe('1 to 4 phrasings or synonyms. Quote a phrase to require it.'),
          doc: docArg,
          sectionId: z.number().int().optional().describe('Only this section and its subsections.'),
          beforeOrd: z.number().int().optional().describe('Only blocks before this reading-order position.'),
          exact: z.boolean().optional().describe('Match a literal substring (formulas, symbols) instead of words.'),
          limit: z.number().int().optional().describe('1 to 12 hits, default 8.'),
        },
        async (args) => text(search(args)),
        { alwaysLoad: true },
      ),
      tool(
        'read',
        'Read whole consecutive blocks from a block or from the start of a section, up to 8000 characters. Ends with <next blockId="..."/> to continue, or <end/>.',
        {
          doc: docArg,
          blockId: z.string().optional().describe('Start at this block (the id in [brackets]).'),
          sectionId: z.number().int().optional().describe('Start at this section and stop at its end.'),
          before: z.number().int().optional().describe('Also include up to 10 blocks before blockId.'),
        },
        async (args) => text(read(args)),
        { alwaysLoad: true },
      ),
      tool(
        'outline',
        'List the sections of the document, or the subsections of one section, with ids, pages, and sizes.',
        {
          doc: docArg,
          sectionId: z.number().int().optional().describe('List the subsections of this section.'),
          depth: z.number().int().optional().describe('Levels to list, 1 to 3, default 2.'),
        },
        async (args) => text(outlineTool(args)),
        { alwaysLoad: true },
      ),
    ],
  })

  return {
    extraOptions: {
      mcpServers: { sources: server },
      allowedTools: SOURCE_TOOL_NAMES,
      maxTurns: TOOL_MAX_TURNS,
      telemetry: () => ({ 'agent.tool_calls': calls, 'agent.tool_chars': chars }),
    },
    observedBlocks,
    getStats: () => ({ calls, chars }),
    handlers: { search, read, outline: outlineTool },
    close: () => {
      if (conn.open) { conn.close() }
    },
  }
}

/**
 * The opening context for a tool-using agent (Path (b)): the outline at depth 2 (depth 1 when
 * longer than 6,000 characters), the top whole-document search hits with one neighbor each up to
 * 12,000 characters, the section already checked (in full or only in part), and the head of the
 * section the question was asked in. The document is named by `alias`, as the tools name it.
 */
export function buildSeedPrompt(
  docId: string,
  query: string,
  { alreadyChecked, focusSectionId, alias = 'd1' }: { alreadyChecked?: CheckedSection; focusSectionId?: number; alias?: string } = {},
): string {
  const title = indexedDoc(docId)?.title ?? ''
  const parts = [`<source doc="${alias}" title="${title}">`]
  const lines = fittedOutline(docId, { depth: 2, maxLines: Number.POSITIVE_INFINITY, maxChars: SEED_OUTLINE_CHARS })
  if (lines.length > 0) { parts.push(`<outline>\n${lines.join('\n')}\n</outline>`) }

  const picked = new Map<number, IndexedBlock>()
  let used = 0
  for (const hit of searchBlocks({ docIds: [docId] }, [query], { limit: SEED_HITS }).hits) {
    for (const block of blocksBetween(docId, hit.ordinal - 1, hit.ordinal + 1)) {
      if (!picked.has(block.ordinal) && used + block.charCount <= SEED_HIT_CHARS) {
        picked.set(block.ordinal, block)
        used += block.charCount
      }
    }
  }
  if (picked.size > 0) {
    const blocks = [...picked.values()].sort((a, b) => a.ordinal - b.ordinal)
    parts.push(`<top_search_hits>\n${renderBlocks(title, blocks)}\n</top_search_hits>`)
  }
  if (alreadyChecked?.full) {
    parts.push(`<already_checked>The section "${alreadyChecked.path}" was already read in full and did not settle it. Look elsewhere.</already_checked>`)
  } else if (alreadyChecked) {
    parts.push(
      `<already_checked>Only part of section "${alreadyChecked.path}" was read in Pass 1 and it did not settle the statement; unread parts of that section or other sections may still address it.</already_checked>`,
    )
  }
  if (focusSectionId !== undefined) {
    const { blocks } = readBlocks(docId, { sectionId: focusSectionId }, { maxChars: SEED_FOCUS_CHARS })
    if (blocks.length > 0) { parts.push(`<asked_in_section>\n${renderBlocks(title, blocks)}\n</asked_in_section>`) }
  }
  parts.push('</source>')
  return parts.join('\n')
}
