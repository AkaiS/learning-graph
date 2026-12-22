import type { HTMLElement } from 'node-html-parser'
import { elementText, hasClass, isElement, nearestId, SKIPPED_BOXES } from './elementText.ts'

export interface LabelledText {
  label: string
  text: string
  id?: string
}

export interface TableRow {
  id: string
  text: string
  labelled: Array<LabelledText>
  caption?: string
}

/** pdfArticleHtml() keeps a PDF's tables out of the paragraphs a judge reads. */
const PDF_BLOCK_ID = 'pb-'

interface Cell {
  el: HTMLElement
  header: boolean
  text: string
  col: number
  width: number
  carriedByRowspan: boolean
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
const MIN_PHRASES_PER_ROW = 2
const MAX_SPAN = 1000
const ROW_GROUPS = new Set(['THEAD', 'TBODY', 'TFOOT'])

export function conceptTableRows(table: HTMLElement): Array<TableRow> {
  if (table.closest(SKIPPED_BOXES) || table.parentNode.closest('table') || table.querySelector('table')) { return [] }
  if (table.getAttribute('id')?.startsWith(PDF_BLOCK_ID)) { return [] }
  if (FURNITURE_CLASSES.some((c) => hasClass(table, c))) { return [] }
  if (table.getAttribute('role') === 'presentation') { return [] }
  const rows = grid(table)
  const headerCount = rows.findIndex((r) => !isHeaderRow(r))
  if (headerCount < 1) { return [] }
  const header = rows.slice(0, headerCount)
  const body = rows.slice(headerCount).filter((r) => r.cells.some((c) => !c.header && !c.carriedByRowspan))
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
        const headerLabel = cellLabel(labels, c, width)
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

function isHeaderRow(row: Row): boolean {
  return row.cells.some((c) => c.header) && row.cells.every((c) => c.header || isEmptyCorner(c))
}

function isEmptyCorner(cell: Cell): boolean {
  return !cell.text && cell.col === 0
}

function isFullWidth(cell: Cell, tableWidth: number): boolean {
  return cell.width >= tableWidth
}

function cellLabel(labels: Array<string>, cell: Cell, width: number): string {
  if (isFullWidth(cell, width)) { return '' }
  return [...new Set(labels.slice(cell.col, cell.col + cell.width).filter(Boolean))].join(' / ')
}

function labelledCell(cell: Cell, label: string): LabelledText {
  const prefix = label ? `${label}: ` : ''
  if (cell.carriedByRowspan) { return { label: prefix + cell.text, text: '' } }
  const id = cell.el.getAttribute('id')
  return id ? { label: prefix, text: cell.text, id } : { label: prefix, text: cell.text }
}

function colspan(el: HTMLElement): number {
  const n = Number.parseInt(el.getAttribute('colspan') ?? '1', 10)
  return n >= 1 && n <= MAX_SPAN ? n : 1
}

// rowspan="0" reaches the last row of the cell's row group.
function rowspan(el: HTMLElement, rowsLeft: number): number {
  const n = Number.parseInt(el.getAttribute('rowspan') ?? '1', 10)
  if (n === 0) { return rowsLeft }
  return n >= 1 && n <= MAX_SPAN ? Math.min(n, rowsLeft) : 1
}

function rowGroups(table: HTMLElement): Array<Array<HTMLElement>> {
  const groups: Array<Array<HTMLElement>> = []
  let loose: Array<HTMLElement> | null = null
  for (const child of table.childNodes) {
    if (!isElement(child)) { continue }
    if (child.tagName === 'TR') {
      if (!loose) { groups.push(loose = []) }
      loose.push(child)
      continue
    }
    loose = null
    if (ROW_GROUPS.has(child.tagName)) {
      groups.push(child.childNodes.filter((tr): tr is HTMLElement => isElement(tr) && tr.tagName === 'TR'))
    }
  }
  return groups
}

function grid(table: HTMLElement): Array<Row> {
  const out: Array<Row> = []
  for (const group of rowGroups(table)) {
    const reaching: Array<{ cell: Cell; rows: number } | undefined> = []
    for (const [index, tr] of group.entries()) {
      const cells: Array<Cell> = []
      let col = 0
      const carry = () => {
        for (let down = reaching[col]; down; down = reaching[col]) {
          cells.push({ ...down.cell, carriedByRowspan: true })
          col += down.cell.width
        }
      }
      for (const el of tr.childNodes) {
        if (!isElement(el) || (el.tagName !== 'TD' && el.tagName !== 'TH')) { continue }
        carry()
        const cell: Cell = { el, header: el.tagName === 'TH', text: elementText(el), col, width: colspan(el), carriedByRowspan: false }
        cells.push(cell)
        const rows = rowspan(el, group.length - index)
        if (rows > 1) { reaching[col] = { cell, rows } }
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
  }
  return out
}

function columnLabels(header: Array<Row>, width: number): Array<string> {
  const labels: Array<Array<string>> = Array.from({ length: width }, () => [])
  for (const row of header) {
    for (const cell of row.cells) {
      if (!cell.text || cell.carriedByRowspan || isFullWidth(cell, width)) { continue }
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

function isLowercasePhrase(text: string): boolean {
  return /^\p{Ll}/u.test(text) && !isNumeric(text)
}

function explains(cells: Array<Cell>): boolean {
  return cells.some((c) => isProse(c.text) || c.el.querySelector('math'))
    || cells.filter((c) => isLowercasePhrase(c.text)).length >= MIN_PHRASES_PER_ROW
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
  const own = (row: Row) => row.cells.filter((c) => !c.header && !c.carriedByRowspan && c.text)
  const cells = body.flatMap(own)
  if (cells.length === 0) { return false }
  const numeric = cells.filter((c) => isNumeric(c.text)).length
  if (numeric / cells.length >= MAX_NUMERIC_SHARE) { return false }

  const explained = body.filter((row) => explains(own(row))).length
  return explained / body.length >= MIN_EXPLAINED_ROWS || columnsShareValues(cells)
}

function columnsShareValues(cells: Array<Cell>): boolean {
  const values = cells.filter((c) => !isNumeric(c.text) && !isProse(c.text) && !isLinkOnly(c))
  const columns = new Map<string, Set<number>>()
  for (const c of values) { columns.set(valueOf(c), (columns.get(valueOf(c)) ?? new Set()).add(c.col)) }
  const shared = values.filter((c) => (columns.get(valueOf(c))?.size ?? 0) > 1).length
  return shared / cells.length >= MIN_SHARED_VALUE_SHARE
}
