// Journey: phone graph gestures in a 412x915 touch context. Add placement and the free-spot
// grid, tap-select highlight, edge tap targets (lit vs faded), one-finger pan, two-finger pinch,
// the 0.05 minimum zoom, no node drag on phone, and pane tap to deselect.
// Every node is a Qzxv term with no article, so nothing calls Claude.
// Usage: node .agents/skills/verify-learning-graph/journeys/graph-phone.mjs RUN_DIR
import { expect, loadRun, session } from '../scripts/lib.mjs'
import { graph, touch } from '../scripts/graph.mjs'

const run = loadRun(process.argv[2])
const s = await session(run, 'graph-phone', { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, hasTouch: true, isMobile: true })
const { page, step } = s
const g = graph(page)
const post = async (route, body) => {
  const res = await fetch(`${run.API_URL}${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!res.ok) { throw new Error(`POST ${route}: ${res.status} ${await res.text()}`) }
  return res.json()
}
const settle = () => page.waitForTimeout(600)
const near = (a, b, tol) => Math.abs(a - b) <= tol
const nav = page.getByRole('navigation', { name: 'Screens' })
const selectionBar = page.getByRole('toolbar', { name: 'Selection' })
const storedNode = async (id) => (await s.api('/graph')).nodes.find((n) => n.id === id)
// A point `off` px from the edge's midpoint, perpendicular to the edge.
const beside = async (edgeId, off) => {
  const { start, end, mid } = await g.edgeLine(edgeId)
  const len = Math.hypot(end.x - start.x, end.y - start.y)
  return { x: mid.x - ((end.y - start.y) / len) * off, y: mid.y + ((end.x - start.x) / len) * off }
}
let ok = false
try {
  step('arrange through the API: A, B, C with edges A→B and C→B')
  const n = {}
  for (const [k, x, y] of [['A', 0, 0], ['B', 320, 0], ['C', 0, 260]]) { n[k] = await post('/nodes', { term: `Qzxv phone ${k}`, x, y }) }
  const AB = await post('/edges', { sourceId: n.A.id, targetId: n.B.id })
  const CB = await post('/edges', { sourceId: n.C.id, targetId: n.B.id })
  await page.goto(run.WEB_URL)
  await nav.getByRole('button', { name: /^Graph/ }).tap()
  for (const k of Object.keys(n)) { await g.waitNode(n[k].id) }
  await settle()
  const t = await touch(page)

  step('add a concept: it lands at the centre of the graph pane; a second one takes a free spot, clear of every node')
  const added = []
  for (const term of ['Qzxv phone new', 'Qzxv phone new2']) {
    // The new node is centred on the pane as it was before the add; the Selection toolbar then shrinks the pane.
    const pane0 = await g.paneBox()
    await page.getByRole('button', { name: 'Add a concept' }).tap()
    await page.getByPlaceholder('New concept').fill(term)
    await page.getByRole('button', { name: 'Add', exact: true }).tap()
    await g.waitNode({ term })
    await settle()
    added.push((await s.api('/graph')).nodes.find((x) => x.term === term))
    const pane = await g.paneBox()
    const b = await g.nodeBox(added.at(-1).id)
    step(`"${term}" centre (${Math.round(b.cx)}, ${Math.round(b.cy)}); pane centre before the add (${Math.round(pane0.cx)}, ${Math.round(pane0.cy)}), after (${Math.round(pane.cx)}, ${Math.round(pane.cy)})`)
    expect(near(b.cx, pane0.cx, 12) && near(b.cy, pane0.cy, 12), `"${term}" is centred on the graph pane as it was before the add`)
    expect(await selectionBar.getByText(term).count() > 0, `"${term}" is selected`)
  }
  const all = (await s.api('/graph')).nodes
  for (const a of added) {
    const clash = all.find((o) => o.id !== a.id && Math.abs(o.x - a.x) < 190 && Math.abs(o.y - a.y) < 70)
    expect(!clash, `"${a.term}" took a free spot: no other node within 190 × 70 of it${clash ? ` (clashes with ${clash.term})` : ''}`)
  }
  await s.capture('added')
  await g.fitView()
  await settle()

  step('tap A: selected, screen stays on Graph, A→B lit and C→B faded')
  await g.tap(n.A.id)
  await selectionBar.getByText('Qzxv phone A').waitFor()
  expect(await page.evaluate(() => location.hash) === '#graph', 'the screen stays on Graph')
  expect((await g.edgeLook(AB.id)).opacity === 1 && (await g.edgeLook(CB.id)).opacity < 0.5, 'A→B lit, C→B faded')
  await s.capture('node-tapped')

  step('edge tap targets: 8 px beside the lit edge selects it; 8 px beside a faded edge misses it')
  const lit8 = await beside(AB.id, 8)
  await page.touchscreen.tap(lit8.x, lit8.y)
  await selectionBar.getByText('Qzxv phone A → Qzxv phone B').waitFor()
  await g.tap(n.A.id)
  await selectionBar.getByText('Qzxv phone A').waitFor()
  const faded8 = await beside(CB.id, 8)
  await page.touchscreen.tap(faded8.x, faded8.y)
  await page.waitForTimeout(400)
  expect((await selectionBar.getByText('Qzxv phone C → Qzxv phone B').count()) === 0, 'a tap 8 px beside the faded edge does not select it')
  await g.tap(n.A.id)
  await selectionBar.getByText('Qzxv phone A').waitFor()
  const lit14 = await beside(AB.id, 14)
  await page.touchscreen.tap(lit14.x, lit14.y)
  await page.waitForTimeout(400)
  const hit14 = (await selectionBar.getByText('Qzxv phone A → Qzxv phone B').count()) > 0
  step(`record: a tap 14 px beside the lit edge ${hit14 ? 'selects it' : 'misses it'} (GraphPane asks for a 32 px phone target; FloatingEdge drops interactionWidth, so 20 px applies)`)

  step('one-finger pan moves the view by the finger and saves nothing')
  await g.tap(n.A.id)
  await selectionBar.getByText('Qzxv phone A').waitFor()
  const a0 = await g.nodeBox(n.A.id)
  const storedA0 = await storedNode(n.A.id)
  const p = await g.emptyPoint()
  await t.pan(p.x, p.y, 60, 60)
  await page.waitForTimeout(300)
  const a1 = await g.nodeBox(n.A.id)
  expect(near(a1.x - a0.x, 60, 3) && near(a1.y - a0.y, 60, 3), `A moved with the finger (${Math.round(a1.x - a0.x)}, ${Math.round(a1.y - a0.y)})`)
  const storedA1 = await storedNode(n.A.id)
  expect(storedA1.x === storedA0.x && storedA1.y === storedA0.y, 'the pan saved no position')

  step('two-finger pinch zooms about the fingers')
  const pane = await g.paneBox()
  const z0 = (await g.viewport()).zoom
  await t.pinch(pane.cx, pane.cy, 100, 200)
  await page.waitForTimeout(300)
  const z1 = (await g.viewport()).zoom
  step(`zoom ${z0.toFixed(3)} → ${z1.toFixed(3)}`)
  expect(z1 / z0 > 1.7 && z1 / z0 < 2.3, 'spreading two fingers to twice the distance about doubles the zoom')

  step('pinching in floors at the phone minimum zoom 0.05')
  for (let i = 0; i < 8; i++) { await t.pinch(pane.cx, pane.cy, 300, 20) }
  await page.waitForTimeout(300)
  const zMin = (await g.viewport()).zoom
  expect(near(zMin, 0.05, 0.005), `minimum zoom is 0.05 (got ${zMin.toFixed(4)})`)
  await s.capture('min-zoom')

  step('a finger drag that starts on a node does not move the node')
  await g.fitView()
  await settle()
  const c0 = await g.nodeBox(n.C.id)
  await t.pan(c0.cx, c0.cy, 80, 40)
  await page.waitForTimeout(400)
  const storedC = await storedNode(n.C.id)
  expect(storedC.x === n.C.x && storedC.y === n.C.y, 'C keeps its saved position')

  step('tap the empty pane: the selection bar closes')
  await g.tap(n.A.id)
  await selectionBar.getByText('Qzxv phone A').waitFor()
  const e = await g.emptyPoint()
  await page.touchscreen.tap(e.x, e.y)
  await page.waitForTimeout(400)
  expect((await selectionBar.count()) === 0, 'no selection bar after a pane tap')
  await s.capture('deselected')
  ok = true
} catch (err) {
  console.error(err)
  await s.capture('failure').catch(() => {})
} finally {
  await s.close(ok)
}
process.exit(ok ? 0 : 1)
