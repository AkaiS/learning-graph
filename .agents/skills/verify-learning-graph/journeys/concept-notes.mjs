import { expect, loadRun, session } from '../scripts/lib.mjs'
import { graph } from '../scripts/graph.mjs'

const TERM = 'Qzxv verify concept'
const NOTE = 'Verification note: written from the Notes tab.'
const QUESTION = 'Verification question: does it persist?'
const RENAMED = 'Qzxv renamed concept'
const run = loadRun(process.argv[2])
const s = await session(run, 'concept-notes')
const { page, step } = s
const g = graph(page)
let ok = false
try {
  await page.goto(run.WEB_URL)
  await page.getByPlaceholder('New concept').waitFor()
  await s.capture('empty-graph')

  step(`fill "New concept" with "${TERM}", click Add`)
  await page.getByPlaceholder('New concept').fill(TERM)
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('heading', { name: TERM, level: 2 }).waitFor()
  await g.waitNode({ term: TERM })
  await s.capture('concept-added')

  step('Notes tab: type the note, click Save')
  await page.getByRole('tab', { name: /^Notes/ }).click()
  await page.getByPlaceholder(`Write what you understand about ${TERM} in your own words…`).fill(NOTE)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText(NOTE).waitFor()
  await page.getByRole('tab', { name: 'Notes 1' }).waitFor()
  await s.capture('note-saved')

  step('Questions tab: type a question, press Enter')
  await page.getByRole('tab', { name: /^Questions/ }).click()
  const qBox = page.getByPlaceholder(`Ask a question about ${TERM}…`)
  await qBox.fill(QUESTION)
  await qBox.press('Enter')
  await page.getByText(QUESTION).waitFor()
  await page.getByRole('tab', { name: 'Questions 1' }).waitFor()
  const nodeId = (await s.api('/graph')).nodes.find((n) => n.term === TERM).id
  const questions = await s.api(`/nodes/${nodeId}/questions`)
  expect(questions.length === 1 && questions[0].text === QUESTION, 'GET /api/nodes/:id/questions returns the question')
  await s.capture('question-saved')

  step('delete the question (hover, Delete, accept the confirm)')
  let confirmText = null
  page.once('dialog', (d) => { confirmText = d.message(); d.accept() })
  await page.getByText(QUESTION).hover()
  await page.getByRole('button', { name: 'Delete', exact: true }).click()
  await page.getByRole('tab', { name: 'Questions 0' }).waitFor()
  expect(confirmText === 'Delete this question?', `confirm text (got ${confirmText})`)
  expect((await s.api(`/nodes/${nodeId}/questions`)).length === 0, 'the question is deleted on the server')
  await s.capture('question-deleted')

  step(`rename through Node settings to "${RENAMED}"`)
  await page.getByRole('button', { name: 'Node settings' }).click()
  const name = page.getByRole('textbox', { name: 'Concept name' })
  expect((await name.inputValue()) === TERM, 'Concept name shows the current term')
  await name.fill(RENAMED)
  await name.press('Enter')
  await page.keyboard.press('Escape')
  await page.getByRole('heading', { name: RENAMED, level: 2 }).waitFor()
  await g.waitNode({ term: RENAMED })
  await s.capture('renamed')

  step('reload, select the concept node, confirm the note is still there')
  await page.reload()
  await g.click({ term: RENAMED })
  await page.getByRole('tab', { name: /^Notes/ }).click()
  await page.getByText(NOTE).waitFor()
  await s.capture('after-reload')

  const graph = await s.api('/graph')
  const node = graph.nodes.find((n) => n.term === RENAMED)
  expect(node && !graph.nodes.some((n) => n.term === TERM), 'GET /api/graph lists the concept under its new term')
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
