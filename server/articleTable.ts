import type { HTMLElement } from 'node-html-parser'
import { elementText, hasClass, isElement, nearestId, SKIPPED_BOXES } from './elementText.ts'

/** One cell of a table row as a prompt prints it: `label` is added context, `text` is the cell's own text. */
export interface LabelledText {
  label: string
  text: string
}

export interface TableRow {
  id: string
  text: string
  labelled: Array<LabelledText>
  caption?: string
}

interface Cell {
  el: HTMLElement
  header: boolean
  text: string
  col: number
  width: number
  /** True in the rows a rowspan cell reaches below the row it is written in. */
  carried: boolean
}

interface Row {
  tr: HTMLElement
  cells: Array<Cell>
}

const FURNITURE_CLASSES = [
  'infobox', 'navbox', 'navbox-inner', 'navbox-subgroup', 'navbox-columns-table', 'navbox-vertical', 'vertical-navbox', 'sidebar',
  'metadata', 'ambox', 'mbox', 'tmbox', 'ombox', 'cmbox', 'fmbox', 'side-box', 'sistersitebox', 'portalbox',
  'succession-box', 'noprint', 'clade', 'tree-chart', 'bar-chart', 'chart', 'toccolours', 'multicol', 'col-begin',
]

const PROSE_WORDS = 5
const MIN_PROSE_LOWERCASE_SHARE = 0.4
const MAX_NUMERIC_SHARE = 0.5
const MIN_EXPLAINED_ROWS = 0.5
const MIN_SHARED_VALUE_SHARE = 0.5
const MAX_SPAN = 1000

/**
 * The rows of a table that states concepts, one per `<tr>`, or none for any other table.
 *
 * A table states concepts when most of its rows explain something in words, or when most
 * of its cells repeat values from a small vocabulary (Yes / No / Optional). Number tables,
 * and tables of names or links that neither explain nor repeat, are data to look up.
 * Tables without a header row, tables inside tables, and role="presentation" tables are layout.
 */
export function conceptTableRows(table: HTMLElement): Array<TableRow> {
  if (table.closest(SKIPPED_BOXES) || table.parentNode.closest('table') || table.querySelector('table')) { return [] }
  if (FURNITURE_CLASSES.some((c) => hasClass(table, c))) { return [] }
  if (table.getAttribute('role') === 'presentation') { return [] }
  const rows = grid(table)
  const headerCount = rows.findIndex((r) => r.cells.some((c) => !c.header))
  if (headerCount < 1) { return [] }
  const header = rows.slice(0, headerCount)
  const body = rows.slice(headerCount).filter((r) => r.cells.some((c) => !c.header && !c.carried))
  const width = Math.max(...rows.map((r) => r.cells.reduce((n, c) => Math.max(n, c.col + c.width), 0)))
  if (width < 2 || body.length < 2 || !statesConcepts(body)) { return [] }

  const captionEl = table.childNodes.find((n): n is HTMLElement => isElement(n) && n.tagName === 'CAPTION')
  const caption = captionEl ? elementText(captionEl) || undefined : undefined
  const labels = columnLabels(header, width)
  const out: Array<TableRow> = []
  for (const row of body) {
    const id = nearestId(row.tr)
    let prevHeader = ''
    const labelled = row.cells
      .filter((c) => c.text)
      .map((c) => {
        const headerLabel = labels[c.col] ?? ''
        const shownLabel = headerLabel && headerLabel !== prevHeader ? headerLabel : ''
        prevHeader = headerLabel
        return labelledCell(c, shownLabel)
      })
    const text = labelled.map((c) => c.text).filter(Boolean).join(' ')
    if (id && text) {
      out.push(out.length === 0 && caption ? { id, text, labelled, caption } : { id, text, labelled })
    }
  }
  return out
}

function labelledCell(cell: Cell, label: string): LabelledText {
  const prefix = label ? `${label}: ` : ''
  return cell.carried ? { label: prefix + cell.text, text: '' } : { label: prefix, text: cell.text }
}

