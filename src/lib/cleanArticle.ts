import DOMPurify from 'dompurify'

// Navigation boxes, maintenance notices, and other page furniture that
// clutters a single reading column.
const REMOVE = [
  '.sidebar',
  '.navbox',
  '.vertical-navbox',
  '.navbox-styles',
  '.ambox',
  '.metadata',
  '.side-box',
  '.sistersitebox',
  '.shortdescription',
  '.mw-empty-elt',
  '.portalbox',
  '.noprint.portal',
  '[role="navigation"]',
]

// End-of-article sections that are folded instead of shown in full.
const FOLD_SECTIONS = new Set([
  'notes',
  'references',
  'citations',
  'sources',
  'bibliography',
  'further reading',
  'external links',
  'footnotes',
  'works cited',
])

export function cleanArticle(rawHtml: string): string {
  const clean = DOMPurify.sanitize(rawHtml, {
    FORBID_TAGS: ['style', 'link', 'meta', 'script'],
    ADD_TAGS: ['math', 'semantics', 'annotation'],
  })
  const doc = new DOMParser().parseFromString(`<div id="root">${clean}</div>`, 'text/html')
  const root = doc.getElementById('root')!

  root.querySelectorAll(REMOVE.join(',')).forEach((el) => el.remove())

  // Floats don't fit a narrow pane. Fold the infobox into a collapsed block.
  root.querySelectorAll('table.infobox').forEach((table) => {
    const details = doc.createElement('details')
    details.className = 'lg-infobox'
    const summary = doc.createElement('summary')
    summary.textContent = 'Infobox'
    details.append(summary)
    table.replaceWith(details)
    details.append(table)
  })

  root.querySelectorAll('section').forEach((section) => {
    const heading = section.querySelector(':scope > h2')
    const name = heading?.textContent?.trim().toLowerCase()
    if (!heading || !name || !FOLD_SECTIONS.has(name)) return
    const details = doc.createElement('details')
    details.className = 'lg-folded'
    const summary = doc.createElement('summary')
    summary.textContent = heading.textContent!.trim()
    details.append(summary)
    heading.remove()
    while (section.firstChild) details.append(section.firstChild)
    section.append(details)
  })

  // Parsoid sets inline widths and floats on figures; the stylesheet handles layout instead.
  root.querySelectorAll('figure, .thumb, .tmulti').forEach((el) => el.removeAttribute('style'))

  return root.innerHTML
}
