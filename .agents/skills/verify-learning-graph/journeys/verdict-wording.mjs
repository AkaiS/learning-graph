import { articleOption, expect, loadRun, openMenuItem, session } from '../scripts/lib.mjs'
import { startFixture, storeJudgment, stubNoteJudge } from '../scripts/webFixture.mjs'

// The words for a verdict: the four Note Judgment labels on Notes and Concept Edges, and the
// Challenge labels on a Practice answer. Desktop, then two phone widths. Judgment rows are written
// to the run's SQLite file and the graded answer is stubbed, so no Claude call starts.
const run = loadRun(process.argv[2])
const fixture = await startFixture(run)
const CLAIM = 'Qzxv statement about the source.'
const LABEL = {
  correct: 'Substantiated',
  partially_correct: 'Partially substantiated',
  incorrect: 'Unsubstantiated',
  not_addressed: 'Not referenced in the source',
}
const OLD_WORDS = /\b(in)?correct\b|cover this|not covered/i
const A = 'Qzxv wording alpha'
const B = 'Qzxv wording beta'
let a
let edgeId

async function arrange(s) {
  s.step('arrange through the API and SQLite: a concept with four judged Notes, and a judged edge')
  const create = (term, x) => s.arrange('POST', '/nodes', { term, x, y: 0, autoResolveWikipedia: false })
  a = await create(A, 0)
  const b = await create(B, 260)
  for (const verdict of Object.keys(LABEL)) {
    const note = await s.arrange('POST', `/nodes/${a.id}/notes`, { text: CLAIM })
    storeJudgment(run, { noteId: note.id, claim: CLAIM, verdict })
  }
  await s.arrange('PUT', `/nodes/${a.id}/understood`)
  edgeId = (await s.arrange('POST', '/edges', { sourceId: a.id, targetId: b.id })).id
  await s.arrange('PATCH', `/edges/${edgeId}`, { description: CLAIM })
  storeJudgment(run, { edgeId, claim: CLAIM, verdict: 'not_addressed' })
}

async function stubChallenge(page) {
  const challenge = {
    id: 'stub', targetKind: 'node', targetId: a.id, mode: 'recall', prompt: 'Stubbed prompt: what is it?', bannedWords: [],
    result: null, createdAt: new Date().toISOString(),
  }
  await page.route('**/api/challenges', (route) => route.fulfill({ status: 201, json: challenge }))
  await page.route('**/api/challenges/*/answer', (route) => route.fulfill({
    json: {
      ...challenge,
      result: {
        answer: 'From memory.', verdict: 'partially_correct', sourcePassages: [], usedBannedWords: [], passed: false,
        sourcePassage: null, stageBefore: 'untested', stageAfter: 'untested', dueAt: null,
      },
    },
  }))
}

/** The label is on screen, on one line, inside the viewport, and not cut off. */
async function expectFits(page, label) {
  const el = page.getByText(label, { exact: true }).filter({ visible: true }).last()
  await el.waitFor()
  const fit = await el.evaluate((node) => {
    const range = document.createRange()
    range.selectNodeContents(node)
    const { left, right } = node.getBoundingClientRect()
    return { lines: new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size, cut: node.scrollWidth > node.clientWidth + 1 && getComputedStyle(node).overflow === 'hidden', inside: left >= 0 && right <= innerWidth }
  })
  expect(fit.lines === 1 && !fit.cut && fit.inside, `"${label}" fits on one line (${JSON.stringify(fit)})`)
}

async function expectNewWords(page, where) {
  const text = await page.locator('body').innerText()
  expect(!OLD_WORDS.test(text), `${where} shows no old word (found "${OLD_WORDS.exec(text)?.[0]}")`)
}

async function answerChallenge(s) {
  const { page } = s
  await page.goto(`${run.WEB_URL}/?tab=practice&challenge=node:${a.id}#panel`)
  await page.getByPlaceholder('Your answer, from memory').fill('From memory.')
  await page.getByRole('button', { name: 'Submit', exact: true }).click()
  await page.getByText('Not yet', { exact: true }).waitFor()
  await expectFits(page, 'Partially correct')
  expect(!/substantiated/i.test(await page.locator('body').innerText()), 'a Practice answer shows no Note Judgment word')
  await s.capture('practice-answer')
}

