/** A positioned piece of text, in PDF units, with `x` measured from the page's left edge. */
export interface TextRun {
  x: number
  /** Baseline, from the bottom of the page. */
  y: number
  width: number
  height: number
}

/** One part of a page that reads top to bottom: a column, or full-width rows such as a title. */
export interface PageBand<R extends TextRun> {
  kind: 'full' | 'column'
  runs: Array<R>
}

/** Where the gutter may sit, as shares of the page width. */
const GUTTER_MIN = 0.42
const GUTTER_MAX = 0.58
const GUTTER_STEP = 0.005
/** A gap narrower than this share of the text height is a word space, not a gutter. */
const MIN_GUTTER_HEIGHTS = 0.7
/** Each side of the gutter needs this many rows, each with text at least this share of the page wide. */
const MIN_COLUMN_ROWS = 6
const MIN_COLUMN_TEXT_WIDTH = 0.25
/** Each side also needs at least this many rows for every row that crosses the gutter. */
const MIN_ROWS_PER_CROSSING = 0.5

/** Groups runs that share a baseline. `runs` go from the top of the page down. */
export function groupRows<R extends TextRun>(runs: ReadonlyArray<R>): Array<Array<R>> {
  const rows: Array<Array<R>> = []
  for (const run of runs) {
    const row = rows.at(-1)
    const tolerance = row ? Math.max(1, 0.5 * Math.min(row[0].height, run.height)) : 0
    if (row && Math.abs(row[0].y - run.y) <= tolerance) { row.push(run) }
    else { rows.push([run]) }
  }
  return rows
}

/**
 * Cuts a two-column page at its gutter and returns its bands in reading order. Rows that cross
 * the gutter stay whole, and the columns between two such rows read left, then right. A page
 * without a gutter comes back as one full-width band.
 */
export function splitColumns<R extends TextRun>(runs: ReadonlyArray<R>, pageWidth: number): Array<PageBand<R>> {
  const rows = groupRows(runs)
  const gutter = findGutter(rows, pageWidth)
  if (gutter === null) { return [{ kind: 'full', runs: [...runs] }] }

  const bands: Array<PageBand<R>> = []
  let full: Array<R> = []
  let left: Array<R> = []
  let right: Array<R> = []
  const flush = () => {
    if (full.length) { bands.push({ kind: 'full', runs: full }) }
    if (left.length) { bands.push({ kind: 'column', runs: left }) }
    if (right.length) { bands.push({ kind: 'column', runs: right }) }
    full = []
    left = []
    right = []
  }
  for (const row of rows) {
    const crosses = crossesGutter(row, gutter)
    if (crosses ? left.length + right.length > 0 : full.length > 0) { flush() }
    if (crosses) { full.push(...row) }
    else { for (const run of row) { (isLeftOf(run, gutter) ? left : right).push(run) } }
  }
  flush()
  return bands
}

/** The x that the fewest rows cross, nearest the middle on a tie, or null when the text beside it is not two columns. */
function findGutter<R extends TextRun>(rows: ReadonlyArray<Array<R>>, pageWidth: number): number | null {
  const steps = Math.round((GUTTER_MAX - GUTTER_MIN) / GUTTER_STEP)
  const candidates = Array.from({ length: steps + 1 }, (_, i) => {
    const x = (GUTTER_MIN + i * GUTTER_STEP) * pageWidth
    return { x, crossings: rows.filter((row) => crossesGutter(row, x)).length }
  })
  const offCenter = (x: number) => Math.abs(x - pageWidth / 2)
  const [{ x, crossings }] = candidates.toSorted((a, b) => a.crossings - b.crossings || offCenter(a.x) - offCenter(b.x))

  const open = rows.filter((row) => !crossesGutter(row, x))
  const columnRows = (onSide: (run: R) => boolean) =>
    open.filter((row) => row.filter(onSide).reduce((sum, run) => sum + run.width, 0) > MIN_COLUMN_TEXT_WIDTH * pageWidth).length
  const fewest = Math.min(columnRows((run) => isLeftOf(run, x)), columnRows((run) => !isLeftOf(run, x)))
  return fewest >= Math.max(MIN_COLUMN_ROWS, MIN_ROWS_PER_CROSSING * crossings) ? x : null
}

/** Whether a run covers `x`, or the gap around `x` is only a word space. */
function crossesGutter(row: ReadonlyArray<TextRun>, x: number): boolean {
  if (row.some((run) => run.x < x - 1 && run.x + run.width > x + 1)) { return true }
  const leftEnd = Math.max(...row.flatMap((run) => (isLeftOf(run, x) ? [run.x + run.width] : [])))
  const rightStart = Math.min(...row.flatMap((run) => (isLeftOf(run, x) ? [] : [run.x])))
  return rightStart - leftEnd < MIN_GUTTER_HEIGHTS * row[0].height
}

/** Judged by the middle of the run, because a column's text may start a fraction of a point inside the gutter. */
function isLeftOf(run: TextRun, x: number): boolean {
  return run.x + run.width / 2 < x
}
