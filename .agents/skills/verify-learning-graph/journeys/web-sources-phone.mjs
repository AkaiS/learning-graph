import { articleOption, expect, loadRun, session } from '../scripts/lib.mjs'
import { graph } from '../scripts/graph.mjs'
import { ARTICLE_TITLE, QUOTES, startFixture, stubNoteJudge } from '../scripts/webFixture.mjs'

const EXISTING = 'Qzxv harness checks'
const CUSTOM = 'Qzxv golden set runner'
const NOTE = 'Catching failures in the harness means users never have to report them.'
const run = loadRun(process.argv[2])
const fixture = await startFixture(run)
const s = await session(run, 'web-sources-phone', { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true })
const { page, step } = s
const g = graph(page)
const nav = page.getByRole('navigation', { name: 'Screens' })
let ok = false

const verifiedPaint = () =>
  page.evaluate(() => ({
    ranges: CSS.highlights.get('lg-verified')?.size ?? 0,
    blocks: document.querySelectorAll('article [data-lg-verified="true"]').length,
  }))

try {
  step(`arrange through the API: the concept "${EXISTING}" with no Wikipedia article`)
  const existing = await s.arrange('POST', '/nodes', { term: EXISTING, x: 0, y: 0, articleTitle: null, autoResolveWikipedia: false })
  const judge = await stubNoteJudge(page.context(), run, step)
  judge.quotes = [QUOTES[1]]

  step(`paste the fixture URL ${fixture.url} into the Read screen's search and open its preview`)
  await page.goto(`${run.WEB_URL}/#read`)
  const search = page.getByPlaceholder('Search Wikipedia or paste a link')
  await search.fill(fixture.url)
  const previewOption = page.getByRole('option', { name: /Preview web article/ })
  await previewOption.waitFor()
  await s.capture('url-pasted')
  await previewOption.tap()
  await page.locator('article h1').filter({ hasText: ARTICLE_TITLE }).waitFor({ timeout: 15000 })
  expect(new URL(page.url()).searchParams.get('preview') === fixture.url, `the URL has ?preview= (got ${page.url()})`)
  expect((await s.api('/web-sources')).length === 0, 'GET /api/web-sources is [] while previewing')
  await s.capture('preview-open')

  step('tap the note pill, write an unlinked Note on this page, tap Save note')
  await page.getByRole('button', { name: 'Add note' }).tap()
  const composer = page.getByPlaceholder('Write what you understood from this page…')
  await composer.fill(NOTE)
  await s.capture('quick-note')
  await page.getByRole('button', { name: 'Save note' }).tap()
  await composer.waitFor({ state: 'hidden' })
  await page.waitForURL((url) => url.searchParams.has('src'))
  const sources = await s.api('/web-sources')
  expect(sources.length === 1 && sources[0].title === ARTICLE_TITLE, `the first Note saved one Web Source (got ${sources.length})`)
  const sourceId = sources[0].id
  await page.waitForFunction(async (url) => (await (await fetch(url)).json()).length === 1, `${run.WEB_URL}/api/web-sources/${sourceId}/notes`)
  let notes = await s.api(`/web-sources/${sourceId}/notes`)
  expect(notes.length === 1 && notes[0].text === NOTE && notes[0].nodeIds.length === 0, 'the Note is saved on the Web Source with nodeIds []')

  step('open Notes on this page and link the Note to two concepts in the Link concepts sheet')
  await page.getByRole('button', { name: /Notes on this page/ }).tap()
  await page.getByText(NOTE).waitFor()
  await page.getByText('Substantiated', { exact: true }).first().waitFor()
  expect(judge.calls === 1, `the judge stub answered once (got ${judge.calls})`)
  await s.capture('notes-sheet')
  await page.getByPlaceholder('Link concepts…').tap()
  const filter = page.getByRole('combobox', { name: 'Search or create concept', expanded: true })
  await filter.fill('Qzxv harness')
  await page.getByRole('option', { name: EXISTING }).tap()
  await filter.fill(CUSTOM)
  await page.getByRole('option', { name: `Create “${CUSTOM}”` }).tap()
  await page.getByRole('option', { name: CUSTOM, selected: true }).waitFor()
  await s.capture('link-concepts-sheet')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: `Unlink ${EXISTING}` }).waitFor()
  await page.getByRole('button', { name: `Unlink ${CUSTOM}` }).waitFor()
  const custom = (await s.api('/graph')).nodes.find((n) => n.term === CUSTOM)
  notes = await s.api(`/web-sources/${sourceId}/notes`)
  expect(
    notes[0].nodeIds.length === 2 && notes[0].nodeIds.includes(existing.id) && notes[0].nodeIds.includes(custom?.id),
    `the Note links both concepts (got ${JSON.stringify(notes[0].nodeIds)})`,
  )
  expect(custom.autoResolveWikipedia === false && custom.articleTitle === null, 'the created concept has no Wikipedia article')
  await s.capture('note-linked')
  await page.getByRole('button', { name: 'Close notes on this page' }).tap()

  step(`Graph screen: tap "${EXISTING}", the ConceptSheet lists the Web Source`)
  await nav.getByRole('button', { name: /^Graph/ }).tap()
  await g.waitNode({ term: EXISTING })
  await g.tap({ term: EXISTING })
  await page.getByRole('heading', { name: EXISTING, level: 2 }).waitFor()
  const row = page.locator('details').filter({ has: page.locator('summary', { hasText: 'Articles (1)' }) }).getByRole('button', { name: new RegExp(ARTICLE_TITLE) })
  await row.waitFor()
  const rowText = (await row.innerText()).replace(/\s+/g, ' ')
  expect(/\b1\b.*1 note/.test(rowText), `the row shows 1 verified and 1 note (got "${rowText}")`)
  await s.capture('concept-sheet-articles')

  step('tap the row: the Read screen opens with the verified section painted')
  await row.tap()
  await page.waitForURL((url) => url.searchParams.get('verified') === existing.id && url.searchParams.get('src') === sourceId && url.hash === '#read')
  await page.waitForFunction(() => (CSS.highlights.get('lg-verified')?.size ?? 0) > 0)
  let paint = await verifiedPaint()
  expect(paint.ranges >= 1 && paint.blocks >= 1, `verified highlight is painted (${JSON.stringify(paint)})`)
  await s.capture('verified-painted')

  step('turn the verified sections off with the pill, and on again in the ⋯ menu')
  const toggle = page.getByRole('button', { name: 'Verified · 1' })
  await toggle.tap()
  await page.waitForFunction(() => !CSS.highlights.has('lg-verified'))
  paint = await verifiedPaint()
  expect(paint.ranges === 0 && paint.blocks === 0, `Verified off clears (${JSON.stringify(paint)})`)
  await toggle.waitFor({ state: 'detached' })
  const show = await articleOption(page, 'Show verified sections')
  await s.capture('verified-off')
  await show.tap()
  await page.waitForFunction(() => (CSS.highlights.get('lg-verified')?.size ?? 0) > 0)
  await toggle.waitFor()
  await s.capture('verified-on')

  ok = true
} catch (error) {
  step(`ERROR ${error.stack ?? error}`)
  await s.capture('failure').catch(() => {})
} finally {
  await fixture.close()
  await s.close(ok)
  console.log(ok ? 'RESULT pass' : 'RESULT fail')
  process.exitCode = ok ? 0 : 1
}
