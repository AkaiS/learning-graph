// Journey: search Wikipedia, open an article, follow a link, step Back/Forward, and Refresh.
// Skips clicking "Node" so no Claude component extraction is started.
// Usage: node .agents/skills/verify-learning-graph/journeys/reader.mjs RUN_DIR
import { expect, loadRun, session } from '../scripts/lib.mjs'

const QUERY = "Ohm's law"
const run = loadRun(process.argv[2])
const s = await session(run, 'reader')
const { page, step } = s
let ok = false
try {
  await page.goto(run.WEB_URL)
  const emptyMsg = page.getByText('Search for a Wikipedia article to start reading.')
  await emptyMsg.waitFor()
  await s.capture('reader-empty')

  step(`search Wikipedia for "${QUERY}" and open the matching option`)
  const combo = page.getByRole('combobox')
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
