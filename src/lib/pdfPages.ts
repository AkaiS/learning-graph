import type { PdfSourceMeta } from '@/api'

/** "12 pages" for a whole PDF, "p. 3–5 of 12" for a page range of it. */
export function pdfPagesLabel({ totalPages, pageRange }: PdfSourceMeta): string {
  return pageRange.start === 1 && pageRange.end === totalPages
    ? `${totalPages} ${totalPages === 1 ? 'page' : 'pages'}`
    : `p. ${pageRange.start}–${pageRange.end} of ${totalPages}`
}
