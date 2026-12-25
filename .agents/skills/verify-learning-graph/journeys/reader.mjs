import { articleOption, expect, loadRun, session } from '../scripts/lib.mjs'
import { graph } from '../scripts/graph.mjs'

const QUERY = "Ohm's law"
const run = loadRun(process.argv[2])
const s = await session(run, 'reader')
const { page, step } = s
const g = graph(page)
let ok = false
try {
  step(`arrange through the API: a node named "${QUERY}" with no article`)
  const ohm = await s.arrange('POST', '/nodes', { term: QUERY, x: 0, y: 0, autoResolveWikipedia: false })
  await page.goto(run.WEB_URL)
  const emptyMsg = page.getByText('Search for a Wikipedia article or paste a link to start reading.')
  await emptyMsg.waitFor()
  await s.capture('reader-empty')

  step(`search Wikipedia for "${QUERY}" and open the matching option`)
  const combo = page.getByRole('combobox', { name: 'Search Wikipedia' })
  await combo.fill(QUERY)
  const opt = page.getByRole('option', { name: /Ohm's law/i }).first()
  await opt.waitFor({ timeout: 15000 })
  await s.capture('search-suggestions')
  await opt.click()

  const h1 = page.locator('article h1')
  await h1.filter({ hasText: QUERY }).waitFor({ timeout: 15000 })
  expect((await emptyMsg.count()) === 0, 'empty-state message is gone once article loads')
  await s.capture('article-open')

  step('the ⋯ menu beside the title says when the article was fetched and links to Wikipedia')
  const onWikipedia = await articleOption(page, 'Open on Wikipedia')
  expect((await onWikipedia.getAttribute('href')).startsWith('https://en.wikipedia.org/wiki/Ohm'), 'the link opens the article on Wikipedia')
  await page.getByRole('menuitem', { name: /^Refresh ?Fetched today/ }).waitFor()
  expect((await page.getByText('verified sections').count()) === 0, 'no verified item without verified sections')
  await s.capture('article-menu')
  await page.keyboard.press('Escape')

  const cached = await s.api(`/articles/${encodeURIComponent(QUERY)}`)
  expect(cached.title === QUERY && typeof cached.html === 'string' && cached.html.length > 0, 'GET /api/articles returns cached article')

  step('save to the node of the same name, pan it out of view, then Show in graph selects it and centres the graph on it')
  await page.getByRole('button', { name: `Save to ${QUERY}`, exact: true }).click()
  const savedButton = page.getByRole('button', { name: `Saved to ${QUERY}`, exact: true })
  await savedButton.waitFor()
  await g.waitNode(ohm.id)
  const pane = await g.paneBox()
  for (let i = 0; i < 2; i++) { await g.dragPan(-pane.width * 0.45, -pane.height * 0.3) }
  const away = await g.nodeBox(ohm.id)
  expect(away.cx < pane.x || away.cy < pane.y, 'the node is out of view before Show in graph')
  await savedButton.click()
  await page.getByRole('button', { name: `Show in graph: ${QUERY}`, exact: true }).click()
  await page.getByRole('heading', { name: QUERY, level: 2 }).waitFor()
  await page.waitForTimeout(700)
  const shown = await g.nodeBox(ohm.id)
  step(`node centre (${Math.round(shown.cx)}, ${Math.round(shown.cy)}), pane centre (${Math.round(pane.cx)}, ${Math.round(pane.cy)})`)
  expect(Math.abs(shown.cx - pane.cx) <= 12 && Math.abs(shown.cy - pane.cy) <= 12, 'Show in graph centres the node in the graph pane')
  await s.capture('show-in-graph')

  step('click an image: its Wikipedia file page opens in a new tab and the reader keeps the article')
  // Abort the new tab's request: the journey checks the address, not Wikipedia's page.
  await page.context().route('https://en.wikipedia.org/wiki/File:*', (route) => route.abort())
  const image = page.locator('article a[href^="./File:"] img').first()
  await image.scrollIntoViewIfNeeded()
  const imageRequest = page.context().waitForEvent('request', {
    predicate: (r) => r.url().includes('/File:') || r.url().includes('/File%3A'),
    timeout: 10000,
  })
  await image.click()
  const imageUrl = (await imageRequest).url()
  step(`image click requested ${imageUrl}`)
  await page.waitForTimeout(700)
  await s.capture('after-image-click')
  expect(imageUrl.startsWith('https://en.wikipedia.org/wiki/File:'), 'the image opens on Wikipedia, not through /api/articles')
  expect((await h1.textContent()).trim() === QUERY, 'the reader still shows the article')
  expect(page.context().pages().length === 2, 'the image opened in a new tab')

  step('click an internal article link to open a second article')
  const link = page.locator('article a[href^="./"]').first()
  await link.waitFor()
  await link.click()
  await page.waitForFunction(
    (firstTitle) => {
      const el = document.querySelector('article h1')
      return el && el.textContent && el.textContent.trim() !== firstTitle
    },
    QUERY,
    { timeout: 15000 },
  )
  const secondTitle = (await h1.textContent()).trim()
  step(`navigated to second article "${secondTitle}"`)
  await s.capture('second-article')

  step('verify reader bar has no Back/Forward buttons and browser Back/Forward navigates history')
  expect((await page.getByRole('button', { name: 'Back', exact: true }).count()) === 0, 'no in-app Back button')
  expect((await page.getByRole('button', { name: 'Forward', exact: true }).count()) === 0, 'no in-app Forward button')
  await page.goBack()
  await h1.filter({ hasText: QUERY }).waitFor({ timeout: 10000 })
  await s.capture('after-back')

  await page.goForward()
  await h1.filter({ hasText: secondTitle }).waitFor({ timeout: 10000 })
  await s.capture('after-forward')

  step('click Refresh to check latest revision from Wikipedia')
  await (await articleOption(page, 'Refresh')).click()
  await page.getByText(/Already the latest revision|Updated to the latest revision/).waitFor({ timeout: 15000 })
  await s.capture('after-refresh')

  step(`stored: article "${cached.title}" cached (${cached.html.length} chars), navigated to "${secondTitle}", Back/Forward/Refresh ok`)
  ok = true
} catch (error) {
  step(String(error))
  await s.capture('failure').catch(() => {})
  process.exitCode = 1
} finally {
  await s.close(ok)
}