function span(el: HTMLElement, attr: string): number {
  const n = Number.parseInt(el.getAttribute(attr) ?? '1', 10)
  return n >= 1 && n <= MAX_SPAN ? n : 1
}

// Places every cell in its column, and repeats a rowspan cell in each later row it reaches.
function grid(table: HTMLElement): Array<Row> {
  const reaching: Array<{ cell: Cell; rows: number } | undefined> = []
  const out: Array<Row> = []
  for (const tr of table.querySelectorAll('tr')) {
    const cells: Array<Cell> = []
    let col = 0
    const carry = () => {
      for (let down = reaching[col]; down; down = reaching[col]) {
        cells.push({ ...down.cell, carried: true })
        col += down.cell.width
      }
    }
    for (const el of tr.childNodes) {
      if (!isElement(el) || (el.tagName !== 'TD' && el.tagName !== 'TH')) { continue }
      carry()
      const cell: Cell = { el, header: el.tagName === 'TH', text: elementText(el), col, width: span(el, 'colspan'), carried: false }
      cells.push(cell)
      const rowspan = span(el, 'rowspan')
      if (rowspan > 1) { reaching[col] = { cell, rows: rowspan } }
      col += cell.width
    }
    while (col < reaching.length) {
      carry()
      col++
    }
    for (let i = 0; i < reaching.length; i++) {
      const down = reaching[i]
      if (down && --down.rows < 1) { reaching[i] = undefined }
    }
    if (cells.length > 0) { out.push({ tr, cells }) }
  }
  return out
}

// A header cell as wide as the table is a title, not a column label.
function columnLabels(header: Array<Row>, width: number): Array<string> {
  const labels: Array<Array<string>> = Array.from({ length: width }, () => [])
  for (const row of header) {
    for (const cell of row.cells) {
      if (!cell.text || cell.carried || cell.width >= width) { continue }
      for (let col = cell.col; col < cell.col + cell.width; col++) { labels[col].push(cell.text) }
    }
  }
  return labels.map((parts) => parts.join(' – '))
}

function isNumeric(text: string): boolean {
  const digits = text.match(/\d/g)?.length ?? 0
  return digits > 0 && digits >= (text.match(/\p{L}/gu)?.length ?? 0)
}

function isProse(text: string): boolean {
  if (isNumeric(text)) { return false }
  const words = text.split(' ').filter((w) => /^\p{L}/u.test(w))
  if (words.length < PROSE_WORDS) { return false }
  return words.filter((w) => /^\p{Ll}/u.test(w)).length / words.length >= MIN_PROSE_LOWERCASE_SHARE
}

function isLinkOnly(cell: Cell): boolean {
  const linked = cell.el
    .querySelectorAll('a')
    .filter((a) => !a.closest('.reference, .mw-ref'))
    .reduce((n, a) => n + elementText(a).replaceAll(' ', '').length, 0)
  return linked / cell.text.replaceAll(' ', '').length > 0.8
}

function valueOf(cell: Cell): string {
  return cell.text.toLowerCase()
}

function statesConcepts(body: Array<Row>): boolean {
  const own = (row: Row) => row.cells.filter((c) => !c.header && !c.carried && c.text)
  const cells = body.flatMap(own)
  if (cells.length === 0) { return false }
  const numeric = cells.filter((c) => isNumeric(c.text)).length
  if (numeric / cells.length >= MAX_NUMERIC_SHARE) { return false }

  const explained = body.filter((row) => own(row).some((c) => isProse(c.text))).length
  if (explained / body.length >= MIN_EXPLAINED_ROWS) { return true }

  const uses = new Map<string, number>()
  for (const c of cells) { uses.set(valueOf(c), (uses.get(valueOf(c)) ?? 0) + 1) }
  const shared = cells.filter((c) => !isNumeric(c.text) && !isProse(c.text) && !isLinkOnly(c) && (uses.get(valueOf(c)) ?? 0) > 1).length
  return shared / cells.length >= MIN_SHARED_VALUE_SHARE
}
