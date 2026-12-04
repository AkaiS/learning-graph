// Journey: fail then pass a Recall challenge in the Practice tab, and confirm the FSRS-7 card behind the review date.
// Calls Claude (grading) and Wikipedia (the article the grader checks against).
// Usage: node .agents/skills/verify-learning-graph/journeys/practice.mjs RUN_DIR
import { execFileSync } from 'node:child_process'
import path from 'node:path'
import { expect, loadRun, session } from '../scripts/lib.mjs'
import { graph } from '../scripts/graph.mjs'

const TERM = 'Photosynthesis'
const NOTE = 'Plants, algae and cyanobacteria use light energy to turn carbon dioxide and water into sugar, releasing oxygen.'
const WRONG = 'It is a kind of volcanic rock that forms when lava cools under the sea.'
const RIGHT =
  'Photosynthesis is how plants, algae and cyanobacteria convert light energy into chemical energy: using chlorophyll, they take in carbon dioxide and water and make sugars such as glucose, releasing oxygen as a byproduct.'
const DAY_MS = 24 * 60 * 60 * 1000

const run = loadRun(process.argv[2])
const s = await session(run, 'practice')
const { page, step } = s
const dbPath = path.join(process.argv[2], 'state/learning-graph.db')
const card = (id) =>
  JSON.parse(execFileSync('sqlite3', ['-json', dbPath, `select * from mastery where target_id = '${id}'`], { encoding: 'utf8' }) || '[]')[0]
const send = async (method, route, body) => {
  const res = await fetch(`${run.API_URL}${route}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
  })
  expect(res.ok, `${method} ${route} → ${res.status}`)
  return res.json()
}

async function answerRecall(answer, label) {
  await page.getByRole('button', { name: /^Practice/ }).click()
  await page.getByText('Ready for a challenge').waitFor()
  await page.getByRole('button', { name: new RegExp(`${TERM}\\s*Recall challenge`) }).click()
  await page.getByPlaceholder('Your answer, from memory').waitFor({ timeout: 30_000 })
  await s.capture(`${label}-challenge`)
  await page.getByPlaceholder('Your answer, from memory').fill(answer)
  await page.getByRole('button', { name: 'Submit', exact: true }).click()
  await page.getByText(/^Stage: /).waitFor({ timeout: 180_000 })
  await s.capture(`${label}-graded`)
  return page.getByText(/^Stage: /).textContent()
}

let ok = false
try {
  step(`precondition (API): node "${TERM}" with its article, one note, marked understood`)
  const node = await send('POST', '/nodes', { term: TERM, articleTitle: TERM })
  await send('POST', `/nodes/${node.id}/notes`, { text: NOTE })
  await send('PUT', `/nodes/${node.id}/understood`)
  await page.goto(run.WEB_URL)
  await graph(page).waitNode({ term: TERM })

  step('1. answer the Recall challenge wrongly')
  const failLine = await answerRecall(WRONG, 'fail')
  step(`UI: ${failLine}`)
  expect(await page.getByText('Not yet', { exact: true }).isVisible(), 'the result shows Not yet')
  expect(failLine === 'Stage: Untested. You can try again now.', 'a failed first recall stays Untested and can be retried now')
  const failed = card(node.id)
  step(`stored card: ${JSON.stringify(failed)}`)
  expect(failed.stage === 'untested' && failed.reps === 1 && failed.stability > 0 && failed.stability_fast > 0, 'the fail is an FSRS-7 Again review')

  step('precondition (API): mark understood again, as the user would after revising')
  await send('PUT', `/nodes/${node.id}/understood`)
  await page.getByTitle('Back to Practice').click()

  step('2. answer the Recall challenge correctly')
  const passLine = await answerRecall(RIGHT, 'pass')
  step(`UI: ${passLine}`)
  expect(await page.getByText('Passed', { exact: true }).isVisible(), 'the result shows Passed')
  const passed = card(node.id)
  step(`stored card: ${JSON.stringify(passed)}`)
  const days = (new Date(passed.due_at).getTime() - new Date(passed.last_review_at).getTime()) / DAY_MS
  expect(passed.stage === 'recalled' && passed.streak === 1 && passed.reps === 2, 'the pass reaches Recalled on the second FSRS review')
  expect(Math.abs(days - passed.scheduled_days) < 1e-6, `due ${days} days after the review = scheduled_days ${passed.scheduled_days}`)
  const minutes = Math.round((new Date(passed.due_at).getTime() - Date.now()) / 60_000)
  const [n, unit] = minutes < 60 ? [minutes, 'minute'] : minutes < 1440 ? [Math.round(minutes / 60), 'hour'] : [Math.round(minutes / 1440), 'day']
  const shown = passLine.match(/Next review in (\d+) (minute|hour|day)s?\.$/)
  expect(shown && shown[2] === unit && Math.abs(Number(shown[1]) - n) <= 1, `the UI shows the FSRS review date (${n} ${unit})`)

  step('3. Practice no longer offers the node before its review date')
  await page.getByTitle('Back to Practice').click()
  const practice = await s.api('/practice')
  expect(practice.mastery[node.id]?.dueAt === passed.due_at, 'GET /api/practice reports the card due date')
  expect(!practice.items.some((i) => i.targetId === node.id), 'the node is not in the Practice queue')
  await s.capture('after-pass-queue')
  ok = true
} catch (error) {
  step(String(error))
  await s.capture('failure').catch(() => {})
  process.exitCode = 1
} finally {
  await s.close(ok)
}
