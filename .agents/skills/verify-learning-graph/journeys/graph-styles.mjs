// Journey: what a graph node shows. NodeStatus colours against the legend swatches, the mastery
// StageBadge (not held, then held), the Domain centre style, the boundary line, and keyboard
// focus on nodes. State is arranged through the API and the run's SQLite file, so no Claude call runs.
// Usage: node .agents/skills/verify-learning-graph/journeys/graph-styles.mjs RUN_DIR
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { expect, loadRun, session } from '../scripts/lib.mjs'
import { graph } from '../scripts/graph.mjs'

const run = loadRun(process.argv[2])
const db = path.join(process.argv[2], 'state/learning-graph.db')
const sql = (q) => execFileSync('sqlite3', [db, q], { encoding: 'utf8' })
const s = await session(run, 'graph-styles')
const { page, step } = s
const g = graph(page)
const call = async (method, route, body) => {
  const res = await fetch(`${run.API_URL}${route}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
  if (!res.ok) { throw new Error(`${method} ${route}: ${res.status} ${await res.text()}`) }
  return res.status === 204 ? null : res.json()
}
const look = (id) => g.node(id).evaluate((el) => {
  const cs = getComputedStyle(el)
  return { borderStyle: cs.borderTopStyle, borderColor: cs.borderTopColor, borderWidth: cs.borderTopWidth, background: cs.backgroundColor, fontWeight: Number(cs.fontWeight), text: el.innerText }
})
const swatch = (hint) => page.getByTitle(hint, { exact: true }).locator('span').first().evaluate((el) => {
  const cs = getComputedStyle(el)
  return { borderStyle: cs.borderTopStyle, borderColor: cs.borderTopColor, background: cs.backgroundColor }
})
const HINT = {
  unexplained: 'You haven’t written a note yet',
  explained: 'You’ve written notes. Click “Check understanding” when you’re ready',
  needs_work: 'Your last understanding check found uncovered parts. Fill them in or mark understood anyway',
  understood: 'You marked this understood. Practice tests your understanding',
}
let ok = false
try {
  step('arrange: one node per NodeStatus (notes, understood flag, a stored check with a gap) and a Recalled mastery card')
  const n = {}
  for (const k of ['none', 'notes', 'understood', 'gaps']) { n[k] = await call('POST', '/nodes', { term: `Qzxv style ${k}`, x: ['none', 'notes', 'understood', 'gaps'].indexOf(k) * 220, y: 0 }) }
  for (const k of ['notes', 'understood', 'gaps']) { await call('POST', `/nodes/${n[k].id}/notes`, { text: `Qzxv note for ${k}` }) }
  await call('PUT', `/nodes/${n.understood.id}/understood`)
  const check = JSON.stringify({ totalCore: 2, coveredCount: 1, gaps: [{ sourceClaimId: 'qzxv', status: 'uncovered', sourcePassage: { articleTitle: 'Qzxv', section: 'Introduction', quote: 'qzxv' } }] })
  sql(`update nodes set last_understanding_check = '${check}' where id = '${n.gaps.id}';`)
  const now = new Date()
  const due = new Date(now.getTime() + 3 * 864e5).toISOString()
  sql(`insert into mastery (target_kind, target_id, stage, streak, last_passed_at, due_at, stability, stability_fast, difficulty, reps, lapses, state, schedule_status, learning_step, scheduled_days, last_review_at) values ('node', '${n.understood.id}', 'recalled', 1, '${now.toISOString()}', '${due}', 3, 3, 5, 1, 0, 2, 'review', 0, 3, '${now.toISOString()}');`)
  const practice = await s.api('/practice')
  for (const [k, want] of [['none', 'unexplained'], ['notes', 'explained'], ['understood', 'understood'], ['gaps', 'needs_work']]) {
    expect(practice.nodeStatus[n[k].id] === want, `GET /api/practice nodeStatus of ${k} is ${want} (got ${practice.nodeStatus[n[k].id]})`)
  }

  await page.goto(run.WEB_URL)
  for (const k of Object.keys(n)) { await g.waitNode(n[k].id) }
  await page.waitForTimeout(500)

  step('NodeStatus colours: each node is drawn like its legend swatch')
  const L = {}
  for (const k of Object.keys(n)) { L[k] = await look(n[k].id) }
  const W = {}
  for (const [k, st] of [['none', 'unexplained'], ['notes', 'explained'], ['understood', 'understood'], ['gaps', 'needs_work']]) { W[k] = await swatch(HINT[st]) }
  step(`nodes ${JSON.stringify(L)}`)
  step(`swatches ${JSON.stringify(W)}`)
  expect(L.none.borderStyle === 'dashed' && W.none.borderStyle === 'dashed', 'No notes: dashed border, like its swatch')
  expect(L.notes.borderStyle === 'solid', 'Has notes: solid border')
  for (const k of ['understood', 'gaps']) {
    expect(L[k].borderColor === W[k].borderColor && L[k].background === W[k].background, `${k}: border and fill match the legend swatch`)
  }
  expect(L.understood.borderColor !== L.gaps.borderColor && L.notes.borderColor !== L.understood.borderColor, 'the four statuses are told apart')

  step('StageBadge: a Recalled badge inside the node, dashed until held, filled once held')
  const notHeld = page.getByTitle('Recalled: pass it again on a later day to hold it', { exact: true })
  await notHeld.waitFor()
  const nb = await g.nodeBox(n.understood.id)
  const bb = await notHeld.boundingBox()
  expect(bb.x >= nb.x && bb.y >= nb.y && bb.x + bb.width <= nb.x + nb.width && bb.y + bb.height <= nb.y + nb.height, 'the badge is drawn inside its node')
  expect((await page.getByTitle(/^Recalled:/).count()) === 1, 'only the node with a card has a badge')
  sql(`update mastery set streak = 2 where target_id = '${n.understood.id}';`)
  await page.reload()
  await page.getByTitle('Recalled: passed on two different days', { exact: true }).waitFor()
  await s.capture('statuses-and-badge')

  step('Domain centre and boundary line: a centre node and a member whose cached article names another series')
  const center = await call('POST', '/nodes', { term: 'Qzxv style center', x: 0, y: 200 })
  const member = await call('POST', '/nodes', { term: 'Qzxv style member', x: 260, y: 200 })
  sql(`insert into articles (title, html, canonical_url, fetched_at) values ('Qzxv_side', '<table><tr><th class="sidebar-title"><a href="./Qzxv_series">Qzxv series</a></th></tr></table>', 'https://example.invalid/Qzxv_side', '${now.toISOString()}'); update nodes set article_title = 'Qzxv side' where id = '${member.id}';`)
  const domain = await call('POST', '/domains', { centerId: center.id })
  await call('PUT', `/domains/${domain.id}/members/${member.id}`)
  const stored = (await s.api('/graph')).domains.find((d) => d.id === domain.id)
  expect(stored.boundary[member.id]?.includes('Qzxv series'), `GET /api/graph lists the member as a boundary node (${JSON.stringify(stored.boundary)})`)
  await page.reload()
  await g.waitNode(center.id)
  await page.waitForTimeout(800)
  const c = await look(center.id)
  const m = await look(member.id)
  step(`centre ${JSON.stringify(c)}; member ${JSON.stringify(m)}`)
  expect(c.fontWeight >= 600 && parseFloat(c.borderWidth) >= 2 && parseFloat(c.borderWidth) > parseFloat(m.borderWidth), 'the centre is bold with a thicker border')
  expect(m.text.includes('↔ Qzxv series'), 'the member shows the boundary line')
  await s.capture('domain-center-boundary')

  step('keyboard: Tab reaches graph nodes; record what Enter and the arrow keys do today')
  await page.locator('body').click({ position: { x: 5, y: 5 } })
  let focused = null
  for (let i = 0; i < 60 && !focused; i++) {
    await page.keyboard.press('Tab')
    focused = await page.evaluate(() => {
      const el = document.activeElement
      return el?.getAttribute('aria-roledescription') === 'node' ? { id: el.dataset.id, role: el.getAttribute('role'), name: el.getAttribute('aria-label') } : null
    })
  }
  expect(focused, 'Tab reaches a graph node')
  step(`focused node: ${JSON.stringify(focused)} (an empty name means a screen reader hears no term)`)
  await page.keyboard.press('Enter')
  await page.waitForTimeout(300)
  step(`after Enter: focus ring on ${await g.focusedNodeId()}, Concept name field shown: ${(await page.getByRole('textbox', { name: 'Concept name' }).count()) > 0}`)
  const kb0 = await g.nodeBox(focused.id)
  const kbStored0 = (await s.api('/graph')).nodes.find((x) => x.id === focused.id)
  for (let i = 0; i < 4; i++) { await page.keyboard.press('ArrowRight') }
  await page.waitForTimeout(500)
  const kb1 = await g.nodeBox(focused.id)
  const kbStored1 = (await s.api('/graph')).nodes.find((x) => x.id === focused.id)
  step(`after 4 × ArrowRight: drawn x moved ${Math.round(kb1.x - kb0.x)} px, stored x moved ${kbStored1.x - kbStored0.x}`)
  ok = true
} catch (err) {
  console.error(err)
  await s.capture('failure').catch(() => {})
} finally {
  await s.close(ok)
}
process.exit(ok ? 0 : 1)
