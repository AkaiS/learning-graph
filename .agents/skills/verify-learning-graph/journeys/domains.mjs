import { expect, loadRun, session } from '../scripts/lib.mjs'
import { graph } from '../scripts/graph.mjs'

const run = loadRun(process.argv[2])
const s = await session(run, 'domains')
const { page, step } = s
const g = graph(page)

const ALPHA = ['Qzxv Alpha', 'Qzxv Alpha one', 'Qzxv Alpha two']
const BETA = ['Qzxv Beta', 'Qzxv Beta one', 'Qzxv Beta two', 'Qzxv Beta three', 'Qzxv Beta four']
const BETA_AT = [[6000, 4000], [9000, 4000], [6000, 8000], [3000, 9000], [9500, 9000]]
let ok = false
try {
  step('arrange: create Alpha and Beta domains through the API')
  const alpha = []
  for (const [i, term] of ALPHA.entries()) { alpha.push(await s.arrange('POST', '/nodes', { term, x: i * 200, y: 0 })) }
  const beta = []
  for (const [i, term] of BETA.entries()) { beta.push(await s.arrange('POST', '/nodes', { term, x: BETA_AT[i][0], y: BETA_AT[i][1] })) }
  const alphaDomain = await s.arrange('POST', '/domains', { centerId: alpha[0].id })
  const betaDomain = await s.arrange('POST', '/domains', { centerId: beta[0].id })
  for (const n of alpha.slice(1)) { await s.arrange('PUT', `/domains/${alphaDomain.id}/members/${n.id}`, {}) }
  for (const n of beta.slice(1)) { await s.arrange('PUT', `/domains/${betaDomain.id}/members/${n.id}`, {}) }
  for (const n of alpha.slice(1)) { await s.arrange('POST', '/edges', { sourceId: alpha[0].id, targetId: n.id }) }
  for (const n of beta.slice(1)) { await s.arrange('POST', '/edges', { sourceId: beta[0].id, targetId: n.id }) }
  // To do items: 1 inside Alpha, 3 inside Beta (two nodes and the edge between them), and 1 edge that crosses the two.
  await s.arrange('POST', '/edges', { sourceId: alpha[1].id, targetId: beta[1].id })
  for (const n of [alpha[1], beta[0], beta[1]]) { await s.arrange('POST', `/nodes/${n.id}/notes`, { text: `A note about ${n.term}` }) }

  const switcher = page.getByRole('button', { name: /^Domain: / })
  // A load's POST /api/edges/suggest response replaces every node, so it must arrive before a step tidies.
  const load = async () => {
    await page.goto(run.WEB_URL, { waitUntil: 'networkidle' })
    await switcher.waitFor()
  }
  const storedDomain = () => page.evaluate(() => localStorage.getItem('learning-graph.domain'))
  const expectShown = async (name, { practice, nodes, edges }) => {
    await page.getByRole('button', { name: `Domain: ${name}`, exact: true }).waitFor()
    await page.getByRole('button', { name: `Practice ${practice}`, exact: true }).waitFor()
    await page.waitForFunction((n) => document.querySelectorAll('.react-flow__node').length === n, nodes)
    expect((await g.edgeCount()) === edges, `${name} shows ${edges} edges`)
    step(`"${name}" shows ${nodes} nodes, ${edges} edges and ${practice} practice items`)
  }
  const positions = async () => JSON.stringify((await s.api('/graph')).nodes.map((n) => [n.term, n.x, n.y]))
  const expectBetaRing = async () => {
    const now = await s.api('/graph')
    const [center, ...members] = BETA.map((term) => now.nodes.find((n) => n.term === term))
    const ring = members.map((n) => Math.round(Math.hypot(n.x - center.x, n.y - center.y)))
    step(`distance of each Beta member from the Beta center: ${ring.join(', ')}`)
    expect(Math.min(...ring) >= 150 && Math.max(...ring) - Math.min(...ring) <= 40, 'the Beta members sit on one ring around the Beta center')
  }

  step('first load with no stored Domain falls back to the first Domain and does not store it')
  await load()
  await expectShown('Qzxv Alpha', { practice: 1, nodes: 3, edges: 2 })
  expect((await storedDomain()) === null, 'the fallback leaves localStorage empty')

  const choose = async (row) => {
    await switcher.click()
    await page.getByRole('dialog').getByRole('button', { name: row, exact: true }).click()
  }

  step('choose the Alpha domain in the Domain switcher')
  await choose('Qzxv Alpha 3')
  await g.waitNode({ term: 'Qzxv Alpha one' })
  await page.waitForTimeout(800)
  await s.capture('alpha-domain')

  step('switch to the Beta domain in the Domain switcher')
  await choose('Qzxv Beta 5')
  await g.waitNode({ term: 'Qzxv Beta four' }, 'attached')
  await page.waitForTimeout(1200)
  await expectShown('Qzxv Beta', { practice: 3, nodes: 5, edges: 4 })
  expect((await storedDomain()) === betaDomain.id, 'the chosen Domain is stored')
  await s.capture('beta-domain')

  const pane = await g.paneBox()
  for (const term of BETA) {
    const box = await g.nodeBox({ term })
    const inside = box && box.x >= pane.x && box.y >= pane.y && box.x + box.width <= pane.x + pane.width && box.y + box.height <= pane.y + pane.height
    step(`"${term}" at ${JSON.stringify(box && { x: Math.round(box.x), y: Math.round(box.y) })} inside the graph pane: ${!!inside}`)
    expect(inside, `"${term}" is visible in the graph pane after the switch`)
  }

  const graphNow = await s.api('/graph')
  const stored = BETA.map((term) => graphNow.nodes.find((n) => n.term === term))
  const moved = stored.filter((n, i) => n.x !== BETA_AT[i][0] || n.y !== BETA_AT[i][1]).length
  step(`Beta nodes whose stored position changed: ${moved} of ${BETA.length}`)
  expect(moved >= BETA.length - 1, 'the tidy saved new positions for the Beta nodes')
  await expectBetaRing()

  step('choose All nodes: everything shows, nothing is tidied')
  const beforeAll = await positions()
  await choose('All nodes 8')
  await expectShown('All nodes', { practice: 5, nodes: 8, edges: 7 })
  await page.waitForTimeout(1000)
  expect((await positions()) === beforeAll, 'All nodes does not tidy')
  expect((await storedDomain()) === null, 'All nodes clears the stored Domain')

  step('reload with a stored id that no longer exists')
  await page.evaluate(() => localStorage.setItem('learning-graph.domain', 'gone'))
  await load()
  await expectShown('Qzxv Alpha', { practice: 1, nodes: 3, edges: 2 })
  expect((await storedDomain()) === 'gone', 'the fallback does not write localStorage')
  expect((await positions()) === beforeAll, 'the fallback does not tidy')
  await s.capture('stale-domain-fallback')

  step('make "Qzxv Beta one" a Domain: it becomes the shown Domain')
  const dialog = page.getByRole('dialog', { name: 'Domains' })
  const manage = async () => {
    await switcher.click()
    await page.getByRole('button', { name: 'Manage domains…' }).click()
    await dialog.waitFor()
  }
  await choose('Qzxv Beta 5')
  await page.waitForTimeout(800)
  await g.settle()
  await g.click({ term: 'Qzxv Beta one' })
  await manage()
  await dialog.getByRole('button', { name: 'Make “Qzxv Beta one” a domain' }).click()
  await dialog.getByRole('listitem').filter({ hasText: 'Qzxv Beta one (1)' }).waitFor()
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expectShown('Qzxv Beta one', { practice: 1, nodes: 1, edges: 0 })
  const made = (await s.api('/graph')).domains.find((d) => d.name === 'Qzxv Beta one')
  expect((await storedDomain()) === made.id, 'the new Domain is stored')

  step('reload restores the stored Domain without a tidy (Beta scattered through the API first)')
  for (const [i, n] of beta.entries()) { await s.arrange('PATCH', `/nodes/${n.id}`, { x: BETA_AT[i][0], y: BETA_AT[i][1] }) }
  const scattered = await positions()
  await load()
  await expectShown('Qzxv Beta one', { practice: 1, nodes: 1, edges: 0 })
  expect((await positions()) === scattered, 'the restored Domain does not tidy')

  const remove = async (name, count, accept) => {
    let message = null
    page.once('dialog', (d) => { message = d.message(); void (accept ? d.accept() : d.dismiss()) })
    await dialog.getByRole('listitem').filter({ hasText: `${name} (${count})` }).getByRole('button', { name: 'Remove' }).click()
    expect(message === `Remove the domain “${name}”? Its nodes stay in the graph.`, `the confirm names ${name}`)
    await page.waitForTimeout(1000)
    return (await s.api('/graph')).domains.map((d) => d.name).join(', ')
  }

  step('Remove: a dismissed confirm keeps the Domain')
  await manage()
  expect((await remove('Qzxv Beta one', 1, false)) === 'Qzxv Alpha, Qzxv Beta, Qzxv Beta one', 'no Domain was removed')

  step('Remove a Domain that is not shown: the shown Domain stays')
  expect((await remove('Qzxv Alpha', 3, true)) === 'Qzxv Beta, Qzxv Beta one', 'Alpha was removed')
  await page.getByRole('button', { name: 'Domain: Qzxv Beta one', exact: true, includeHidden: true }).waitFor()
  expect((await storedDomain()) === made.id, 'the stored Domain is unchanged')
  expect((await positions()) === scattered, 'removing another Domain does not tidy')

  step('Remove the shown Domain: the first remaining Domain shows, is stored and is tidied')
  expect((await remove('Qzxv Beta one', 1, true)) === 'Qzxv Beta', 'Beta one was removed')
  await dialog.getByRole('button', { name: 'Close' }).click()
  await expectShown('Qzxv Beta', { practice: 3, nodes: 5, edges: 4 })
  expect((await storedDomain()) === betaDomain.id, 'the remaining Domain is stored')
  await expectBetaRing()
  await s.capture('removed-shown-domain')

  step('Remove the last Domain: every node shows and nothing is stored')
  await manage()
  await remove('Qzxv Beta', 5, true)
  await page.waitForFunction(() => document.querySelectorAll('.react-flow__node').length === 8)
  await page.getByRole('button', { name: 'Practice 5', exact: true, includeHidden: true }).waitFor()
  expect((await switcher.count()) === 0, 'the switcher is gone')
  expect((await storedDomain()) === null, 'no Domain is stored')
  ok = true
} catch (e) {
  step(`error: ${e.message}`)
  await s.capture('failure')
} finally {
  await s.close(ok)
}
process.exit(ok ? 0 : 1)
