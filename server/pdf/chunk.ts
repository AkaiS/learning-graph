import type { PdfPageRange, PdfWarning } from './types.ts'

/** The judge reads at most this many characters of one source (`MAX_ARTICLE_CHARS` in server/judge.ts). */
export const DEFAULT_MAX_CHUNK_CHARS = 60_000

/**
 * Packs contiguous pages into ranges of at most `maxChars` characters each. A page larger
 * than `maxChars` gets a range of its own, and a gap in page numbers always ends a range.
 */
export function planPageRanges(
  pages: ReadonlyArray<{ pageNumber: number; charCount: number }>,
  maxChars: number = DEFAULT_MAX_CHUNK_CHARS,
): Array<PdfPageRange> {
  if (!(maxChars > 0)) { throw new RangeError(`maxChars must be positive, got ${maxChars}`) }
  const ranges: Array<PdfPageRange> = []
  let current: PdfPageRange | null = null
  let chars = 0
  for (const page of pages.toSorted((a, b) => a.pageNumber - b.pageNumber)) {
    if (current && page.pageNumber === current.end + 1 && chars + page.charCount <= maxChars) {
      current.end = page.pageNumber
      chars += page.charCount
      continue
    }
    current = { start: page.pageNumber, end: page.pageNumber }
    chars = page.charCount
    ranges.push(current)
  }
  return ranges
}

export interface ResolvedPageRange {
  pageRange: PdfPageRange
  warning: PdfWarning | null
}

/** Throws a `RangeError` unless `range` is whole pages, 1-based, with `start <= end`. */
export function validatePageRange({ start, end }: PdfPageRange): void {
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start) {
    throw new RangeError(`Page range ${start}-${end} is not a valid 1-based range`)
  }
}

/** Clamps a requested range to the document; a range that misses every page is an error. */
export function resolvePageRange(requested: PdfPageRange | undefined, totalPages: number): ResolvedPageRange {
  if (!Number.isInteger(totalPages) || totalPages < 1) { throw new RangeError('PDF has no pages') }
  const whole = { start: 1, end: totalPages }
  if (!requested) { return { pageRange: whole, warning: null } }
  validatePageRange(requested)
  const { start, end } = requested
  if (start > totalPages) { throw new RangeError(`Page range ${start}-${end} is not within pages 1-${totalPages}`) }
  if (end <= totalPages) { return { pageRange: { start, end }, warning: null } }
  return {
    pageRange: { start, end: totalPages },
    warning: { code: 'truncated_range', message: `Requested pages ${start}-${end}, but the PDF has ${totalPages}; parsed ${start}-${totalPages}.` },
  }
}
