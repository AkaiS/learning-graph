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

export const SKIPPED_SECTIONS: ReadonlySet<string> = new Set([
  ...FOLDED_SECTIONS,
  'see also',
])

export function normalize(s: string): string {
  return s.replaceAll(/\s+/g, ' ').trim()
}

/**
 * Parsed PDFs store each formula's LaTeX directly in `<math data-latex="...">`.
 */
export function parseMathDataLatex(raw: string | null | undefined): string | null {
  return normalize(raw ?? '') || null
}

/**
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

export function formatMath(latex: string, display: boolean): string {
  return display ? ` \\[${latex}\\] ` : `\\(${latex}\\)`
}

export interface MathElementLike {
  getAttribute(name: string): string | null | undefined
  classList: { contains(token: string): boolean }
}

export function isDisplayMathElement(el: MathElementLike): boolean {
  return el.getAttribute('display') === 'block' || el.classList.contains('mwe-math-element-block')
}
