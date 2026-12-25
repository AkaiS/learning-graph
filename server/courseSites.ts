import { normalize } from '../shared/articleText.ts'
import type { CoursePlace } from '../shared/types.ts'
import { takeKeyTerms } from './keyTerms.ts'
import type { KeyTerm } from './keyTerms.ts'
import { ancestorsOf, holdsProse, isProse, isWithin, removeRuns, textRuns, titleCased } from './pageText.ts'
import type { TextRun } from './pageText.ts'

export interface CoursePage {
  place: CoursePlace
  keyTerms: Array<KeyTerm>
}

interface CourseSite {
  host: RegExp
  read: (doc: Document, url: URL) => CoursePage
}

const COURSE_SITES: Array<CourseSite> = [{ host: /(^|\.)nasm\.org$/, read: readNasmPage }]

/**
 * Reads a page of a known course site, or returns null for any other host. What it reads outside
 * the lesson text (the chapter and lesson bar, the page selector, glossary cards) leaves `doc`.
 */
export function readCoursePage(doc: Document, pageUrl: string): CoursePage | null {
  const url = new URL(pageUrl)
  return COURSE_SITES.find((site) => site.host.test(url.hostname))?.read(doc, url) ?? null
}

/** NASM's class names are unknown, so this reads visible text and ARIA only. */
function readNasmPage(doc: Document, url: URL): CoursePage {
  const keyTerms = takeKeyTerms(doc)
  for (const el of doc.querySelectorAll('[hidden]')) { el.remove() }
  const course = normalize(doc.title)
  const { chapter, lesson } = takeUnits(doc)
  const page = takeSelectedPage(doc) ?? pageInPath(url)
  const pageTitle = titleCased(contentHeading(doc, [course, chapter?.title, lesson?.title]))
  return { place: { course, chapter, lesson, page, pageTitle }, keyTerms }
}

type UnitKind = 'chapter' | 'lesson'

interface UnitLabel {
  kind: UnitKind
  number: number
  title: string
  runs: Array<TextRun>
}

const UNIT = /^(chapter|lesson)\s+(\d{1,3})(?:\s*[|:·•–—-]\s*(.*))?$/i
const SEPARATOR = /^[|:·•–—-]+$/

function unitLabels(runs: Array<TextRun>): Array<UnitLabel> {
  const starts = runs.flatMap((run, i) => {
    const split = /^(chapter|lesson)$/i.test(run.text) && i + 1 < runs.length
    const match = UNIT.exec(split ? `${run.text} ${runs[i + 1].text}` : run.text)
    return match ? [{ i, length: split ? 2 : 1, kind: match[1].toLowerCase() === 'chapter' ? 'chapter' as const : 'lesson' as const, number: Number(match[2]), title: match[3] ?? '' }] : []
  })
  return starts.map(({ i, length, kind, number, title }, k) => {
    const own = runs.slice(i, i + length)
    if (title) { return { kind, number, title: titleCased(title), runs: own } }
    const following = runs.slice(i + length, starts[k + 1]?.i)
    const name = nameAfter(runs[i + length - 1], following)
    return { kind, number, title: titleCased(name?.text ?? ''), runs: name ? [...own, ...following.slice(0, following.indexOf(name) + 1)] : own }
  })
}

/** The first text after a bare "LESSON 4", unless reaching it means leaving the bar for the lesson text. */
function nameAfter(label: TextRun, following: Array<TextRun>): TextRun | null {
  const name = following.find((run) => !SEPARATOR.test(run.text))
  if (!name) { return null }
  for (const el of ancestorsOf(label)) {
    if (holdsProse(el)) { return null }
    if (el.contains(name.node)) { return name }
  }
  return null
}

/** A table of contents also lists chapters and lessons. The bar is the only place that shows one of each. */
function inBar(label: UnitLabel, labels: Array<UnitLabel>): boolean {
  for (const el of ancestorsOf(label.runs[0])) {
    const inside = labels.filter((other) => el.contains(other.runs[0].node))
    if (inside.length > 1) { return inside.length === 2 && inside[0].kind !== inside[1].kind }
  }
  return false
}

const same = (a: UnitLabel, b: UnitLabel) => a.number === b.number && a.title === b.title

