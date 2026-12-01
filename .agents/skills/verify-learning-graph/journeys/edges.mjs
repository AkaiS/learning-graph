// Journey: connect two concepts, describe, reverse, delete the edge, and switch graph views.
// Usage: node .agents/skills/verify-learning-graph/journeys/edges.mjs RUN_DIR
import { expect, loadRun, session } from '../scripts/lib.mjs'

const SOURCE = 'Qzxv source'
const TARGET = 'Qzxv target'
const DESCRIPTION = 'Verification edge: source relates to target.'
const run = loadRun(process.argv[2])
const s = await session(run, 'edges')
const { page, step } = s
let ok = false
try {
  await page.goto(run.WEB_URL)
  await page.getByPlaceholder('New concept').waitFor()

  step(`add two concepts: "${SOURCE}" and "${TARGET}"`)
  for (const term of [SOURCE, TARGET]) {
    await page.getByPlaceholder('New concept').fill(term)
    await page.getByRole('button', { name: 'Add', exact: true }).click()
    await page.locator('.react-flow__node', { hasText: term }).waitFor()
  }

  step('click Tidy to separate nodes')
  const tidy = page.getByRole('button', { name: 'Tidy', exact: true })
  await tidy.waitFor()
  expect(!(await tidy.isDisabled()), 'Tidy is enabled with at least 2 nodes')
  await tidy.click()
  await s.capture('two-concepts-tidy')

  step('connect source bottom handle to target top handle')
  const sourceHandle = page.locator(`.react-flow__node:has-text("${SOURCE}") .react-flow__handle.source`)
  const targetHandle = page.locator(`.react-flow__node:has-text("${TARGET}") .react-flow__handle.target`)
  await sourceHandle.dragTo(targetHandle)
  const descBox = page.getByPlaceholder(`How does ${SOURCE} relate to ${TARGET}?`)
  await descBox.waitFor()
  await s.capture('edge-connected')

  step('describe the edge and click Save')
  await descBox.fill(DESCRIPTION)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText('Defined', { exact: true }).waitFor()
  await s.capture('edge-described')

  const g1 = await s.api('/graph')
  const srcNode = g1.nodes.find((n) => n.term === SOURCE)
  const tgtNode = g1.nodes.find((n) => n.term === TARGET)
  const edge1 = g1.edges.find((e) => e.sourceId === srcNode?.id && e.targetId === tgtNode?.id)
  expect(edge1, 'GET /api/graph returns the created edge')
  expect(edge1.description === DESCRIPTION, `edge description persisted (got ${edge1.description})`)

  step('reverse the edge direction')
  await page.getByRole('button', { name: 'Reverse direction' }).click()
  await page.getByPlaceholder(`How does ${TARGET} relate to ${SOURCE}?`).waitFor()
  await s.capture('edge-reversed')

  const g2 = await s.api('/graph')
  const edge2 = g2.edges.find((e) => e.id === edge1.id)
  expect(edge2 && edge2.sourceId === tgtNode.id && edge2.targetId === srcNode.id, 'edge sourceId and targetId swapped')

  step('delete the edge (accepting confirmation dialog)')
  page.once('dialog', (d) => d.accept())
  const deleteBtn = page.getByRole('button', { name: 'Delete edge' })
  await deleteBtn.click()
  await deleteBtn.waitFor({ state: 'hidden' })
  await s.capture('edge-deleted')

  const g3 = await s.api('/graph')
  expect(!g3.edges.some((e) => e.id === edge1.id), 'deleted edge is absent from GET /api/graph')

  step('switch graph view to Prerequisites and back to My edges')
  const prereqTab = page.getByRole('tab', { name: 'Prerequisites', exact: true })
  await prereqTab.click()
  expect((await prereqTab.getAttribute('aria-selected')) === 'true', 'Prerequisites tab is selected')
  expect((await tidy.count()) === 0, 'Tidy button is hidden in Prerequisites view')
  await s.capture('prerequisites-view')

  const myEdgesTab = page.getByRole('tab', { name: 'My edges', exact: true })
  await myEdgesTab.click()
  expect((await myEdgesTab.getAttribute('aria-selected')) === 'true', 'My edges tab is selected')
  await tidy.waitFor()
  await s.capture('my-edges-view')

  step(`stored: edge ${edge1.id} created, described, reversed, deleted; views switched`)
  ok = true
} catch (error) {
  step(String(error))
  await s.capture('failure').catch(() => {})
  process.exitCode = 1
} finally {
  await s.close(ok)
}
