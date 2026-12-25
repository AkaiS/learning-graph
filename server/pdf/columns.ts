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
/** A document has a usual gutter when at least this share of its pages with text have one. */
const MIN_GUTTER_PAGES = 0.5
/** At the document's usual gutter, each side needs only this many rows, with no row between them that crosses it. */
const MIN_COLUMN_ROWS_AT_USUAL_GUTTER = 3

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
 * Cuts each two-column page of a document at its gutter and returns the pages' bands in reading
 * order. A page where a large figure leaves too little text to find a gutter is cut at the
 * document's usual one. A page without a gutter comes back as one full-width band.
 */
export function splitColumns<R extends TextRun>(pages: ReadonlyArray<{ runs: ReadonlyArray<R>; width: number }>): Array<Array<PageBand<R>>> {
  const found = pages.map(({ runs, width }) => {
    const rows = groupRows(runs)
    return { rows, width, gutter: findGutter(rows, width) }
  })
  const shares = found.flatMap(({ gutter, width }) => (gutter === null ? [] : [gutter / width])).toSorted((a, b) => a - b)
  const withText = found.filter(({ rows }) => rows.length > 0).length
  const usual = shares.length > 0 && shares.length >= MIN_GUTTER_PAGES * withText ? shares[Math.floor(shares.length / 2)] : null

  return found.map(({ rows, width, gutter }) => {
    if (gutter !== null) { return cutAt(rows, gutter, width, 0) }
    if (usual !== null) { return cutAt(rows, usual * width, width, MIN_COLUMN_ROWS_AT_USUAL_GUTTER) }
    return [{ kind: 'full', runs: rows.flat() }]
  })
}

/**
 * Rows that cross the gutter stay whole, and the columns between two such rows read left, then
 * right. Rows between two crossing rows also stay whole when either side has fewer than `minRows`
 * rows of substantial text.
 */
function cutAt<R extends TextRun>(rows: ReadonlyArray<Array<R>>, gutter: number, pageWidth: number, minRows: number): Array<PageBand<R>> {
  const stretches: Array<{ crosses: boolean; rows: Array<Array<R>> }> = []
  for (const row of rows) {
    const crosses = crossesGutter(row, gutter)
    const last = stretches.at(-1)
    if (last?.crosses === crosses) { last.rows.push(row) }
    else { stretches.push({ crosses, rows: [row] }) }
  }

  const bands: Array<PageBand<R>> = []
  for (const stretch of stretches) {
    const runs = stretch.rows.flat()
    if (stretch.crosses || fewestColumnRows(stretch.rows, gutter, pageWidth) < minRows) {
      const last = bands.at(-1)
      if (last?.kind === 'full') { last.runs.push(...runs) }
      else { bands.push({ kind: 'full', runs }) }
      continue
    }
    const left = runs.filter((run) => isLeftOf(run, gutter))
    const right = runs.filter((run) => !isLeftOf(run, gutter))
    for (const side of [left, right]) { if (side.length > 0) { bands.push({ kind: 'column', runs: side }) } }
  }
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
  return fewestColumnRows(rows, x, pageWidth) >= Math.max(MIN_COLUMN_ROWS, MIN_ROWS_PER_CROSSING * crossings) ? x : null
}

/** How many rows of substantial text the side of `x` with fewer of them has, not counting rows that cross `x`. */
function fewestColumnRows<R extends TextRun>(rows: ReadonlyArray<Array<R>>, x: number, pageWidth: number): number {
  const open = rows.filter((row) => !crossesGutter(row, x))
  const columnRows = (onSide: (run: R) => boolean) =>
    open.filter((row) => row.filter(onSide).reduce((sum, run) => sum + run.width, 0) > MIN_COLUMN_TEXT_WIDTH * pageWidth).length
  return Math.min(columnRows((run) => isLeftOf(run, x)), columnRows((run) => !isLeftOf(run, x)))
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
