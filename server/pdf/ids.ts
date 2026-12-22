import { createHash } from 'node:crypto'
import type { PdfBlockKind, PdfInline } from '../../shared/pdfTypes.ts'

/**
 * What a block's ID hashes: the letters and digits of `text` outside its `math` spans, NFKC-folded
 * and lowercased. Re-wrapping, de-hyphenation, ligatures, punctuation, and recovered LaTeX leave it unchanged.
 */
export function pdfMatchKey(text: string, inline: ReadonlyArray<PdfInline>): string {
  let kept = ''
  let at = 0
  for (const span of inline.toSorted((a, b) => a.start - b.start)) {
    if (span.kind !== 'math') { continue }
    if (span.start > at) { kept += text.slice(at, span.start) }
    at = Math.max(at, span.end)
  }
  kept += text.slice(at)
  return kept.normalize('NFKC').toLowerCase().replaceAll(/[^\p{L}\p{N}]/gu, '')
}

/** The first 12 hex characters of SHA-256 over `parts` joined by U+0000. */
export function digest(parts: ReadonlyArray<string>): string {
  return createHash('sha256').update(parts.join('\u0000')).digest('hex').slice(0, 12)
}

/** Hands back each ID the first time and `<id>-2`, `<id>-3`, ... after that, in the order asked. */
export function createIdDeduper(): (id: string) => string {
  const seen = new Map<string, number>()
  return (id) => {
    const n = (seen.get(id) ?? 0) + 1
    seen.set(id, n)
    return n === 1 ? id : `${id}-${n}`
  }
}

export const ROOT_SECTION_ID = 'ps-root'

export function sectionIdFor(parentId: string, headingKey: string): string {
  return `ps-${digest([parentId, headingKey])}`
}

/** A short key is scoped to its section, so a repeated "Solution." in two sections gets two IDs. */
export function blockIdFor(sectionId: string, kind: PdfBlockKind, key: string, ordinalOfKindInSection: number): string {
  if (key === '') { return `pb-${digest(['pos', sectionId, kind, String(ordinalOfKindInSection)])}` }
  return `pb-${digest(['text', key.length < 24 ? sectionId : '', key])}`
}

export function calloutIdFor(sectionId: string, key: string, ordinalInSection: number): string {
  return `pc-${digest(key === '' ? ['pos', sectionId, String(ordinalInSection)] : ['text', sectionId, key])}`
}

export const PDF_ID_PATTERN = /^(?:ps-root|p[bsc]-[0-9a-f]{12}(?:-(?:[2-9]|[1-9]\d+))?)$/

/** JSON with object keys sorted recursively by UTF-16 code unit and no whitespace. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) =>
    v !== null && typeof v === 'object' && !Array.isArray(v)
      ? Object.fromEntries(Object.entries(v).toSorted(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
      : v,
  )
}

/** SHA-256 (hex) of the canonical JSON of a structured parse: `parseHash`. */
export function canonicalParseHash(parsed: unknown): string {
  return createHash('sha256').update(canonicalJson(parsed)).digest('hex')
}
