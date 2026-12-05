// Journey: select a concept, save a Feedback issue from the header, confirm the stored context.
// Usage: node .agents/skills/verify-learning-graph/journeys/feedback.mjs RUN_DIR
import { expect, loadRun, session } from '../scripts/lib.mjs'

const TERM = 'Qzxv feedback concept' // no Wikipedia match, so no article fetch and no Claude call
const ISSUE = 'Verification issue: saved from the Feedback button.'
const run = loadRun(process.argv[2])
const s = await session(run, 'feedback')
const { page, step } = s
let ok = false
try {
  await page.goto(run.WEB_URL)
  step(`add and select concept "${TERM}"`)
  await page.getByPlaceholder('New concept').fill(TERM)
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('textbox', { name: 'Concept name' }).waitFor()

  step('click Feedback, type the issue, click Save issue')
  await page.getByRole('button', { name: 'Feedback' }).click()
  await page.getByPlaceholder('Describe the issue').fill(ISSUE)
  await s.capture('feedback-open')
  await page.getByRole('button', { name: 'Save issue' }).click()
  await page.getByText('Issue saved').waitFor()
  await s.capture('issue-saved')

  step('reopen Feedback, Show saved issues')
  await page.getByRole('button', { name: 'Feedback' }).click()
  await page.getByRole('button', { name: /^Show saved issues/ }).click()
  await page.getByText(ISSUE).waitFor()
  await s.capture('saved-list')

  const issues = await s.api('/feedback')
  const issue = issues.find((i) => i.text === ISSUE)
  expect(issue, 'GET /api/feedback returns the issue')
  expect(issue.nodeTerm === TERM, `issue context names the selected node (got ${issue.nodeTerm})`)
  expect(issue.graphView === 'edges', `issue context records the My edges graph view (got ${issue.graphView})`)
  step(`stored: feedback ${issue.id} nodeTerm=${issue.nodeTerm} graphView=${issue.graphView} bottomTab=${issue.bottomTab}`)
  ok = true
} catch (error) {
  step(String(error))
  await s.capture('failure').catch(() => {})
  process.exitCode = 1
} finally {
  await s.close(ok)
}
