import { parse, type HTMLElement } from 'node-html-parser'

// The readable text of a cached Parsoid article, one entry per paragraph or
// list item. The judge reads these and must quote from them; the id is the
// element's Parsoid id, which the reader can scroll to.
export interface Paragraph {
  id: string
  section: string
  text: string
}

// Sections that list sources rather than state facts. Same list the reader folds.
const SKIPPED_SECTIONS = new Set([
  'notes',
  'references',
  'citations',
  'sources',
  'bibliography',
  'further reading',
  'external links',
  'footnotes',
  'works cited',
  'see also',
])

// Containers whose text is not running prose.
const SKIPPED_CONTAINERS = 'table, figure, .navbox, .infobox, .sidebar, .hatnote, .reflist, .mw-references-wrap, .metadata'

export function articleParagraphs(html: string): Paragraph[] {
  const root = parse(html)
  const out: Paragraph[] = []
  for (const el of root.querySelectorAll('p, li')) {
    const id = el.getAttribute('id')
    if (!id || el.closest(SKIPPED_CONTAINERS)) continue
    // A list item that holds a nested list is covered by its own items.
    if (el.tagName === 'LI' && el.querySelector('ul, ol')) continue
    const section = sectionTitle(el)
    if (SKIPPED_SECTIONS.has(section.toLowerCase())) continue
    const text = elementText(el)
    if (text.length < 20) continue
    out.push({ id, section, text })
  }
  return out
}

// Text as a reader sees it, minus citation markers like "[1]". Whitespace collapsed.
export function elementText(el: HTMLElement): string {
  const clone = parse(el.toString())
  for (const ref of clone.querySelectorAll('sup.reference, .mw-ref')) ref.remove()
  return normalize(clone.textContent)
}

export function normalize(s: string): string {
  return s.replace(/\s+/g, ' ').trim()
}

function sectionTitle(el: HTMLElement): string {
  let section = el.closest('section')
  while (section) {
    const heading = section.childNodes.find(
      (n): n is HTMLElement => n instanceof Object && 'tagName' in n && /^H[2-6]$/.test((n as HTMLElement).tagName),
    )
    if (heading) return normalize(heading.textContent)
    section = section.parentNode?.closest('section') ?? null
  }
  return 'Introduction'
}