async function journey(name, pageOptions, body) {
  const s = await session(run, `verdict-wording-${name}`, pageOptions)
  s.page.setDefaultTimeout(8000)
  let ok = false
  try {
    if (!a) { await arrange(s) }
    await stubChallenge(s.page)
    await body(s)
    ok = true
  } catch (error) {
    s.step(String(error))
    await s.capture('failure').catch(() => {})
    process.exitCode = 1
  } finally {
    await s.close(ok)
  }
}

// Tall enough to show all four Notes at once.
await journey('desktop', { viewport: { width: 1440, height: 1500 } }, async (s) => {
  const { page, step } = s
  step('the four Notes in the node panel')
  await page.goto(`${run.WEB_URL}/?node=${a.id}`)
  await page.getByRole('tab', { name: /^Notes/ }).click()
  for (const label of Object.values(LABEL)) { await expectFits(page, label) }
  await expectNewWords(page, 'the node panel')
  await s.capture('notes')

  step('the edge in the edge panel, and in the Practice list')
  await page.goto(`${run.WEB_URL}/?edge=${edgeId}`)
  await expectFits(page, LABEL.not_addressed)
  await expectNewWords(page, 'the edge panel')
  await s.capture('edge')
  await openMenuItem(page, 'Practice')
  await page.getByText('Your definition is not referenced in the source').waitFor()
  await s.capture('practice-list')

  step('a Practice answer keeps its own words')
  await answerChallenge(s)
})

for (const width of [390, 360]) {
  const phone = { viewport: { width, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true }
  await journey(`phone-${width}`, phone, async (s) => {
    const { page, step } = s
    step('each Note in the concept sheet')
    const notes = await s.api(`/nodes/${a.id}/notes`)
    for (const note of notes) {
      await page.goto(`${run.WEB_URL}/?node=${a.id}&write=notes&entry=${note.id}#graph`)
      await page.waitForTimeout(600)
      const chip = page.getByText(LABEL[note.judgment.verdict], { exact: true })
      const box = await chip.boundingBox()
      expect(box.x >= 0 && box.x + box.width <= width && box.height < 28, `"${LABEL[note.judgment.verdict]}" fits on one line (${JSON.stringify(box)})`)
      await expectNewWords(page, 'the concept sheet')
      await s.capture(`note-${note.judgment.verdict}`)
    }

    step('the edge in its sheet, and in Practice')
    await page.goto(`${run.WEB_URL}/?edge=${edgeId}#graph`)
    await page.getByRole('button', { name: 'Edit definition' }).tap()
    await page.waitForTimeout(400)
    await expectFits(page, LABEL.not_addressed)
    await expectNewWords(page, 'the edge sheet')
    await s.capture('edge')
    await page.goto(`${run.WEB_URL}/?tab=practice#panel`)
    await page.getByText('Your definition is not referenced in the source').waitFor()
    await s.capture('practice-list')

    step('a Practice answer keeps its own words')
    await answerChallenge(s)

    step('a Note saved from the reader on a concept: the status chip beside its View button, then the verified sections')
    const judge = await stubNoteJudge(page.context(), run, step)
    await page.goto(`${run.WEB_URL}/#read`)
    await page.getByPlaceholder('Search Wikipedia or paste a link').fill(fixture.url)
    await page.getByRole('option', { name: /web article|Web/ }).first().tap()
    const save = async (verdict) => {
      judge.verdict = verdict
      await page.getByRole('button', { name: 'Add note' }).tap()
      await page.getByPlaceholder('Write what you understood from this page…').fill(CLAIM)
      await page.getByRole('combobox', { name: 'Search or create concept' }).tap()
      await page.getByRole('option', { name: B }).tap()
      await page.keyboard.press('Escape')
      await page.getByRole('button', { name: 'Save note' }).tap()
      await page.getByRole('button', { name: 'View', exact: true }).waitFor()
      await expectFits(page, `Checked · ${LABEL[verdict]}`)
      await s.capture(`status-${verdict}`)
    }
    await save('not_addressed')
    await save('correct')
    const item = await articleOption(page, 'Show verified sections')
    expect(/cited by your substantiated notes/.test(await item.innerText()), 'the menu counts substantiated notes')
    await s.capture('verified-menu')
  })
}
await fixture.close()
process.exit()
