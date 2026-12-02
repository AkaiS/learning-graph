import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { NodeType, parse } from 'node-html-parser'
import type { HTMLElement, Node, TextNode } from 'node-html-parser'
import { normalize } from '../../server/articleText.ts'

const DIR = import.meta.dirname
const CACHE_DIR = join(DIR, 'cache', 'openstax')

export const DEFAULT_BOOK = {
  repo: 'openstax/osbooks-university-physics-bundle',
  branch: 'main',
  collection: 'university-physics-volume-2.collection.xml',
}

export interface OpenStaxBook {
  repo: string
  branch: string
  collection: string
}

export interface OpenStaxTocEntry {
  chapterNumber: number
  chapterTitle: string
  sectionNumber: string // e.g. "5.1" (or "5.0" for chapter intro)
  moduleId: string      // e.g. "m58268"
}

export interface OpenStaxParagraph {
  id: string
  section: string
  text: string
}

export interface OpenStaxSection {
  moduleId: string
  sectionNumber: string
  title: string
  chapterTitle: string
  sourceUrl: string
  paragraphs: Array<OpenStaxParagraph>
}

function rawUrl(book: OpenStaxBook, path: string): string {
  return `https://raw.githubusercontent.com/${book.repo}/${book.branch}/${path}`
}

async function fetchCached(book: OpenStaxBook, relPath: string, refresh = false): Promise<string> {
  const cachePath = join(CACHE_DIR, book.repo.replace('/', '__'), relPath)
  if (!refresh && existsSync(cachePath)) {
    return readFileSync(cachePath, 'utf8')
  }
  const url = rawUrl(book, relPath)
  const res = await fetch(url, { headers: { 'User-Agent': 'learning-graph-eval/0.1' } })
  if (!res.ok) { throw new Error(`OpenStax fetch failed (${res.status}) for ${url}`) }
  const body = await res.text()
  mkdirSync(dirname(cachePath), { recursive: true })
  writeFileSync(cachePath, body, 'utf8')
  return body
}

// Parse a CNXML collection file into chapter/section -> moduleId entries.
export async function loadToc(book: OpenStaxBook = DEFAULT_BOOK, refresh = false): Promise<Array<OpenStaxTocEntry>> {
  const xml = await fetchCached(book, `collections/${book.collection}`, refresh)
  const root = parse(xml)
  const out: Array<OpenStaxTocEntry> = []

  // Leaf subcollections (those with modules directly inside, not unit wrappers) are chapters.
  const subcollections = root.querySelectorAll(String.raw`col\:subcollection, subcollection`)
  let chapterNumber = 0
  for (const ch of subcollections) {
    if (ch.querySelector(String.raw`col\:subcollection, subcollection`)) { continue }
    const titleEl = ch.querySelector(String.raw`:scope > md\:title, :scope > title`)
    const chapterTitle = normalize(titleEl?.textContent ?? '')
    const modules = ch.querySelectorAll(String.raw`col\:module, module`)
    if (modules.length === 0) { continue }
    chapterNumber++
    // In OpenStax collections, the first module of a chapter is the chapter opener (X.0),
    // followed by 1..N numbered sections, then chapter review/key terms.
    modules.forEach((mod, idx) => {
      const moduleId = mod.getAttribute('document')
      if (!moduleId) { return }
      out.push({
        chapterNumber,
        chapterTitle,
        sectionNumber: `${chapterNumber}.${idx}`,
        moduleId,
      })
    })
  }
  return out
}

// Fetch and parse one OpenStax module by section number (e.g. "5.1") or moduleId (e.g. "m58268").
export async function loadSection(
  sectionOrModuleId: string,
  book: OpenStaxBook = DEFAULT_BOOK,
  refresh = false,
): Promise<OpenStaxSection> {
  const toc = await loadToc(book, refresh)
  const entry = toc.find((e) => e.sectionNumber === sectionOrModuleId || e.moduleId === sectionOrModuleId)
  if (!entry) {
    throw new Error(`OpenStax section "${sectionOrModuleId}" not found in ${book.collection}`)
  }
  const relPath = `modules/${entry.moduleId}/index.cnxml`
  const cnxml = await fetchCached(book, relPath, refresh)
  const parsed = parseCnxml(cnxml)
  return {
    moduleId: entry.moduleId,
    sectionNumber: entry.sectionNumber,
    title: parsed.title || entry.chapterTitle,
    chapterTitle: entry.chapterTitle,
    sourceUrl: rawUrl(book, relPath),
    paragraphs: parsed.paragraphs,
  }
}

