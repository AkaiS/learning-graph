import { expect, loadRun, session } from '../scripts/lib.mjs'
import { graph } from '../scripts/graph.mjs'

// Phone: opening an edge's define sheet from Practice ends an unfinished Connect, so the next
// node tap selects that node and creates no edge.
const run = loadRun(process.argv[2])
const s = await session(run, 'phone-connect-define', { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, hasTouch: true, isMobile: true })
const { page, step } = s
const g = graph(page)
const [A, B, C] = ['Qzxv A', 'Qzxv B', 'Qzxv C']
const nav = page.getByRole('navigation', { name: 'Screens' })
const banner = page.getByText(`Tap the node “${A}” points at`)
let ok = false
try {
  step('arrange through the API: understood concepts A and B, an undefined edge A -> B, and a concept C')
  const create = (term, x, y) => s.arrange('POST', '/nodes', { term, x, y, autoResolveWikipedia: false })
  const a = await create(A, 0, 0)
  const b = await create(B, 0, 300)
  // Beside the A -> B line: on the line, the edge takes the tap.
  const c = await create(C, 200, 150)
  const ab = await s.arrange('POST', '/edges', { sourceId: a.id, targetId: b.id })
  for (const n of [a, b]) {
    await s.arrange('POST', `/nodes/${n.id}/notes`, { text: 'A note.' })
    await s.arrange('PUT', `/nodes/${n.id}/understood`)
  }
  await page.goto(run.WEB_URL)
  await nav.getByRole('button', { name: /^Graph/ }).tap()
  await g.waitNode(a.id)
  await g.settle()

  step('start Connect from A: the banner shows')
  await g.tap(a.id)
  await page.getByRole('button', { name: 'Connect to another concept' }).tap()
  await banner.waitFor()
  await s.capture('connecting')

  step('leave Graph and return: the banner still shows, with Cancel')
  await nav.getByRole('button', { name: /^Read/ }).tap()
  await nav.getByRole('button', { name: /^Graph/ }).tap()
  await banner.waitFor()
  expect(await page.getByRole('button', { name: 'Cancel', exact: true }).isVisible(), 'the banner offers Cancel')

  step('open the undefined edge A -> B from Practice: its define sheet opens')
  await nav.getByRole('button', { name: /^Practice/ }).tap()
  await page.locator('[data-phone-screen=panel]').getByRole('button').filter({ hasText: `${A} → ${B}` }).tap()
  await page.getByPlaceholder(`How does ${A} relate to ${B}?`).waitFor()
  await page.evaluate(() => document.activeElement?.blur())
  await nav.waitFor()
  await g.settle()
  expect(!(await banner.isVisible()), 'the define sheet shows no Connect banner')
  await s.capture('define-sheet')

  step('tap C: C is selected and no edge is created')
  await g.tap(c.id)
  // Long enough for a wrong POST /edges to be stored before the API read.
  await page.waitForTimeout(1200)
  await s.capture('after-tapping-c')
  const { edges } = await s.api('/graph')
  expect(!edges.some((e) => e.sourceId === a.id && e.targetId === c.id), 'GET /graph has no edge A -> C')
  expect(edges.length === 1 && edges[0].id === ab.id, 'GET /graph has only the edge A -> B')
  await page.getByRole('heading', { name: C, level: 2 }).waitFor({ timeout: 5000 })
  expect(new URL(page.url()).searchParams.get('node') === c.id, 'the URL selects C')
  ok = true
} catch (err) {
  console.error(err)
  await s.capture('failure').catch(() => {})
} finally {
  await s.close(ok)
}
process.exit(ok ? 0 : 1)
