import DOMPurify from 'dompurify'
import katex from 'katex'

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
    // about links a template's formula to the wrapper that holds its LaTeX (renderMath).
    ADD_ATTR: ['about'],
  })
  const doc = new DOMParser().parseFromString(`<div id="root">${clean}</div>`, 'text/html')
  const root = doc.getElementById('root')
  // The template above always contains #root.
  if (!root) { return clean }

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
    if (!heading || !name || !FOLD_SECTIONS.has(name)) { return }
    const details = doc.createElement('details')
    details.className = 'lg-folded'
    const summary = doc.createElement('summary')
    summary.textContent = heading.textContent.trim()
    details.append(summary)
    heading.remove()
    while (section.firstChild) { details.append(section.firstChild) }
    section.append(details)
  })

  // Parsoid sets inline widths and floats on figures; the stylesheet handles layout instead.
  root.querySelectorAll('figure, .thumb, .tmulti').forEach((el) => el.removeAttribute('style'))

  renderMath(root)

  return root.innerHTML
}

// Parsoid gives each formula as MathML plus its LaTeX source in data-mw. Render
// the LaTeX with KaTeX. The span keeps the source in data-latex so the reader
// can match judge quotes, which carry math as \( ... \) or \[ ... \]
// (server/articleText.ts).
function renderMath(root: HTMLElement) {
  root.querySelectorAll('math').forEach((el) => {
    const latex = mathSource(el)
    if (!latex) { return }
    const display = el.getAttribute('display') === 'block' || el.classList.contains('mwe-math-element-block')
    const span = el.ownerDocument.createElement('span')
    span.className = display ? 'lg-math lg-math-display' : 'lg-math'
    span.dataset.latex = latex
    if (display) { span.dataset.display = 'block' }
    if (el.id) { span.id = el.id }
    try {
      span.innerHTML = katex.renderToString(latex, { displayMode: display, throwOnError: true })
      el.replaceWith(span)
    } catch {
      // KaTeX rejects some LaTeX that MediaWiki accepts (e.g. \hat\mathbf{r}). Keep the MathML.
      el.replaceWith(span)
      span.append(el)
    }
  })
}

// LaTeX from data-mw, on the formula or, inside a template, on a wrapper with the same about id.
function mathSource(el: Element): string | null {
  const about = el.getAttribute('about')
  const holder =
    !el.hasAttribute('data-mw') && about
      ? el.ownerDocument.querySelector(`[about="${CSS.escape(about)}"][data-mw]`)
      : el
  try {
    const data: unknown = JSON.parse(holder?.getAttribute('data-mw') ?? '')
    const src = isMathData(data) ? data.body?.extsrc : null
    return typeof src === 'string' && src.trim() ? src.replaceAll(/\s+/g, ' ').trim() : null
  } catch {
    return null
  }
}

// data-mw of a <math> extension: { name: 'math', body: { extsrc: '<LaTeX>' } }.
function isMathData(data: unknown): data is { name: 'math'; body?: { extsrc?: unknown } } {
  return typeof data === 'object' && data !== null && 'name' in data && data.name === 'math'
}
