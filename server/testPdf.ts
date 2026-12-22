// A test helper: builds small, valid PDFs whose text layer pdfjs can read.

/** [x, y, fontSize, text]; text must not contain parentheses or backslashes. */
export type TextLine = [number, number, number, string]

/** A minimal valid PDF: one Helvetica font, one content stream per page, and a correct xref table. */
export function buildPdf(pages: Array<Array<TextLine>>, { title, mediaBox = [0, 0, 612, 792] }: { title?: string; mediaBox?: Array<number> } = {}): Uint8Array {
  const objects = ['<< /Type /Catalog /Pages 2 0 R >>', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>']
  const kids: Array<string> = []
  for (const lines of pages) {
    const content = lines.map(([x, y, size, text]) => `BT /F1 ${size} Tf ${x} ${y} Td (${text}) Tj ET`).join('\n')
    const contentId = objects.length + 1
    objects.push(
      `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
      `<< /Type /Page /Parent 2 0 R /MediaBox [${mediaBox.join(' ')}] /Contents ${contentId} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`,
    )
    kids.push(`${contentId + 1} 0 R`)
  }
  objects[1] = `<< /Type /Pages /Kids [${kids.join(' ')}] /Count ${kids.length} >>`
  if (title) { objects.push(`<< /Title (${title}) >>`) }

  let out = '%PDF-1.4\n'
  const offsets: Array<number> = []
  objects.forEach((body, i) => {
    offsets.push(out.length)
    out += `${i + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = out.length
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`
  out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')
  const info = title ? ` /Info ${objects.length} 0 R` : ''
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${info} >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(out)
}
