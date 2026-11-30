// Pure article text-normalization and Parsoid math helpers shared between the
// server (node-html-parser in server/articleText.ts) and the browser reader
// (src/lib/cleanArticle.ts and src/components/ReaderPane.tsx).

// End-of-article sections that list sources rather than prose. Folded in the
// reader and skipped when extracting passages on the server.
export const FOLDED_SECTIONS: ReadonlySet<string> = new Set([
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

// Sections skipped when extracting prose passages on the server. Includes
// everything the reader folds, plus "See also" link lists.
export const SKIPPED_SECTIONS: ReadonlySet<string> = new Set([
  ...FOLDED_SECTIONS,
  'see also',
])

/** Collapse runs of whitespace to single spaces and trim ends. */
export function normalize(s: string): string {
  return s.replaceAll(/\s+/g, ' ').trim()
}

/**
 * Extract normalized LaTeX source from a Parsoid `data-mw` JSON attribute.
 * Parsoid stores `<math>` extensions as `{ name: 'math', body: { extsrc: '<LaTeX>' } }`.
 */
export function parseMathDataMw(raw: string | null | undefined): string | null {
  if (!raw) { return null }
  try {
    const data: unknown = JSON.parse(raw)
    const body =
      typeof data === 'object' && data !== null && 'name' in data && data.name === 'math' && 'body' in data
        ? data.body
        : null
    const src = typeof body === 'object' && body !== null && 'extsrc' in body ? body.extsrc : null
    return typeof src === 'string' && src.trim() ? normalize(src) : null
  } catch {
    return null
  }
}

/** Format a LaTeX formula for plain-text passage extraction and quote matching. */
export function formatMath(latex: string, display: boolean): string {
  return display ? ` \\[${latex}\\] ` : `\\(${latex}\\)`
}

export interface MathElementLike {
  getAttribute(name: string): string | null | undefined
  classList: { contains(token: string): boolean }
}

/** Whether a Parsoid `<math>` element is display (block) math. */
export function isDisplayMathElement(el: MathElementLike): boolean {
  return el.getAttribute('display') === 'block' || el.classList.contains('mwe-math-element-block')
}
