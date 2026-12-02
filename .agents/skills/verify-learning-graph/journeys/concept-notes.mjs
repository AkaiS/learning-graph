// Journey: add a concept from the graph toolbar, write a Note on it, reload, confirm it persisted.
// Usage: node .agents/skills/verify-learning-graph/journeys/concept-notes.mjs RUN_DIR
import { expect, loadRun, session } from '../scripts/lib.mjs'

const TERM = 'Qzxv verify concept' // no Wikipedia match, so no article fetch and no Claude call
const NOTE = 'Verification note: written from the Notes tab.'
const run = loadRun(process.argv[2])
const s = await session(run, 'concept-notes')
const { page, step } = s
let ok = false
try {
  await page.goto(run.WEB_URL)
  await page.getByPlaceholder('New concept').waitFor()
  await s.capture('empty-graph')

  step(`fill "New concept" with "${TERM}", click Add`)
  await page.getByPlaceholder('New concept').fill(TERM)
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  const name = page.getByRole('textbox', { name: 'Concept name' })
  await name.waitFor()
  expect((await name.inputValue()) === TERM, 'Selection tab shows the new concept')
  await page.locator('.react-flow__node', { hasText: TERM }).waitFor()
  await s.capture('concept-added')

  step('Notes tab: type the note, click Save')
  await page.getByRole('tab', { name: /^Notes/ }).click()
  await page.getByPlaceholder(`Write what you understand about ${TERM} in your own words…`).fill(NOTE)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText(NOTE).waitFor()
  await page.getByRole('tab', { name: 'Notes 1' }).waitFor()
  await s.capture('note-saved')

  step('reload, select the concept node, confirm the note is still there')
  await page.reload()
  await page.locator('.react-flow__node', { hasText: TERM }).click()
  await page.getByRole('tab', { name: /^Notes/ }).click()
  await page.getByText(NOTE).waitFor()
  await s.capture('after-reload')

  const graph = await s.api('/graph')
  const node = graph.nodes.find((n) => n.term === TERM)
  expect(node, 'GET /api/graph lists the concept')
  const notes = await s.api(`/nodes/${node.id}/notes`)
  expect(notes.length === 1 && notes[0].text === NOTE && !('anchor' in notes[0]), 'GET /api/nodes/:id/notes returns the note without anchor')
  step(`stored: node ${node.id} articleTitle=${node.articleTitle} notes=${notes.length}`)
  ok = true
} catch (error) {
  step(String(error))
  await s.capture('failure').catch(() => {})
  process.exitCode = 1
} finally {
  await s.close(ok)
}
