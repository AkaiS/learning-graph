// Journey: switch the Domain select and check that the graph is tidied around the domain's center.
// Usage: node .agents/skills/verify-learning-graph/journeys/domains.mjs RUN_DIR
import { expect, loadRun, session } from '../scripts/lib.mjs'
import { graph } from '../scripts/graph.mjs'

const run = loadRun(process.argv[2])
const s = await session(run, 'domains')
const { page, step } = s
const g = graph(page)
const post = async (route, body, method = 'POST') => {
  const res = await fetch(`${run.API_URL}${route}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  expect(res.ok, `${method} ${route} answered ${res.status}`)
  return res.json()
}

// Precondition (arranged through the API): two domains far apart on the canvas, and
// Beta's members scattered so that only a tidy brings them together around Beta.
const ALPHA = ['Qzxv Alpha', 'Qzxv Alpha one', 'Qzxv Alpha two']
const BETA = ['Qzxv Beta', 'Qzxv Beta one', 'Qzxv Beta two', 'Qzxv Beta three', 'Qzxv Beta four']
const BETA_AT = [[6000, 4000], [9000, 4000], [6000, 8000], [3000, 9000], [9500, 9000]]
let ok = false
try {
  step('arrange: create Alpha and Beta domains through the API')
  const alpha = []
  for (const [i, term] of ALPHA.entries()) { alpha.push(await post('/nodes', { term, x: i * 200, y: 0 })) }
  const beta = []
  for (const [i, term] of BETA.entries()) { beta.push(await post('/nodes', { term, x: BETA_AT[i][0], y: BETA_AT[i][1] })) }
  const alphaDomain = await post('/domains', { centerId: alpha[0].id })
  const betaDomain = await post('/domains', { centerId: beta[0].id })
  for (const n of alpha.slice(1)) { await post(`/domains/${alphaDomain.id}/members/${n.id}`, {}, 'PUT') }
  for (const n of beta.slice(1)) { await post(`/domains/${betaDomain.id}/members/${n.id}`, {}, 'PUT') }
  for (const n of alpha.slice(1)) { await post('/edges', { sourceId: alpha[0].id, targetId: n.id }) }
  for (const n of beta.slice(1)) { await post('/edges', { sourceId: beta[0].id, targetId: n.id }) }

  await page.goto(run.WEB_URL)
  const select = page.locator('header select')
  await select.waitFor()

  step('choose the Alpha domain in the Domain select')
  await select.selectOption({ label: 'Qzxv Alpha (3)' })
  await g.waitNode({ term: 'Qzxv Alpha one' })
  await page.waitForTimeout(800)
  await s.capture('alpha-domain')

  step('switch to the Beta domain in the Domain select')
  await select.selectOption({ label: 'Qzxv Beta (5)' })
  await g.waitNode({ term: 'Qzxv Beta four' }, 'attached')
  await page.waitForTimeout(1200)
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
  const center = stored[0]
  const ring = stored.slice(1).map((n) => Math.round(Math.hypot(n.x - center.x, n.y - center.y)))
  step(`distance of each Beta member from the Beta center: ${ring.join(', ')}`)
  // radialLayout puts every one-hop member on the first ring, at least RING_GAP (190) out. Stored
  // positions are top-left corners, so node widths spread the measured distances a little.
  expect(Math.min(...ring) >= 150 && Math.max(...ring) - Math.min(...ring) <= 40, 'the Beta members sit on one ring around the Beta center')
  ok = true
} catch (e) {
  step(`error: ${e.message}`)
  await s.capture('failure')
} finally {
  await s.close(ok)
}
process.exit(ok ? 0 : 1)
