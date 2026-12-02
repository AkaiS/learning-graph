// Journey: reproduce & verify NodePanel AI in-flight + resolved state survives unmount/remount.
// Usage: node .agents/skills/verify-learning-graph/journeys/nodepanel-ai-persistence.mjs RUN_DIR
import { expect, loadRun, session } from '../scripts/lib.mjs'

const TERM = 'Qzxv persist ai state'
const NOTE = 'Initial note for gap check persistence.'
const QUESTION = 'Why does this invariant hold?'

function deferred() {
  let resolve
  const promise = new Promise((r) => {
    resolve = r
  })
  return { promise, resolve }
}

const run = loadRun(process.argv[2])
const s = await session(run, 'nodepanel-ai-persistence')
const { page, step } = s
let ok = false

try {
  // Controlled gates for AI endpoints so we can deterministically unmount/remount while in flight.
  let holdJudge = false
  let judgeGate = null
  let judgeStarted = null
  let judgeCalls = 0

  let gapGate = null
  let gapStarted = null
  let gapCalls = 0

  let answerGate = null
  let answerStarted = null
  let answerCalls = 0

  await page.route('**/api/notes/*/judge', async (route) => {
    judgeCalls += 1
    if (holdJudge && judgeGate) {
      judgeStarted?.resolve()
      await judgeGate.promise
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        id: `j-${judgeCalls}`,
        verdict: holdJudge ? 'partially_correct' : 'correct',
        sourcePassages: [],
        claim: NOTE,
        createdAt: new Date().toISOString(),
      }),
    })
  })

  await page.route('**/api/nodes/*/check-understanding', async (route) => {
    gapCalls += 1
    gapStarted?.resolve()
    if (gapGate) {
      await gapGate.promise
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        totalCore: 2,
        coveredCount: 1,
        gaps: [
          {
            sourceClaimId: 'comp-1',
            status: 'uncovered',
            sourcePassage: {
              articleTitle: 'Test Article',
              sectionTitle: 'Core Invariant Section',
              paragraphId: 'p1',
              quote: 'The invariant holds under every transition.',
            },
          },
        ],
      }),
    })
  })

  await page.route('**/api/questions/*/answer', async (route) => {
    answerCalls += 1
    answerStarted?.resolve()
    if (answerGate) {
      await answerGate.promise
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({
        text: 'Because the store lives outside NodePanel.',
        sourcePassages: [],
        answeredAt: new Date().toISOString(),
      }),
    })
  })

  await page.goto(run.WEB_URL)
  await page.getByPlaceholder('New concept').waitFor()

  step(`add concept "${TERM}" and save a note`)
  await page.getByPlaceholder('New concept').fill(TERM)
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await page.getByRole('textbox', { name: 'Concept name' }).waitFor()
  await page.getByRole('tab', { name: /^Notes/ }).click()
  await page.getByPlaceholder(`Write what you understand about ${TERM} in your own words…`).fill(NOTE)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText('Correct', { exact: true }).waitFor()

  // --- Scenario 1: "I understand this" gap check across NodePanel unmount/remount ---
  step('1. Start "Check understanding" and unmount NodePanel via To do tab')
  gapGate = deferred()
  gapStarted = deferred()
  await page.getByRole('button', { name: 'Check understanding' }).click()
  await gapStarted.promise
  const checkingBtn = page.getByRole('button', { name: 'Checking…' })
  await checkingBtn.waitFor()
  expect(await checkingBtn.isDisabled(), 'ClaimButton is disabled while checking')
  await s.capture('gap-check-in-flight')

  // Unmount NodePanel by switching bottom tab to To do, then remount by returning to Selection.
  await page.getByRole('button', { name: /^To do/ }).click()
  await page.getByRole('button', { name: 'Selection', exact: true }).click()
  await s.capture('gap-check-after-remount')

  const checkingAfterRemount = page.getByRole('button', { name: 'Checking…' })
  expect(
    (await checkingAfterRemount.count()) === 1 && (await checkingAfterRemount.isDisabled()),
    'ClaimButton still shows disabled "Checking…" after NodePanel unmount/remount',
  )

  step('2. Resolve in-flight gap check while staying on remounted NodePanel')
  gapGate.resolve()
  await page.getByText('1 part of the article isn’t covered yet.').waitFor({ timeout: 5000 })
  await page.getByRole('button', { name: /Core Invariant Section/ }).waitFor({ timeout: 5000 })
  expect(gapCalls === 1, `Expected 1 check-understanding call, saw ${gapCalls}`)
  await s.capture('gap-check-resolved-in-panel')

  // --- Scenario 2: Note Check ("Check") across NodePanel unmount/remount ---
  step('3. Save a second note with held judge call, unmount and remount NodePanel')
  holdJudge = true
  judgeGate = deferred()
  judgeStarted = deferred()
  await page.getByPlaceholder(`Write what you understand about ${TERM} in your own words…`).fill('Second note to check.')
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await judgeStarted.promise
  await page.getByRole('button', { name: 'Checking…' }).waitFor()

  await page.getByRole('button', { name: /^To do/ }).click()
  await page.getByRole('button', { name: 'Selection', exact: true }).click()
  await s.capture('note-check-after-remount')

  const noteChecking = page.getByRole('button', { name: 'Checking…' })
  expect(
    (await noteChecking.count()) === 1 && (await noteChecking.isDisabled()),
    'Note CheckButton still shows disabled "Checking…" after NodePanel unmount/remount',
  )

  judgeGate.resolve()
  await page.getByText('Partially correct', { exact: true }).waitFor({ timeout: 5000 })
  await s.capture('note-check-resolved-in-panel')

  // --- Scenario 3: Question Answer across NodePanel unmount/remount ---
  step('4. Save a question with held answer call, unmount and remount NodePanel')
  answerGate = deferred()
  answerStarted = deferred()
  await page.getByRole('tab', { name: /^Questions/ }).click()
  await page.getByPlaceholder(`Ask a question about ${TERM}…`).fill(QUESTION)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await answerStarted.promise
  await page.getByText('Answering…', { exact: true }).waitFor()

  await page.getByRole('button', { name: /^To do/ }).click()
  await page.getByRole('button', { name: 'Selection', exact: true }).click()
  await page.getByRole('tab', { name: /^Questions/ }).click()
  await s.capture('question-answer-after-remount')

  expect(
    (await page.getByText('Answering…', { exact: true }).count()) === 1,
    'Question still shows "Answering…" after NodePanel unmount/remount',
  )

  answerGate.resolve()
  await page.getByText('Because the store lives outside NodePanel.').waitFor({ timeout: 5000 })
  expect(answerCalls === 1, `Expected 1 answer call, saw ${answerCalls}`)
  await s.capture('question-answer-resolved-in-panel')

  ok = true
} catch (error) {
  step(String(error))
  await s.capture('failure').catch(() => {})
  process.exitCode = 1
} finally {
  await s.close(ok)
}
