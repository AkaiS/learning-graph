import { expect, loadRun, session } from '../scripts/lib.mjs'
import { graph } from '../scripts/graph.mjs'

// Phone ConceptSheet: overview, write a note in the pager, `write` URL param, per-kind draft
// survives a reload, close.
const run = loadRun(process.argv[2])
const s = await session(run, 'concept-sheet', { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, hasTouch: true, isMobile: true })
const { page, step } = s
const g = graph(page)
const TERM = 'Qzxv sheet concept'
const NOTE = 'Qzxv sheet note text'
const QUESTION_DRAFT = 'Qzxv sheet question draft'
const nav = page.getByRole('navigation', { name: 'Screens' })
const closeButton = page.getByRole('button', { name: 'Close concept' })
let ok = false
try {
  step('arrange through the API: one concept')
  const node = await s.arrange('POST', '/nodes', { term: TERM, x: 0, y: 0 })
  await page.goto(run.WEB_URL)
  await nav.getByRole('button', { name: /^Graph/ }).tap()
  await g.waitNode(node.id)
  await page.waitForTimeout(600)

  step('tap the concept: the sheet opens on its overview')
  await g.tap(node.id)
  await closeButton.waitFor()
  await page.getByText('0 notes · 0 questions').waitFor()
  expect(await page.getByRole('button', { name: 'Write a note' }).isVisible(), 'overview offers Write a note')
  expect(await page.getByRole('button', { name: 'Ask a question' }).isVisible(), 'overview offers Ask a question')
  await s.capture('overview')

  step('Write a note, save it: the note is stored and the pager shows it')
  await page.getByRole('button', { name: 'Write a note' }).tap()
  const noteBox = page.getByPlaceholder('Write a note…')
  await noteBox.waitFor()
  expect(new URL(page.url()).searchParams.get('write') === 'notes', 'the URL carries write=notes')
  await noteBox.fill(NOTE)
  await page.getByRole('button', { name: 'Save note' }).tap()
  await page.getByText('Note · 1 of 1').waitFor()
  expect((await noteBox.inputValue()) === '', 'the text box clears after saving')
  const notes = await s.api(`/nodes/${node.id}/notes`)
  expect(notes.some((n) => n.text === NOTE), 'GET /nodes/:id/notes returns the saved note')
  await s.capture('note-saved')

  step('switch the composer to a question and type a draft, then reload')
  await page.getByRole('button', { name: 'Writing a note. Switch to a question' }).tap()
  const questionBox = page.getByPlaceholder('Ask a question…')
  await questionBox.waitFor()
  await questionBox.fill(QUESTION_DRAFT)
  await page.waitForTimeout(300)
  await page.reload()
  await g.waitNode(node.id)

  step('after the reload the pager is still open; the overview counts the note, and Ask a question restores the draft')
  await page.getByText('Note · 1 of 1').waitFor()
  await page.getByRole('button', { name: 'Back to concept' }).tap()
  await page.getByText('1 note · 0 questions').waitFor()
  expect(new URL(page.url()).searchParams.get('write') === null, 'Back to concept removes write from the URL')
  await page.getByRole('button', { name: 'Ask a question' }).tap()
  await questionBox.waitFor()
  expect((await questionBox.inputValue()) === QUESTION_DRAFT, 'the Questions draft is restored after the reload')
  await s.capture('draft-restored')

  step('Back to concept, then Close concept: the sheet closes')
  await page.getByRole('button', { name: 'Back to concept' }).tap()
  await closeButton.waitFor()
  await closeButton.tap()
  await page.waitForTimeout(400)
  expect((await closeButton.count()) === 0, 'no concept sheet after Close concept')
  await s.capture('closed')
  ok = true
} catch (err) {
  console.error(err)
  await s.capture('failure').catch(() => {})
} finally {
  await s.close(ok)
}
process.exit(ok ? 0 : 1)
