// The variant with no index: the same judge, prompt, answer checks, and tool budgets as the app's
// second pass, but its two tools only search and read one text file of the book. The tools take
// no path, so the agent can open nothing else.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { createSdkMcpServer, tool } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { JUDGE_MODEL, JUDGE_SCHEMA, judgePrompt, SYSTEM_PROMPT } from '../../server/judge.ts'
import type { AgentExtraOptions, askAgent } from '../../server/judge.ts'
import { BUDGET_USED, indexedPassage, TOOL_BUDGET_CALLS, TOOL_MAX_TURNS, TOOL_RESULT_CHARS } from '../../server/sourceIndex.ts'
import type { SourcePassage, Verdict } from '../../shared/types.ts'
import type { Book } from './book.ts'

/** TOOL_BUDGET_CHARS and HIT_CHARS in server/sourceIndex/mcpTools.ts, which sourceIndex.ts does not export. */
const BUDGET_CHARS = 60_000
const HIT_CHARS = 1200

const BOOK_FILE_PROMPT = `The source is too long to give you whole. It is one text file, book.txt, and two read-only tools open it: grep finds the lines that match a pattern, and read returns consecutive lines. A line that starts with "## " is a section heading. Every other line is one paragraph and starts with its block id in [brackets], and those are the paragraph ids your passages name. Quote only from lines you saw in a tool result. Stop calling tools once you can answer, and when a tool says the budget is used, answer from what you have read.`

export interface BookFile {
  path: string
  title: string
  docId: string
  lines: number
  /** First and last line of each section, 1-based, by source_sections.id. */
  sections: Map<number, { heading: string; from: number; to: number }>
}

/** Writes the book's blocks in reading order, one per line, under a line for each section. */
export function writeBookFile(book: Pick<Book, 'blocks' | 'docId' | 'title'>, path: string): BookFile {
  const lines: Array<string> = []
  const sections: BookFile['sections'] = new Map()
  let sectionId: number | null = null
  for (const block of book.blocks) {
    if (block.sectionId !== sectionId) {
      sectionId = block.sectionId
      lines.push(`## ${block.heading} (p. ${block.page})`)
      if (!sections.has(sectionId)) { sections.set(sectionId, { heading: block.heading, from: lines.length, to: lines.length }) }
    }
    lines.push(`[${block.id}] ${block.text}`)
    const section = sections.get(sectionId)
    if (section) { section.to = lines.length }
  }
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, lines.join('\n'))
  return { path, title: book.title, docId: book.docId, lines: lines.length, sections }
}

const text = (body: string) => ({ content: [{ type: 'text' as const, text: body }] })
const clamp = (value: number | undefined, min: number, max: number, fallback: number) => Math.min(max, Math.max(min, Math.trunc(value ?? fallback)))

/** A line cut to HIT_CHARS around the match, with its block id kept. */
function excerpt(line: string, at: number): string {
  if (line.length <= HIT_CHARS) { return line }
  const from = Math.max(0, at - HIT_CHARS / 2)
  const id = from === 0 ? '' : `${/^\[[^\]]+\]/u.exec(line)?.[0] ?? ''} ...`
  return `${id}${line.slice(from, from + HIT_CHARS)}... [cut; read this line for the rest]`
}

/** The leading entries that fit in `cap` characters. */
function fitted(entries: Array<string>, cap: number): Array<string> {
  let used = 0
  return entries.filter((entry) => (used += entry.length + 1) <= cap)
}

export interface BookTools {
  extraOptions: AgentExtraOptions
  grep: (args: { pattern: string; limit?: number }) => string
  read: (args: { line: number; lines?: number }) => string
}

