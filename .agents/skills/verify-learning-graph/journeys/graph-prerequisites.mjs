// Journey: the Prerequisites view draws confirmed prerequisites as arrows in rows, each
// prerequisite above what builds on it, and learn-together pairs as dashed lines. The view is
// read-only, fits on switch, and leaves the saved My edges layout alone.
// Prerequisite rows are arranged by writing the run's SQLite file: no API route creates one,
// and Find prerequisites needs nodes with Wikipedia articles.
// Usage: node .agents/skills/verify-learning-graph/journeys/graph-prerequisites.mjs RUN_DIR
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import { expect, loadRun, session } from '../scripts/lib.mjs'
import { graph } from '../scripts/graph.mjs'

const run = loadRun(process.argv[2])
const db = path.join(process.argv[2], 'state/learning-graph.db')
const s = await session(run, 'graph-prerequisites')
const { page, step } = s
const g = graph(page)
const post = async (route, body) => {
  const res = await fetch(`${run.API_URL}${route}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
  if (!res.ok) { throw new Error(`POST ${route}: ${res.status} ${await res.text()}`) }
  return res.json()
}
const settle = () => page.waitForTimeout(700) // the view switch fits after 50 ms and animates 300 ms
const inside = (b, p) => b.x >= p.x - 1 && b.y >= p.y - 1 && b.x + b.width <= p.x + p.width + 1 && b.y + b.height <= p.y + p.height + 1
let ok = false
try {
  step('arrange: six article-less nodes; a user edge A→F; prerequisite rows A→B, B→C (confirmed) and D~E (learn together)')
  const n = {}
  for (const [k, x, y] of [['A', 0, 0], ['B', 260, 120], ['C', -200, 260], ['D', 420, -80], ['E', 600, 200], ['F', -380, -40]]) {
    n[k] = await post('/nodes', { term: `Qzxv prereq ${k}`, x, y })
  }
  const userEdge = await post('/edges', { sourceId: n.A.id, targetId: n.F.id })
  const now = new Date().toISOString()
  const row = (a, b, status, verdict) => {
    const id = randomUUID()
    const pair = [n[a].id, n[b].id].sort().join(':')
    return { id, sql: `insert into prerequisites (id, pair_key, prerequisite_id, dependent_id, refs_b_to_a, refs_a_to_b, status, verdict, created_at) values ('${id}', '${pair}', '${n[a].id}', '${n[b].id}', 3, 0, '${status}', '${verdict}', '${now}');` }
  }
  const rows = { AB: row('A', 'B', 'confirmed', 'prerequisite'), BC: row('B', 'C', 'confirmed', 'prerequisite'), DE: row('D', 'E', 'rejected', 'mutual') }
  execFileSync('sqlite3', [db, Object.values(rows).map((r) => r.sql).join('\n')])
  const listed = await s.api('/prerequisites')
  expect(listed.filter((p) => p.status === 'confirmed').length === 2, 'GET /api/prerequisites lists the 2 confirmed rows')

  await page.goto(run.WEB_URL)
  for (const k of Object.keys(n)) { await g.waitNode(n[k].id) }
  await settle()
  const before = (await s.api('/graph')).nodes

  step('switch to Prerequisites: read-only tab state, fitted, and only prerequisite lines drawn')
  await page.getByRole('tab', { name: 'Prerequisites', exact: true }).click()
  await settle()
  expect(await page.getByRole('tab', { name: 'Prerequisites', exact: true }).getAttribute('aria-selected') === 'true', 'Prerequisites tab selected')
  expect((await page.getByRole('button', { name: 'Tidy', exact: true }).count()) === 0, 'Tidy is hidden')
  const pane = await g.paneBox()
  for (const k of Object.keys(n)) { expect(inside(await g.nodeBox(n[k].id), pane), `${n[k].term} inside the pane after the switch`) }
  const lines = await g.lines()
  step(`lines: ${JSON.stringify(lines.map((l) => ({ s: l.source?.slice(0, 4), t: l.target?.slice(0, 4), dashed: l.dashed, arrow: l.arrow })))}`)
  const line = (a, b) => lines.find((l) => (l.source === n[a].id && l.target === n[b].id) || (l.source === n[b].id && l.target === n[a].id))
  expect(lines.length === 3, `3 lines drawn (got ${lines.length}); the user edge A→F is not`)
  expect(line('A', 'B')?.arrow && !line('A', 'B').dashed && line('A', 'B').source === n.A.id, 'A→B is a solid arrow from the prerequisite')
  expect(line('B', 'C')?.arrow && !line('B', 'C').dashed, 'B→C is a solid arrow')
  expect(line('D', 'E')?.dashed && !line('D', 'E').arrow, 'D~E is a dashed line with no arrow')
  expect(!line('A', 'F'), 'the user edge is not drawn')
  await s.capture('prerequisites-view')

  step('rows: each prerequisite is drawn above what builds on it; D and E share a row; F (no prerequisite) is in the bottom row')
  const box = {}
  for (const k of Object.keys(n)) { box[k] = await g.nodeBox(n[k].id) }
  expect(box.A.y + box.A.height < box.B.y, 'A is above B')
  expect(box.B.y + box.B.height < box.C.y, 'B is above C')
  expect(Math.abs(box.D.y - box.E.y) <= 1, 'D and E share a row')
  expect(box.F.y >= box.C.y - 1, 'F is in the bottom row')

  step('read-only: a click on a line selects nothing, a drag saves nothing, Delete deletes nothing')
  await g.clickEdge(line('A', 'B').id)
  await page.waitForTimeout(300)
  expect((await page.getByRole('button', { name: 'Reverse direction' }).count()) === 0, 'no edge panel after a click on a prerequisite line')
  await g.drag(n.F.id, 60, -40)
  await page.waitForTimeout(400)
  await g.click(n.C.id)
  await page.getByRole('textbox', { name: 'Concept name' }).waitFor()
  let dialogs = 0
  const count = () => { dialogs++ }
  page.on('dialog', count)
  await g.node(n.C.id).focus()
  await page.keyboard.press('Delete')
  await page.waitForTimeout(500)
  page.off('dialog', count)
  const after = await s.api('/graph')
  expect(dialogs === 0 && after.nodes.some((x) => x.id === n.C.id), 'Delete did nothing in the Prerequisites view')
  for (const b of before) {
    const a = after.nodes.find((x) => x.id === b.id)
    expect(a && a.x === b.x && a.y === b.y, `${b.term} keeps its saved position (the view's layout is not saved, drag is off)`)
  }
  expect(after.edges.some((e) => e.id === userEdge.id), 'the user edge still exists')

  step('switch back to My edges: nodes are drawn at their saved positions again')
  await page.getByRole('tab', { name: 'My edges', exact: true }).click()
  await settle()
  const vp = await g.viewport()
  const a = await g.nodeBox(n.A.id)
  for (const k of ['B', 'C', 'D', 'E', 'F']) {
    const b = await g.nodeBox(n[k].id)
    const want = { x: (n[k].x - n.A.x) * vp.zoom, y: (n[k].y - n.A.y) * vp.zoom }
    expect(Math.abs(b.x - a.x - want.x) <= 2 && Math.abs(b.y - a.y - want.y) <= 2, `${n[k].term} is back at its saved offset from A`)
  }
  expect((await g.edgeIds()).includes(userEdge.id), 'the user edge is drawn again')
  await s.capture('my-edges-again')
  ok = true
} catch (err) {
  console.error(err)
  await s.capture('failure').catch(() => {})
} finally {
  await s.close(ok)
}
process.exit(ok ? 0 : 1)
