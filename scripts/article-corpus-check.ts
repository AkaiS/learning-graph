/**
 * Checks articleParagraphs against a corpus of saved Wikipedia Parsoid pages.
 *
 *   npm run corpus:articles -- [manifest.json] [--show]
 *
 * The manifest lists `keep` pages (a section whose definition list or concept table must be
 * extracted) and `ignore` pages (tables that must give no paragraph). Every paragraph of
 * every page is also looked up the way the reader does it: element by id, then findTextRange.
 */
import fs from 'node:fs'
import { JSDOM } from 'jsdom'
import { z } from 'zod'
import { parse } from 'node-html-parser'
import type { HTMLElement } from 'node-html-parser'
import { isDisplayMathElement, parseMathDataMw } from '../shared/articleText.ts'
import { findTextRange } from '../shared/textRange.ts'
import { conceptTableRows } from '../server/articleTable.ts'
import { articleParagraphs, elementText, promptText, sectionTitle } from '../server/articleText.ts'
import type { Paragraph } from '../server/articleText.ts'

const Keep = z.object({ title: z.string(), file: z.string(), section: z.string(), subsections: z.optional(z.array(z.string())), kind: z.string() })
const Ignore = z.object({ title: z.string(), file: z.string(), target: z.string(), kind: z.string() })
const Manifest = z.object({ keep: z.array(Keep), ignore: z.array(Ignore) })
type Keep = z.infer<typeof Keep>
type Ignore = z.infer<typeof Ignore>

interface Where { selector?: string; section?: string }
interface Outcome { ok: boolean; lines: Array<string> }

const MAX_ARTICLE_CHARS = 60_000

// Where each `ignore` kind's tables are: by class, or every table of one section.
const IGNORED = new Map<string, Where>(Object.entries({
  'infobox+navbox': { selector: 'table.infobox, table.navbox, table.navbox-vertical' },
  'sidebar+navbox': { selector: 'table.sidebar, table.navbox' },
  'ambox+tree-chart': { selector: 'table.metadata, table.tree-chart' },
  'clade+infobox': { selector: 'table.clade, table.infobox' },
  'infobox+bar-chart': { selector: 'table.infobox, table.bar-chart' },
  'spatial-grid': { section: 'Structure' },
  'numeric-climate-wikitable': { section: 'Climate' },
  'directory-wikitable': { section: 'Paris Centre zone' },
  'chronological-results-wikitable': { section: 'Results' },
}))

// Mirrors src/lib/cleanArticle.ts: what the reader removes or rewrites before it shows a page.
const READER_REMOVES =
  'style, link, meta, script, .sidebar, .navbox, .vertical-navbox, .navbox-styles, .ambox, .metadata, .side-box, .sistersitebox, .shortdescription, .mw-empty-elt, .portalbox, .noprint.portal, [role="navigation"]'

function readerDocument(html: string): Document {
  const doc = new JSDOM(`<!doctype html><body>${html}</body>`).window.document
  doc.querySelectorAll(READER_REMOVES).forEach((el) => el.remove())
  for (const el of doc.querySelectorAll('math')) {
    const about = el.getAttribute('about')
    const holder = !el.hasAttribute('data-mw') && about ? doc.querySelector(`[about="${about}"][data-mw]`) : el
    const latex = parseMathDataMw(holder?.getAttribute('data-mw'))
    if (!latex) { continue }
    const span = doc.createElement('span')
    span.className = 'lg-math'
    span.dataset.latex = latex
    if (isDisplayMathElement(el)) { span.dataset.display = 'block' }
    el.replaceWith(span)
  }
  return doc
}

/** Paragraphs whose text the reader cannot find inside the element their id names. */
function unreadable(html: string, paragraphs: Array<Paragraph>): Array<Paragraph> {
  const doc = readerDocument(html)
  return paragraphs.filter((p) => {
    const el = doc.getElementById(p.id)
    return !el || !findTextRange(el, p.text, () => doc.createRange())
  })
}

function tablesOf(root: HTMLElement, where: Where): Array<HTMLElement> {
  if (where.selector) { return root.querySelectorAll(where.selector) }
  return root.querySelectorAll('table').filter((t) => sectionTitle(t) === where.section && !t.parentNode.closest('table'))
}