// Extract readable prose paragraphs from CNXML, skipping worked examples, exercises, and figures.
export interface ParsedCnxml {
  title: string
  paragraphs: Array<OpenStaxParagraph>
}

export function parseCnxml(cnxml: string): ParsedCnxml {
  const root = parse(cnxml)
  const title = normalize(root.querySelector('document > title, title')?.textContent ?? '')
  const content = root.querySelector('content')
  if (!content) { return { title, paragraphs: [] } }

  const paragraphs: Array<OpenStaxParagraph> = []
  let idx = 0

  for (const el of content.querySelectorAll('para, item, equation')) {
    if (el.closest('example, exercise, problem, solution, figure, media, table, footnote')) { continue }
    // Skip interactive/check-your-understanding callout notes.
    const note = el.closest('note')
    if (note) {
      const cls = (note.getAttribute('class') ?? '').toLowerCase()
      if (cls.includes('check-your-understanding') || cls.includes('interactive') || cls.includes('problem-solving')) {
        continue
      }
    }
    if (el.tagName === 'ITEM' && el.querySelector('list')) { continue }
    if (el.tagName === 'EQUATION' && el.closest('para')) { continue }

    const section = sectionHeading(el)
    const text = normalize(cnxmlText(el))
    const minLen = el.tagName === 'EQUATION' ? 3 : 20
    if (text.length < minLen) { continue }
    const id = el.getAttribute('id') || `p${++idx}`
    paragraphs.push({ id, section, text })
  }
  return { title, paragraphs }
}

function sectionHeading(el: HTMLElement): string {
  const sec = el.closest('section')
  const heading = sec?.querySelector(':scope > title')
  return normalize(heading?.textContent ?? '') || 'Introduction'
}

function isText(node: Node): node is TextNode {
  return node.nodeType === NodeType.TEXT_NODE
}

function isElement(node: Node): node is HTMLElement {
  return node.nodeType === NodeType.ELEMENT_NODE
}

// Flatten CNXML inline markup (including MathML) into clean readable text.
function cnxmlText(node: Node): string {
  if (isText(node)) { return node.text }
  if (!isElement(node)) { return '' }
  const tag = node.tagName.toLowerCase()
  if (tag === 'media' || tag === 'image' || tag === 'caption' || tag === 'footnote') { return '' }
  if (tag === 'm:math' || tag === 'math') {
    return ` ${normalize(node.textContent)} `
  }
  return node.childNodes.map(cnxmlText).join('')
}

export function renderOpenStaxSection(s: OpenStaxSection, maxChars = 40_000): string {
  let section = ''
  let total = 0
  const lines: Array<string> = []
  for (const p of s.paragraphs) {
    if ((total += p.text.length) > maxChars) { break }
    if (p.section !== section) {
      section = p.section
      lines.push(`\n## ${section}`)
    }
    lines.push(`[${p.id}] ${p.text}`)
  }
  return `<openstax section="${s.sectionNumber}" title="${s.title}" module="${s.moduleId}">${lines.join('\n')}\n</openstax>`
}

// CLI: npx tsx evals/source-claims/openstax.ts [--list | 5.1] [--refresh]
if (process.argv[1] && import.meta.filename === process.argv[1]) {
  const args = process.argv.slice(2)
  const refresh = args.includes('--refresh')
  const target = args.find((a) => !a.startsWith('--'))
  if (!target || args.includes('--list')) {
    const toc = await loadToc(DEFAULT_BOOK, refresh)
    for (const e of toc) {
      console.log(`${e.sectionNumber.padEnd(6)} ${e.moduleId.padEnd(8)} ${e.chapterTitle}`)
    }
  } else {
    const sec = await loadSection(target, DEFAULT_BOOK, refresh)
    console.log(`${sec.sectionNumber} ${sec.title} (${sec.moduleId}) — ${sec.paragraphs.length} paragraphs`)
    console.log(`Source: ${sec.sourceUrl}\n`)
    console.log(renderOpenStaxSection(sec, 4000))
  }
}