export function createBookTools(file: Pick<BookFile, 'path'>): BookTools {
  const lines = readFileSync(file.path, 'utf8').split('\n')
  let calls = 0
  let chars = 0

  function metered(body: (cap: number) => string): string {
    if (calls >= TOOL_BUDGET_CALLS || chars >= BUDGET_CHARS) { return BUDGET_USED }
    calls++
    const left = `budget_left="calls=${TOOL_BUDGET_CALLS - calls} chars=${BUDGET_CHARS - chars}"`
    const result = `${body(Math.min(TOOL_RESULT_CHARS, BUDGET_CHARS - chars) - left.length - 60)}\n<budget ${left}/>`
    chars += result.length
    return result
  }

  const grep: BookTools['grep'] = ({ pattern, limit }) =>
    metered((cap) => {
      let regex: RegExp
      try {
        regex = new RegExp(pattern, 'iu')
      } catch (error) {
        return error instanceof Error ? error.message : 'Bad pattern'
      }
      const hits = lines.flatMap((line, i) => {
        const at = line.search(regex)
        return at === -1 ? [] : [`${i + 1}: ${excerpt(line, at)}`]
      })
      const kept = fitted(hits.slice(0, clamp(limit, 1, 100, 10)), cap)
      return [`<grep matches="${hits.length}" shown="${kept.length}">`, ...kept, '</grep>'].join('\n')
    })

  const read: BookTools['read'] = ({ line, lines: count }) =>
    metered((cap) => {
      const from = clamp(line, 1, lines.length, 1)
      const wanted = lines.slice(from - 1, from - 1 + clamp(count, 1, 200, 20)).map((l, i) => `${from + i}: ${l}`)
      const kept = fitted(wanted, cap)
      // One line longer than a whole result still has to be readable.
      const shown = kept.length > 0 ? kept : [`${wanted[0].slice(0, cap - 20)}... [cut]`]
      return [`<read from="${from}" to="${from + shown.length - 1}" of="${lines.length}">`, ...shown, '</read>'].join('\n')
    })

  const server = createSdkMcpServer({
    name: 'book',
    version: '1.0.0',
    alwaysLoad: true,
    tools: [
      tool(
        'grep',
        'Find the lines of book.txt that match a case-insensitive regular expression, in book order, with line numbers. A long line is cut to 1200 characters around the match.',
        {
          pattern: z.string().min(1).describe('A JavaScript regular expression, such as "skin depth|penetrat".'),
          limit: z.number().int().optional().describe('1 to 100 lines, default 10.'),
        },
        async (args) => text(grep(args)),
        { alwaysLoad: true },
      ),
      tool(
        'read',
        'Read whole consecutive lines of book.txt, up to 8000 characters.',
        {
          line: z.number().int().describe('The first line to read, counted from 1.'),
          lines: z.number().int().optional().describe('1 to 200 lines, default 20.'),
        },
        async (args) => text(read(args)),
        { alwaysLoad: true },
      ),
    ],
  })
  return {
    extraOptions: { mcpServers: { book: server }, allowedTools: ['mcp__book__grep', 'mcp__book__read'], maxTurns: TOOL_MAX_TURNS },
    grep,
    read,
  }
}

/** judgeWithSourceTools in server/pdfJudge.ts, with the file tools in place of the index tools and seed. */
export async function judgeWithBookFile(
  statement: string,
  context: string,
  file: BookFile,
  sectionId: number | null,
  ask: typeof askAgent,
): Promise<{ verdict: Verdict; sourcePassages: Array<SourcePassage> }> {
  const section = sectionId === null ? undefined : file.sections.get(sectionId)
  const reading = section ? `\nThe learner was reading the section "${section.heading}", lines ${section.from} to ${section.to}.` : ''
  const prompt = `${judgePrompt(statement, context, [])}<source file="book.txt" title="${file.title}" lines="${file.lines}">${reading}\n</source>`
  let feedback = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    const raw = await ask(`${SYSTEM_PROMPT}\n\n${BOOK_FILE_PROMPT}`, JUDGE_SCHEMA, prompt + feedback, JUDGE_MODEL, createBookTools(file).extraOptions)
    const checked = raw.passages.map((p) => ({ p, hit: indexedPassage(file.docId, p.paragraphId, p.quote) }))
    const valid = checked.flatMap(({ hit }) => hit ?? [])
    if (valid.length > 0 || raw.verdict === 'not_addressed') { return { verdict: raw.verdict, sourcePassages: valid } }
    feedback = `\n\nYour previous answer's passages were not found verbatim in the source:\n${checked
      .map(({ p }) => `- [${p.paragraphId}] ${p.quote}`)
      .join('\n')}\nCopy the text exactly from one block you read.`
  }
  throw new Error('The judge did not return a passage that matches the article text')
}
