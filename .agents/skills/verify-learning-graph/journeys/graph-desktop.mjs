// Journey: desktop graph interactions, renderer-independent. Every graph selector goes through
// scripts/graph.mjs; the assertions read stored state (GET /api/graph) and on-screen geometry.
// Covers: fitView on load, add placement, select highlight and fade, edge click and the anchor
// rule, a click on a faded edge, empty-pane deselect, drag saves position and edges follow,
// zoom buttons, wheel zoom, drag pan, pan to an offscreen selection, double-click lookup,
// Delete on a node (with confirm) and Backspace on an edge.
// Usage: node .agents/skills/verify-learning-graph/journeys/graph-desktop.mjs RUN_DIR
import { expect, loadRun, session } from '../scripts/lib.mjs'
import { graph } from '../scripts/graph.mjs'

const run = loadRun(process.argv[2])
const s = await session(run, 'graph-desktop')
const { page, step } = s
const g = graph(page)
const post = async (route, body, method = 'POST') => {
  const res = await fetch(`${run.API_URL}${route}`, { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!res.ok) { throw new Error(`${method} ${route}: ${res.status} ${await res.text()}`) }
  return res.json()
}
const settle = () => page.waitForTimeout(600) // setCenter and fitView animate for 300-400 ms
const inside = (b, p, slack = 1) => b.x >= p.x - slack && b.y >= p.y - slack && b.x + b.width <= p.x + p.width + slack && b.y + b.height <= p.y + p.height + slack
const near = (a, b, tol) => Math.abs(a - b) <= tol
const rgb = (s) => s.replace(/\s/g, '')
const LIT = 'rgb(59,130,246)'
const CHOSEN = 'rgb(29,78,216)'
let ok = false
try {
  step('arrange through the API (feature precondition): four article-less nodes, edges A→B, A→C, C→D (described)')
  const nodes = {}
  for (const [k, term, x, y] of [['A', 'Qzxv graph A', 0, 0], ['B', 'Qzxv graph B', 320, 0], ['C', 'Qzxv graph C', 0, 220], ['D', 'Qzxv graph D', 320, 220]]) {
    nodes[k] = await post('/nodes', { term, x, y })
  }
  const edge = async (a, b) => post('/edges', { sourceId: nodes[a].id, targetId: nodes[b].id })
  const AB = await edge('A', 'B')
  const AC = await edge('A', 'C')
  const CD = await edge('C', 'D')
  await post(`/edges/${CD.id}`, { description: 'Qzxv C leads to Qzxv D' }, 'PATCH')

  await page.goto(run.WEB_URL)
  for (const n of Object.values(nodes)) { await g.waitNode(n.id) }
  await settle()

  step('fitView on load: every node is inside the graph pane')
  const pane = await g.paneBox()
  for (const n of Object.values(nodes)) { expect(inside(await g.nodeBox(n.id), pane), `${n.term} inside the pane after load`) }
  expect((await g.edgeCount()) === 3, '3 edges drawn')
  const cdBefore = await g.edgeLook(CD.id)
  expect(cdBefore.label === 'Qzxv C leads to Qzxv D', `C→D label shown with nothing selected (got ${cdBefore.label})`)
  await s.capture('loaded')

  step('add from the toolbar: the new node lands at the centre of the pane')
  await page.getByPlaceholder('New concept').fill('Qzxv graph new')
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  let added
  for (let i = 0; i < 50 && !added; i++) {
    added = (await s.api('/graph')).nodes.find((n) => n.term === 'Qzxv graph new')
    if (!added) { await page.waitForTimeout(100) }
  }
  expect(added, 'GET /api/graph has the new node')
  await g.waitNode(added.id)
  await settle()
  const nb = await g.nodeBox(added.id)
  step(`new node centre (${Math.round(nb.cx)}, ${Math.round(nb.cy)}), pane centre (${Math.round(pane.cx)}, ${Math.round(pane.cy)})`)
  expect(near(nb.cx, pane.cx, 12) && near(nb.cy, pane.cy, 12), 'new node is centred in the pane')
  expect(await page.getByRole('textbox', { name: 'Concept name' }).inputValue() === 'Qzxv graph new', 'new node is selected')
  await s.capture('added-centred')
  await g.fitView()
  await settle()

  step('click node A: focus ring on A, its edges lit, the other edge faded without its label')
  await g.click(nodes.A.id)
  await page.getByRole('textbox', { name: 'Concept name' }).waitFor()
  expect(await g.focusedNodeId() === nodes.A.id, 'A has the focus ring')
  for (const e of [AB, AC]) {
    const look = await g.edgeLook(e.id)
    expect(look.opacity === 1 && rgb(look.stroke) === LIT, `edge ${e.id} incident to A is lit (${JSON.stringify(look)})`)
  }
  const cdFaded = await g.edgeLook(CD.id)
  expect(cdFaded.opacity < 0.5 && cdFaded.label === null, `C→D is faded and its label hidden (${JSON.stringify(cdFaded)})`)
  await s.capture('node-selected')

  step('click edge A→B: edge panel opens, A keeps focus, B is the partner, A→B drawn as chosen')
  await g.clickEdge(AB.id)
  await page.getByText('Qzxv graph A', { exact: true }).and(page.locator('button')).waitFor()
  await page.getByRole('button', { name: 'Reverse direction' }).waitFor()
  expect(await g.focusedNodeId() === nodes.A.id, 'A keeps the focus ring (anchor rule)')
  expect(await g.partnerNodeId() === nodes.B.id, 'B gets the partner outline')
  expect(rgb((await g.edgeLook(AB.id)).stroke) === CHOSEN, 'A→B is drawn in the chosen colour')
  await s.capture('edge-selected-anchor')

  step('click the faded edge C→D: it is selected and the anchor clears')
  await g.clickEdge(CD.id)
  await page.getByPlaceholder('How does Qzxv graph C relate to Qzxv graph D?').waitFor()
  expect(await g.focusedNodeId() === null, 'no node keeps the focus ring')
  await s.capture('faded-edge-selected')

  step('click the empty pane: nothing is selected')
  await g.clickEmpty()
  await page.getByText('Select a node in the graph, or add one', { exact: false }).waitFor()
  expect(await g.focusedNodeId() === null, 'no focus ring after a pane click')

  step('drag node D: its stored position changes and edge C→D follows it')
  const vp0 = await g.viewport()
  const storedBefore = (await s.api('/graph')).nodes.find((n) => n.id === nodes.D.id)
  const dBefore = await g.nodeBox(nodes.D.id)
  const lineBefore = await g.edgeLine(CD.id)
  // Drag toward the pane centre: near the pane's edge React Flow auto-pans, which adds to the move.
  const dx = Math.sign(pane.cx - dBefore.cx) * 140
  const dy = Math.sign(pane.cy - dBefore.cy) * 90
  await g.drag(nodes.D.id, dx, dy)
  await page.waitForTimeout(400)
  const stored = (await s.api('/graph')).nodes.find((n) => n.id === nodes.D.id)
  const dAfter = await g.nodeBox(nodes.D.id)
  const moved = { x: (stored.x - storedBefore.x) * vp0.zoom, y: (stored.y - storedBefore.y) * vp0.zoom }
  step(`zoom ${vp0.zoom.toFixed(3)}; pointer moved (${dx}, ${dy}); node drawn moved (${Math.round(dAfter.x - dBefore.x)}, ${Math.round(dAfter.y - dBefore.y)}); stored move × zoom (${Math.round(moved.x)}, ${Math.round(moved.y)})`)
  expect(near(moved.x, dAfter.x - dBefore.x, 2) && near(moved.y, dAfter.y - dBefore.y, 2), 'the saved position matches where the node is drawn')
  expect(Math.abs(moved.x) > Math.abs(dx) * 0.8 && Math.abs(moved.y) > Math.abs(dy) * 0.8, 'the node followed the pointer (React Flow drops the first pointer step)')
  const lineAfter = await g.edgeLine(CD.id)
  const onBorder = (p, b) => p.x >= b.x - 3 && p.x <= b.x + b.width + 3 && p.y >= b.y - 3 && p.y <= b.y + b.height + 3
  expect(onBorder(lineBefore.end, dBefore) && onBorder(lineAfter.end, dAfter), 'C→D ends on D’s border before and after the drag')
  expect(Math.hypot(lineAfter.end.x - lineBefore.end.x, lineAfter.end.y - lineBefore.end.y) > 60, 'the D end of C→D moved with D')
  await s.capture('dragged')

  step('zoom buttons, wheel zoom and drag pan change the viewport')
  const z0 = (await g.viewport()).zoom
  await g.zoomIn(); await settle()
  const z1 = (await g.viewport()).zoom
  await g.zoomOut(); await settle()
  const z2 = (await g.viewport()).zoom
  expect(z1 > z0 * 1.05 && z2 < z1 / 1.05, `Zoom In then Zoom Out (${z0.toFixed(3)} → ${z1.toFixed(3)} → ${z2.toFixed(3)})`)
  await g.wheel(-400); await settle()
  const z3 = (await g.viewport()).zoom
  expect(z3 > z2 * 1.05, `wheel up zooms in (${z2.toFixed(3)} → ${z3.toFixed(3)})`)
  const p0 = await g.viewport()
  await g.dragPan(120, 60)
  const p1 = await g.viewport()
  expect(near(p1.x - p0.x, 120, 3) && near(p1.y - p0.y, 60, 3), `drag pan moves the viewport by the drag (${Math.round(p1.x - p0.x)}, ${Math.round(p1.y - p0.y)})`)
  await g.click(nodes.B.id)
  expect(await g.focusedNodeId() === nodes.B.id, 'a node is still clickable after zoom and pan')
  await g.fitView(); await settle()
  for (const n of [nodes.A, nodes.B, nodes.C, nodes.D, added]) { expect(inside(await g.nodeBox(n.id), pane), `${n.term} inside the pane after Fit View`) }

  step('pan to an offscreen selection: select A from the edge panel after panning A out of view')
  await g.clickEdge(AB.id)
  await page.getByRole('button', { name: 'Reverse direction' }).waitFor()
  await g.dragPan(-Math.round(pane.width * 0.45), 0)
  await g.dragPan(-Math.round(pane.width * 0.45), 0)
  expect(!inside(await g.nodeBox(nodes.A.id), pane), 'A is out of view before the selection')
  const zBeforePan = (await g.viewport()).zoom
  await page.getByRole('button', { name: 'Qzxv graph A', exact: true }).click()
  await settle()
  expect(inside(await g.nodeBox(nodes.A.id), pane), 'selecting A pans it into view')
  expect(near((await g.viewport()).zoom, zBeforePan, 1e-3), 'the pan keeps the zoom')
  await s.capture('panned-to-selection')
  await g.fitView(); await settle()

  step('double-click an article-less node: a Wikipedia lookup runs and reports no match')
  await g.dblclick(nodes.B.id)
  await page.getByText('No Wikipedia article found for "Qzxv graph B"').waitFor({ timeout: 15000 })
  await s.capture('dblclick-lookup')

  step('Delete on a selected node: confirm, then the node and its edge are gone')
  await g.click(nodes.D.id)
  await page.getByRole('textbox', { name: 'Concept name' }).waitFor()
  let confirmText = null
  page.once('dialog', (d) => { confirmText = d.message(); void d.accept() })
  await g.node(nodes.D.id).focus()
  await page.keyboard.press('Delete')
  await page.waitForTimeout(600)
  expect(confirmText === 'Delete "Qzxv graph D"? Its notes and edges are deleted too.', `confirm text (${confirmText})`)
  let after = await s.api('/graph')
  expect(!after.nodes.some((n) => n.id === nodes.D.id) && !after.edges.some((e) => e.id === CD.id), 'D and C→D deleted')

  step('Backspace on a selected edge deletes it without a confirm')
  await g.clickEdge(AC.id)
  await page.getByRole('button', { name: 'Reverse direction' }).waitFor()
  let dialogs = 0
  const count = () => { dialogs++ }
  page.on('dialog', count)
  await page.keyboard.press('Backspace')
  await page.waitForTimeout(600)
  page.off('dialog', count)
  after = await s.api('/graph')
  expect(!after.edges.some((e) => e.id === AC.id) && dialogs === 0, 'A→C deleted with no dialog')
  expect(after.edges.some((e) => e.id === AB.id), 'A→B is untouched')
  await s.capture('deleted')

  step(`stored: ${after.nodes.length} nodes, ${after.edges.length} edges after the journey`)
  ok = true
} catch (err) {
  console.error(err)
  await s.capture('failure').catch(() => {})
} finally {
  await s.close(ok)
}
process.exit(ok ? 0 : 1)
