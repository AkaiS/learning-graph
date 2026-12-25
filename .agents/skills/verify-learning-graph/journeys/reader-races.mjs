import { articleOption, expect, loadRun, session } from '../scripts/lib.mjs'
import { graph } from '../scripts/graph.mjs'

// Article responses are stubbed so that the journey decides when each one arrives.
const run = loadRun(process.argv[2])
const s = await session(run, 'reader-races')
const { page, step } = s
const g = graph(page)
const filler = '<p>Filler paragraph.</p>'.repeat(80)
const html = {
  QzxvAlpha: `<p>Alpha text</p><p><a href="./QzxvBeta#beta-section">Beta section</a></p>${filler}`,
  QzxvBeta: `<p>Beta text</p>${filler}<h2 id="beta-section">Beta target</h2>${filler}`,
}
const requests = []
const held = []
let hold = () => false
await page.route('**/api/articles/**', async (route) => {
  const url = new URL(route.request().url())
  const title = decodeURIComponent(url.pathname.split('/').pop())
  const name = title + url.search
  requests.push(name)
  if (hold(name)) { await new Promise((release) => { held.push(release) }) }
  await route.fulfill({
    json: { title, html: html[title], canonicalUrl: `https://en.wikipedia.org/wiki/${title}`, revision: 1, fetchedAt: '2026-01-01T00:00:00Z' },
  }).catch(() => {})
})
const release = () => { hold = () => false; for (const go of held.splice(0)) { go() } }
const heading = (title) => page.locator('article h1').filter({ hasText: title })

let ok = false
try {
  step('arrange through the API: two nodes with no article')
  const one = await s.arrange('POST', '/nodes', { term: 'Qzxv race one', x: 0, y: 0, autoResolveWikipedia: false })
  const two = await s.arrange('POST', '/nodes', { term: 'Qzxv race two', x: 260, y: 0, autoResolveWikipedia: false })

  step('open Alpha, follow its link to a section of Beta, and select nodes while Beta loads')
  await page.goto(`${run.WEB_URL}/?article=QzxvAlpha`)
  await heading('QzxvAlpha').waitFor()
  await g.waitNode(one.id)
  await g.settle()
  hold = (name) => name === 'QzxvBeta'
  await page.getByRole('link', { name: 'Beta section' }).click()
  await page.getByText('Loading article…').waitFor()
  for (const node of [one, two]) {
    await g.click(node.id)
    await page.getByRole('heading', { name: node.term, level: 2 }).waitFor()
  }
  await s.capture('selected-while-loading')
  release()
  await heading('QzxvBeta').waitFor()
  await page.waitForTimeout(300)
  await s.capture('beta-at-section')
  const betaRequests = requests.filter((r) => r === 'QzxvBeta').length
  const inView = await page.locator('#beta-section').evaluate((el) => {
    const { top } = el.getBoundingClientRect()
    return top >= 0 && top < window.innerHeight
  })
  step(`Beta requests: ${betaRequests}; linked section in view: ${inView}`)
  const loadOk = betaRequests === 1 && inView

  step('open Alpha, start Refresh, move to Beta, then let the refresh of Alpha finish')
  await page.goto(`${run.WEB_URL}/?article=QzxvAlpha`)
  await heading('QzxvAlpha').waitFor()
  hold = (name) => name === 'QzxvAlpha?refresh=1'
  await (await articleOption(page, 'Refresh')).click()
  await page.getByText('Refreshing…').waitFor()
  await page.getByRole('link', { name: 'Beta section' }).click()
  await heading('QzxvBeta').waitFor()
  release()
  await page.waitForTimeout(500)
  await s.capture('beta-after-late-refresh')
  const betaShown = await heading('QzxvBeta').isVisible()
  step(`Beta still shown after the late refresh: ${betaShown}`)

  expect(loadOk, 'one request for Beta, and the linked section is in view')
  expect(betaShown, 'a late refresh of Alpha leaves Beta on screen')
  ok = true
} catch (error) {
  step(String(error))
  await s.capture('failure').catch(() => {})
  process.exitCode = 1
} finally {
  release()
  await s.close(ok)
}