function checkKeep(k: Keep, root: HTMLElement, paragraphs: Array<Paragraph>): Outcome {
  const sections = new Set([k.section, ...(k.subsections ?? [])])
  const inSection = paragraphs.filter((p) => sections.has(p.section))
  const lines: Array<string> = []
  let ok = true
  if (k.kind.includes('dl')) {
    const terms = root.querySelectorAll('dt').filter((dt) => sections.has(sectionTitle(dt))).map(elementText)
    const defined = inSection.filter((p) => p.labelled?.length === 1)
    const missing = terms.filter((t) => !defined.some((p) => p.labelled?.[0].label.includes(t)))
    const chars = defined.reduce((n, p) => n + p.text.length, 0)
    ok &&= terms.length > 0 && missing.length === 0
    lines.push(`dl: ${terms.length - missing.length}/${terms.length} <dt> terms have a labelled definition; ${defined.length} definition paragraphs, ${chars} chars${missing.length ? `; missing: ${missing.join(', ')}` : ''}`)
    if (defined[0]) { lines.push(`  e.g. [${defined[0].id}] ${promptText(defined[0]).slice(0, 150)}`) }
  }
  if (k.kind.includes('wikitable')) {
    const tables = root.querySelectorAll('table.wikitable').filter((t) => sectionTitle(t) === k.section)
    const best = tables.map((t) => ({ rows: conceptTableRows(t), body: t.querySelectorAll('tr').filter((tr) => tr.querySelector('td')).length })).sort((a, b) => b.body - a.body)[0]
    const got = best?.rows.length ?? 0
    const listed = best?.rows.filter((r) => inSection.some((p) => p.id === r.id && p.text === r.text)).length ?? 0
    ok &&= !!best && got === best.body && listed === got
    lines.push(`wikitable: ${got}/${best?.body ?? 0} body rows extracted, ${listed} in articleParagraphs, ${best?.rows.reduce((n, r) => n + r.text.length, 0) ?? 0} chars`)
    if (best?.rows[0]) { lines.push(`  e.g. [${best.rows[0].id}] ${promptText({ ...best.rows[0], section: k.section }).slice(0, 220)}`) }
  }
  return { ok, lines }
}

function checkIgnore(g: Ignore, root: HTMLElement, paragraphs: Array<Paragraph>): Outcome {
  const where = IGNORED.get(g.kind)
  if (!where) { return { ok: false, lines: [`no locator for kind ${g.kind}`] } }
  const tables = tablesOf(root, where)
  const rows = tables.reduce((n, t) => n + conceptTableRows(t).length, 0)
  const ids = new Set(tables.flatMap((t) => [t, ...t.querySelectorAll('[id]')]).map((el) => el.getAttribute('id')).filter(Boolean))
  const leaked = paragraphs.filter((p) => ids.has(p.id))
  return {
    ok: tables.length > 0 && rows === 0 && leaked.length === 0,
    lines: [`${tables.length} target tables (${where.selector ?? `section "${where.section}"`}), ${rows} rows extracted, ${leaked.length} paragraphs from inside them`],
  }
}

function main(): void {
  const args = process.argv.slice(2)
  const show = args.includes('--show')
  const manifestPath = args.find((a) => !a.startsWith('--')) ?? '/tmp/wiki_corpus/manifest.json'
  if (!fs.existsSync(manifestPath)) {
    console.error(`No corpus manifest at ${manifestPath}`)
    process.exit(2)
  }
  const manifest = Manifest.parse(JSON.parse(fs.readFileSync(manifestPath, 'utf8')))
  let failed = 0
  const report = (group: string, entry: Keep | Ignore, check: (root: HTMLElement, paragraphs: Array<Paragraph>) => Outcome) => {
    const html = fs.readFileSync(entry.file, 'utf8')
    const paragraphs = articleParagraphs(html)
    const { ok, lines } = check(parse(html), paragraphs)
    const lost = unreadable(html, paragraphs)
    const chars = paragraphs.reduce((n, p) => n + p.text.length, 0)
    const added = paragraphs.filter((p) => p.labelled)
    const pass = ok && lost.length === 0
    if (!pass) { failed++ }
    console.log(`${pass ? 'PASS' : 'FAIL'} ${group} ${entry.title} (${entry.kind})`)
    for (const line of lines) { console.log(`  ${line}`) }
    console.log(`  reader lookup: ${paragraphs.length - lost.length}/${paragraphs.length} paragraphs found by id + findTextRange`)
    console.log(`  size: ${chars} chars in ${paragraphs.length} paragraphs (${added.reduce((n, p) => n + p.text.length, 0)} chars in ${added.length} definition and table-row paragraphs); budget ${MAX_ARTICLE_CHARS}`)
    for (const p of lost.slice(0, 5)) { console.log(`  NOT FOUND [${p.id}] ${p.text.slice(0, 120)}`) }
    if (show) { for (const p of added) { console.log(`    [${p.id}] ${promptText(p).slice(0, 260)}`) } }
  }
  for (const k of manifest.keep) { report('keep  ', k, (root, paragraphs) => checkKeep(k, root, paragraphs)) }
  for (const g of manifest.ignore) { report('ignore', g, (root, paragraphs) => checkIgnore(g, root, paragraphs)) }
  console.log(`\n${manifest.keep.length + manifest.ignore.length - failed}/${manifest.keep.length + manifest.ignore.length} targets pass`)
  process.exit(failed ? 1 : 0)
}

main()
