import { expect, loadRun, session } from '../scripts/lib.mjs'
import { graph, touch } from '../scripts/graph.mjs'

const run = loadRun(process.argv[2])
const s = await session(run, 'domains-phone', { viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true })
const { page, step } = s
const g = graph(page)
const fingers = await touch(page)

const ALPHA = ['Qzxv Alpha', 'Qzxv Alpha one', 'Qzxv Alpha two']
const BETA = ['Qzxv Beta', 'Qzxv Beta one', 'Qzxv Beta two', 'Qzxv Beta three']
// Off any ring around the center, so an unchanged position means that Tidy did not run.
const SPREAD = [[0, 0], [2500, 0], [0, 4000], [5000, 6000]]

const nav = page.getByRole('navigation', { name: 'Screens' })
const openScreen = async (name, slot) => {
  await nav.getByRole('button', { name: new RegExp(`^${name}`) }).tap()
  await page.locator(`[data-phone-screen="${slot}"]:not([inert])`).waitFor()
}
const headerSwitcher = (name) => page.getByRole('banner').getByRole('button', { name: `Domain: ${name}`, exact: true })
const headerPanel = page.getByRole('dialog', { name: 'Domains' })
const drawer = page.getByRole('region', { name: 'Domain', exact: true })
const practice = page.locator('[data-phone-screen="panel"]')
const rowName = (name, n) => `${name} ${n} concepts`
const positions = async (terms) => {
  const { nodes } = await s.api('/graph')
  return terms.map((term) => nodes.find((n) => n.term === term)).map(({ x, y }) => ({ x, y }))
}

async function arrangeDomain(terms, dx) {
  const nodes = []
  for (const [i, term] of terms.entries()) {
    nodes.push(await s.arrange('POST', '/nodes', { term, x: dx + SPREAD[i][0], y: SPREAD[i][1], autoResolveWikipedia: false }))
  }
  const domain = await s.arrange('POST', '/domains', { centerId: nodes[0].id })
  for (const n of nodes.slice(1)) {
    await s.arrange('PUT', `/domains/${domain.id}/members/${n.id}`, {})
    await s.arrange('POST', '/edges', { sourceId: nodes[0].id, targetId: n.id })
  }
  // One Practice item per Domain: a node with a Note that is marked understood.
  await s.arrange('POST', `/nodes/${nodes[1].id}/notes`, { text: `Qzxv note for ${terms[1]}` })
  await s.arrange('PUT', `/nodes/${nodes[1].id}/understood`)
}

async function shownNodes(expected, label) {
  await page.waitForFunction((n) => document.querySelectorAll('.react-flow__node').length === n, expected.length)
  for (const term of expected) { await g.waitNode({ term }, 'attached') }
  step(`${label}: the graph holds exactly ${expected.join(', ')}`)
}

async function expectTidied(terms, before) {
  await g.settle()
  const pane = await g.paneBox()
  for (const term of terms) {
    const box = await g.nodeBox({ term })
    const inside = box.x >= pane.x && box.y >= pane.y && box.x + box.width <= pane.x + pane.width && box.y + box.height <= pane.y + pane.height
    expect(inside, `"${term}" is inside the graph pane after the switch`)
  }
  const after = await positions(terms)
  const ring = after.slice(1).map((p) => Math.round(Math.hypot(p.x - after[0].x, p.y - after[0].y)))
  step(`distance of each member from the center: ${ring.join(', ')}`)
  expect(JSON.stringify(after) !== JSON.stringify(before), 'Tidy saved new positions')
  expect(Math.min(...ring) >= 150 && Math.max(...ring) - Math.min(...ring) <= 40, 'the members sit on one ring around the center')
}

