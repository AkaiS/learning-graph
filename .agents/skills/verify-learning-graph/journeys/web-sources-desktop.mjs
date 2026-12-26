import { articleOption, expect, loadRun, session } from '../scripts/lib.mjs'
import { graph } from '../scripts/graph.mjs'
import { ARTICLE_TITLE, QUOTES, startFixture, stubNoteJudge } from '../scripts/webFixture.mjs'

const EXISTING = 'Qzxv harness checks'
const CUSTOM = 'Qzxv golden set runner'
const NOTE = 'A harness runs the model and checks its output, so prompt changes stop being a gamble.'
const run = loadRun(process.argv[2])
const fixture = await startFixture(run)
const s = await session(run, 'web-sources-desktop', { viewport: { width: 1280, height: 800 } })
const { page, step } = s
const g = graph(page)
let ok = false

const verifiedPaint = () =>
  page.evaluate(() => ({
    ranges: CSS.highlights.get('lg-verified')?.size ?? 0,
    blocks: document.querySelectorAll('article [data-lg-verified="true"]').length,
  }))

try {
  const judge = await stubNoteJudge(page.context(), run, step)
  judge.quotes = [QUOTES[0]]
  await page.goto(run.WEB_URL)

  step(`add the concept "${EXISTING}" from the graph toolbar`)
  await page.getByPlaceholder('New concept').fill(EXISTING)
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await g.waitNode({ term: EXISTING })

  step(`paste the fixture URL ${fixture.url} into the reader search`)
  const search = page.getByPlaceholder('Search Wikipedia or paste a link')
  await search.fill(fixture.url)
  const previewOption = page.getByRole('option', { name: /Preview web article/ })
  await previewOption.waitFor()
  await s.capture('url-pasted')
  await previewOption.click()
  await page.locator('article h1').filter({ hasText: ARTICLE_TITLE }).waitFor({ timeout: 15000 })
  expect(new URL(page.url()).searchParams.get('preview') === fixture.url, `the URL has ?preview= (got ${page.url()})`)
  expect((await s.api('/web-sources')).length === 0, 'GET /api/web-sources is [] while previewing')
  await s.capture('preview-open')

  step('Notes: write an unlinked Note on the preview and press Enter')
  await page.getByRole('button', { name: 'Notes', exact: true }).click()
  await page.getByText('Not saved yet. Your first note saves the page.').waitFor()
  const composer = page.getByPlaceholder('Write what you understood from this page…')
  await composer.fill(NOTE)
  await composer.press('Enter')
  await page.getByText(NOTE).waitFor()
  await page.waitForURL((url) => url.searchParams.has('src'))
  const sources = await s.api('/web-sources')
  expect(sources.length === 1 && sources[0].title === ARTICLE_TITLE, `one Web Source is saved (got ${sources.length})`)
  const sourceId = sources[0].id
  let notes = await s.api(`/web-sources/${sourceId}/notes`)
  expect(notes.length === 1 && notes[0].text === NOTE && notes[0].nodeIds.length === 0, 'the Note is saved with nodeIds []')
  await page.getByText('Substantiated', { exact: true }).first().waitFor()
  expect(judge.calls === 1, `the judge stub answered once (got ${judge.calls})`)
  await s.capture('note-saved-unlinked')

  step(`link the Note to "${EXISTING}" and create "${CUSTOM}" from the Note's concept picker`)
  await page.getByPlaceholder('Link concepts…').click()
  const filter = page.getByRole('combobox', { name: 'Search or create concept', expanded: true })
  await filter.fill('Qzxv harness')
  await page.getByRole('option', { name: EXISTING }).click()
  await filter.fill(CUSTOM)
  await page.getByRole('option', { name: `Create “${CUSTOM}”` }).click()
  await page.getByRole('option', { name: CUSTOM, selected: true }).waitFor()
  await s.capture('concepts-linked')
  await page.keyboard.press('Escape')
  await page.getByRole('button', { name: `Unlink ${EXISTING}` }).waitFor()
  await page.getByRole('button', { name: `Unlink ${CUSTOM}` }).waitFor()
  const nodes = (await s.api('/graph')).nodes
  const existing = nodes.find((n) => n.term === EXISTING)
  const custom = nodes.find((n) => n.term === CUSTOM)
  notes = await s.api(`/web-sources/${sourceId}/notes`)
  expect(
    notes[0].nodeIds.length === 2 && notes[0].nodeIds.includes(existing.id) && notes[0].nodeIds.includes(custom?.id),
    `the Note links both concepts (got ${JSON.stringify(notes[0].nodeIds)})`,
  )
  expect(custom.autoResolveWikipedia === false && custom.articleTitle === null, 'the created concept has no Wikipedia article')

  step(`close Notes, fit the graph, click "${EXISTING}": Matching Articles lists the Web Source`)
  await page.getByRole('button', { name: 'Close notes on this page' }).click()
  await page.locator('.react-flow__controls-fitview').click()
  await page.waitForTimeout(400)
  await g.click({ term: EXISTING })
  await page.getByRole('heading', { name: EXISTING, level: 2 }).waitFor()
  const articles = page.locator('details').filter({ has: page.locator('summary', { hasText: 'Articles (1)' }) })
  const row = articles.getByRole('button', { name: new RegExp(ARTICLE_TITLE) })
  await row.waitFor()
  const rowText = (await row.innerText()).replace(/\s+/g, ' ')
  expect(/1 note\b/.test(rowText) && /\b1\b.*1 note/.test(rowText), `the row shows 1 verified and 1 note (got "${rowText}")`)
  const matching = await s.api(`/nodes/${existing.id}/articles`)
  expect(matching.length === 1 && matching[0].webSourceId === sourceId && matching[0].verifiedNoteCount === 1, 'GET /api/nodes/:id/articles')
  await s.capture('matching-articles')

  step('open the row: the reader shows the verified section')
  await row.click()
  await page.waitForURL((url) => url.searchParams.get('verified') === existing.id && url.searchParams.get('src') === sourceId)
  await page.waitForFunction(() => (CSS.highlights.get('lg-verified')?.size ?? 0) > 0)
  let paint = await verifiedPaint()
  expect(paint.ranges >= 1 && paint.blocks >= 1, `verified highlight is painted (${JSON.stringify(paint)})`)
  await s.capture('verified-painted')

  step('turn the verified sections off with the pill, and on again in the ⋯ menu')
  const toggle = page.getByRole('button', { name: 'Verified · 1' })
  await toggle.click()
  await page.waitForFunction(() => !CSS.highlights.has('lg-verified'))
  paint = await verifiedPaint()
  expect(paint.ranges === 0 && paint.blocks === 0, `Verified off clears (${JSON.stringify(paint)})`)
  await toggle.waitFor({ state: 'detached' })
  const show = await articleOption(page, 'Show verified sections')
  await s.capture('verified-off')
  await show.click()
  await page.waitForFunction(() => (CSS.highlights.get('lg-verified')?.size ?? 0) > 0)
  paint = await verifiedPaint()
  expect(paint.ranges >= 1 && paint.blocks >= 1, `Verified on restores (${JSON.stringify(paint)})`)
  await s.capture('verified-on')

  step('paste a Wikipedia URL: the option opens the article, not a capture')
  await search.fill('https://en.wikipedia.org/wiki/Test_harness')
  await page.getByRole('option', { name: /Open “Test harness”/ }).waitFor()
  expect((await page.getByRole('option', { name: /Preview web article/ }).count()) === 0, 'no "Preview web article" option for Wikipedia')
  await s.capture('wikipedia-url')
  expect((await s.api('/web-sources')).length === 1, 'the Wikipedia URL saved no Web Source')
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
