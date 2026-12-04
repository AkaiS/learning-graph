// Journey: search Wikipedia, open an article, show its node in the graph with `In graph`, follow a
// link, step Back/Forward, and Refresh. The "Ohm's law" node is arranged through the API with no
// article, so `In graph` finds it by term. The journey never clicks `Node`, which would start a
// Claude call (prefetchSourceClaims).
// Usage: node .agents/skills/verify-learning-graph/journeys/reader.mjs RUN_DIR
import { expect, loadRun, session } from '../scripts/lib.mjs'
import { graph } from '../scripts/graph.mjs'

const QUERY = "Ohm's law"
const run = loadRun(process.argv[2])
const s = await session(run, 'reader')
const { page, step } = s
const g = graph(page)
let ok = false
try {
  step(`arrange through the API: a node named "${QUERY}" with no article`)
  const res = await fetch(`${run.API_URL}/nodes`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ term: QUERY, x: 0, y: 0 }) })
  expect(res.ok, `POST /nodes answered ${res.status}`)
  const ohm = await res.json()
  await page.goto(run.WEB_URL)
  const emptyMsg = page.getByText('Search for a Wikipedia article to start reading.')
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
  await page.getByText(/Saved copy ·/).waitFor()
  await s.capture('article-open')

  const cached = await s.api(`/articles/${encodeURIComponent(QUERY)}`)
  expect(cached.title === QUERY && typeof cached.html === 'string' && cached.html.length > 0, 'GET /api/articles returns cached article')

  step('In graph: pan the node out of view, then the reader button selects it and centres the graph on it')
  await g.waitNode(ohm.id)
  const pane = await g.paneBox()
  for (let i = 0; i < 2; i++) { await g.dragPan(-pane.width * 0.45, -pane.height * 0.3) }
  const away = await g.nodeBox(ohm.id)
  expect(away.cx < pane.x || away.cy < pane.y, 'the node is out of view before In graph')
  await page.getByRole('button', { name: 'In graph', exact: true }).click()
  const name = page.getByRole('textbox', { name: 'Concept name' })
  await name.waitFor()
  expect((await name.inputValue()) === QUERY, `the node panel shows "${QUERY}"`)
  await page.waitForTimeout(700) // setCenter animates 400 ms
  const shown = await g.nodeBox(ohm.id)
  step(`node centre (${Math.round(shown.cx)}, ${Math.round(shown.cy)}), pane centre (${Math.round(pane.cx)}, ${Math.round(pane.cy)})`)
  expect(Math.abs(shown.cx - pane.cx) <= 12 && Math.abs(shown.cy - pane.cy) <= 12, 'In graph centres the node in the graph pane')
  await s.capture('in-graph')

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

  step('click Back and Forward to verify reader history')
  await page.getByRole('button', { name: 'Back', exact: true }).click()
  await h1.filter({ hasText: QUERY }).waitFor({ timeout: 10000 })
  await s.capture('after-back')

  await page.getByRole('button', { name: 'Forward', exact: true }).click()
  await h1.filter({ hasText: secondTitle }).waitFor({ timeout: 10000 })
  await s.capture('after-forward')

  step('click Refresh to check latest revision from Wikipedia')
  await page.getByRole('button', { name: 'Refresh' }).click()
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