let ok = false
try {
  step('arrange: Alpha (3 concepts) and Beta (4 concepts) through the API')
  await arrangeDomain(ALPHA, 0)
  await arrangeDomain(BETA, 9000)

  step('Graph screen: the top bar switcher names the first Domain')
  await page.goto(`${run.WEB_URL}/#graph`)
  await headerSwitcher('Qzxv Alpha').waitFor()
  await shownNodes(ALPHA, 'Alpha')
  const betaBefore = await positions(BETA)

  step('tap the switcher, then the Beta row')
  await headerSwitcher('Qzxv Alpha').tap()
  await headerPanel.getByRole('button', { name: rowName('Qzxv Alpha', 3), exact: true }).waitFor()
  await headerPanel.getByRole('button', { name: rowName('All nodes', 7), exact: true }).waitFor()
  await page.waitForTimeout(400)
  await s.capture('graph-panel-open')
  await headerPanel.getByRole('button', { name: rowName('Qzxv Beta', 4), exact: true }).tap()
  await headerPanel.waitFor({ state: 'detached' })
  await headerSwitcher('Qzxv Beta').waitFor()
  await shownNodes(BETA, 'Beta')
  await expectTidied(BETA, betaBefore)
  await s.capture('graph-beta')

  step('a tap below the panel closes it and keeps the Domain')
  await headerSwitcher('Qzxv Beta').tap()
  await headerPanel.waitFor()
  await page.touchscreen.tap(206, 860)
  await headerPanel.waitFor({ state: 'detached' })
  await headerSwitcher('Qzxv Beta').waitFor()

  step('Practice screen: the list follows the Domain chosen in the top bar')
  await openScreen('Practice', 'panel')
  await practice.getByText('Qzxv Beta one').first().waitFor()
  expect((await practice.getByText(/Qzxv Alpha/).count()) === 0, 'Practice lists no Alpha item while Beta is shown')
  await headerSwitcher('Qzxv Beta').tap()
  await headerPanel.getByRole('button', { name: rowName('Qzxv Alpha', 3), exact: true }).tap()
  await headerSwitcher('Qzxv Alpha').waitFor()
  await practice.getByText('Qzxv Alpha one').first().waitFor()
  expect((await practice.getByText(/Qzxv Beta/).count()) === 0, 'Practice lists no Beta item while Alpha is shown')
  await s.capture('practice-alpha')

  step('Read screen: a swipe opens and closes the drawer; a tap opens it, and its Beta row switches the Domain')
  await openScreen('Read', 'reader')
  const swipe = async (dy) => {
    const b = await drawer.getByRole('button', { name: /^Domain: / }).boundingBox()
    await fingers.pan(b.x + b.width / 2, b.y + b.height / 2, 0, dy)
  }
  await swipe(-120)
  await drawer.getByRole('button', { name: 'Domain: Qzxv Alpha. Hide domains' }).waitFor()
  await page.waitForTimeout(400)
  await s.capture('drawer-swiped-open')
  await swipe(120)
  await drawer.getByRole('button', { name: 'Domain: Qzxv Alpha. Show domains' }).waitFor()
  await page.waitForTimeout(400)
  await drawer.getByRole('button', { name: 'Domain: Qzxv Alpha. Show domains' }).tap()
  await drawer.getByRole('button', { name: 'Domain: Qzxv Alpha. Hide domains' }).waitFor()
  await page.waitForTimeout(400)
  await s.capture('drawer-open')
  await drawer.getByRole('button', { name: rowName('Qzxv Beta', 4), exact: true }).tap()
  await drawer.getByRole('button', { name: 'Domain: Qzxv Beta. Show domains' }).waitFor()
  await openScreen('Graph', 'graph')
  await headerSwitcher('Qzxv Beta').waitFor()
  await shownNodes(BETA, 'Beta from the drawer')

  step('All nodes shows both Domains and does not tidy')
  const all = [...ALPHA, ...BETA]
  await g.settle()
  const allBefore = await positions(all)
  await headerSwitcher('Qzxv Beta').tap()
  await headerPanel.getByRole('button', { name: rowName('All nodes', 7), exact: true }).tap()
  await headerSwitcher('All nodes').waitFor()
  await shownNodes(all, 'All nodes')
  await g.settle()
  expect(JSON.stringify(await positions(all)) === JSON.stringify(allBefore), 'All nodes left every stored position unchanged')
  await s.capture('all-nodes')

  step('a chosen Domain is kept after a reload')
  await headerSwitcher('All nodes').tap()
  await headerPanel.getByRole('button', { name: rowName('Qzxv Beta', 4), exact: true }).tap()
  await headerSwitcher('Qzxv Beta').waitFor()
  await page.reload()
  await headerSwitcher('Qzxv Beta').waitFor()
  await shownNodes(BETA, 'Beta after a reload')

  ok = true
} catch (error) {
  step(`ERROR ${error.stack ?? error}`)
  await s.capture('failure').catch(() => {})
} finally {
  await s.close(ok)
  console.log(ok ? 'RESULT pass' : 'RESULT fail')
  process.exitCode = ok ? 0 : 1
}