const unitOf = (label?: UnitLabel) => (label ? { number: label.number, title: label.title } : null)

function takeUnits(doc: Document): Pick<CoursePlace, UnitKind> {
  const labels = unitLabels(textRuns(doc.body))
  const read = (kind: UnitKind) => {
    const own = labels.filter((label) => label.kind === kind)
    const candidates = own.every((label) => same(label, own[0])) ? own : own.filter((label) => inBar(label, labels))
    return candidates.every((label) => same(label, candidates[0])) ? candidates : []
  }
  const [chapters, lessons] = [read('chapter'), read('lesson')]
  removeRuns([...chapters, ...lessons].flatMap((label) => label.runs))
  return { chapter: unitOf(chapters[0]), lesson: unitOf(lessons[0]) }
}

const CURRENT = '[aria-current]:not([aria-current="false"]), [aria-selected="true"], [aria-pressed="true"], [aria-checked="true"]'
const PAGE_CONTROL = 'a[href], button, [role="button"], [role="link"], [role="tab"]'
const SELECTOR_WORD = /^(page|pages|current page|go to page|previous|prev|next|of|…|\.{3}|[‹›«»<>←→|]+)$/i

function takeSelectedPage(doc: Document): number | null {
  const all = textRuns(doc.body)
  const runs = all.filter((run) => !SELECTOR_WORD.test(run.text))
  const groups: Array<Array<TextRun>> = []
  for (const [i, run] of runs.entries()) {
    if (!/^\d{1,3}$/.test(run.text) || isWithin(run, 'table')) { continue }
    const group = groups.at(-1)
    if (group && group.at(-1) === runs[i - 1] && Number(run.text) > Number(runs[i - 1].text)) { group.push(run) }
    else { groups.push([run]) }
  }
  const selectors = groups.filter((group) => {
    const last = all.findLastIndex((run) => group.includes(run))
    const after = all.slice(last + 1)
    return (group.length > 1 || isCurrent(group[0], group)) && (group.some((run) => isWithin(run, `nav, footer, ${PAGE_CONTROL}`)) || !after.some((run) => isProse(run.text)))
  })
  const selector = selectors.findLast((group) => currentOf(group)) ?? selectors.at(-1)
  if (!selector) { return null }
  const current = currentOf(selector)
  const page = current ? Number(current.text) : null
  removeSelector(selector)
  return page
}

const isCurrent = (run: TextRun, group: Array<TextRun>) => {
  const marked = run.node.parentElement?.closest(CURRENT)
  return Boolean(marked) && group.every((other) => other === run || !marked?.contains(other.node))
}

/** The number marked current, or the only one that is not a link or button when the others are. */
function currentOf(group: Array<TextRun>): TextRun | null {
  const marked = group.filter((run) => isCurrent(run, group))
  const candidates = marked.length > 0 ? marked : group.filter((run) => !isWithin(run, PAGE_CONTROL))
  return candidates.length === 1 ? candidates[0] : null
}

function removeSelector(group: Array<TextRun>) {
  let widest: Element | null = null
  for (const el of ancestorsOf(group[0])) {
    if (el.tagName === 'BODY' || textRuns(el).some((run) => !group.some((own) => own.node === run.node) && !SELECTOR_WORD.test(run.text))) { break }
    widest = el
  }
  if (widest) { widest.remove() }
  removeRuns(group)
}

function pageInPath(url: URL): number | null {
  const match = /\/p\/(\d{1,4})(?:\/|$)/.exec(url.pathname)
  return match ? Number(match[1]) : null
}

const OUTSIDE_LESSON = 'nav, aside, footer, dialog, [role="navigation"], [role="complementary"], [role="contentinfo"], [role="banner"], [role="dialog"]'

function contentHeading(doc: Document, shownElsewhere: Array<string | undefined>): string {
  const headings = [...doc.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')].flatMap((el) => {
    const inPageHeader = el.closest('header') && !el.closest('main, article')
    const text = normalize(el.textContent ?? '')
    return text && !inPageHeader && !el.closest(OUTSIDE_LESSON) ? [text] : []
  })
  const others = new Set(shownElsewhere.map((text) => text?.toLowerCase()))
  return headings.find((text) => !others.has(text.toLowerCase())) ?? headings[0] ?? ''
}
