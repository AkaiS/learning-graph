import fs from 'node:fs'
import path from 'node:path'
import { buildPdf } from '../../../../server/testPdf.ts'
import { graph } from '../scripts/graph.mjs'
import { expect, loadRun, session } from '../scripts/lib.mjs'
import { ARTICLE_TITLE, sqliteRows, startFixture, stubNoteJudge } from '../scripts/webFixture.mjs'

const TITLE = 'Qzxv Field Manual'
const TERM = 'Qzxv reading position'
const TOPICS = ['Glaciers', 'Volcanoes', 'Rivers', 'Deserts', 'Forests', 'Oceans', 'Prairies', 'Caverns', 'Islands', 'Tundras']
const PARAGRAPHS = 16
// None of these words is in the PDF, so a search for them cannot find the section by itself.
const PANEL_NOTE = 'Qzxv zeta remark'
const NODE_NOTE = 'Qzxv omicron remark'
const PHONE_NOTE = 'Qzxv sigma remark'
const PDF_QUESTION = 'Qzxv kappa query?'
const PAGE_QUESTION = 'Qzxv lambda query?'

function manualPdf() {
  const sections = TOPICS.map((topic, t) => {
    const lines = Array.from({ length: PARAGRAPHS }, (_, p) =>
      Array.from({ length: 7 }, (_, l) => `${topic} entry ${t + 1}-${p + 1}-${l + 1} records how ${topic.toLowerCase()} change with weather and season.`),
    )
    const pages = [lines.slice(0, 5), lines.slice(5, 10), lines.slice(10)]
    return pages.map((paragraphs, i) => {
      let y = 740
      const out = i === 0 ? [[72, y, 20, `${topic} Survey`]] : []
      if (i === 0) { y -= 34 }
      for (const paragraph of paragraphs) {
        for (const line of paragraph) {
          out.push([72, y, 11, line])
          y -= 13
        }
        y -= 17
      }
      return out
    })
  })
  return buildPdf(sections.flat(), { title: TITLE })
}

// What the learner sees: every paragraph on screen, the one at the middle, and the section heading above it.
function onScreen(page) {
  return page.evaluate(() => {
    const scroller = document.querySelector('article').parentElement
    const view = scroller.getBoundingClientRect()
    const middle = view.top + view.height / 2
    const shown = [...document.querySelectorAll('article p[id^="pb-"]')].filter((p) => {
      const r = p.getBoundingClientRect()
      return r.bottom > view.top && r.top < view.bottom
    })
    const gap = (p) => Math.min(Math.abs(p.getBoundingClientRect().top - middle), Math.abs(p.getBoundingClientRect().bottom - middle))
    const middleBlock =
      shown.find((p) => p.getBoundingClientRect().top <= middle && p.getBoundingClientRect().bottom >= middle) ?? shown.toSorted((a, b) => gap(a) - gap(b))[0]
    return { ids: shown.map((p) => p.id), middle: middleBlock?.id, section: middleBlock?.closest('section')?.querySelector('h2')?.textContent }
  })
}

// Wheels the reader until the paragraph is at its middle.
async function scrollTo(page, topic, paragraph) {
  const reader = await page.locator('article').locator('..').boundingBox()
  const block = page.locator('article p').filter({ hasText: `${topic} entry ${TOPICS.indexOf(topic) + 1}-${paragraph}-1 ` })
  const middle = reader.y + reader.height / 2
  await page.mouse.move(reader.x + reader.width / 2, middle)
  for (let i = 0; i < 20; i++) {
    const box = await block.boundingBox()
    const delta = box.y + box.height / 2 - middle
    if (Math.abs(delta) < 5) { return }
    await page.mouse.wheel(0, delta)
    await page.waitForTimeout(200)
  }
  throw new Error(`could not scroll to ${topic} paragraph ${paragraph}`)
}

const run = loadRun(process.argv[2])
const fixture = await startFixture(run)
const s = await session(run, 'reading-position', { viewport: { width: 1280, height: 800 } })
const { page, step } = s
const g = graph(page)
let ok = false

const pdfPath = path.join(run.RUN_DIR, 'state', 'manual.pdf')
fs.writeFileSync(pdfPath, manualPdf())

async function stubAi(context) {
  const judge = await stubNoteJudge(context, run, step)
  judge.quotes = []
  judge.verdict = 'not_addressed'
  await context.route('**/api/questions/*/answer', (route) =>
    route.fulfill({ json: { text: null, sourcePassages: [], answeredAt: new Date().toISOString() } }),
  )
}

const savedNote = (text) =>
  sqliteRows(
    run,
    `select n.reading_block_id as blockId, s.title as section from notes n
     join source_docs d on d.web_source_id = n.web_source_id
     join source_blocks b on b.doc_id = d.id and b.block_id = n.reading_block_id
     join source_sections s on s.id = b.section_id where n.text = '${text}'`,
  )[0]

const savedQuestion = (text) =>
  sqliteRows(
    run,
    `select q.source_doc_id as docId, d.web_source_id as webSourceId, s.title as section from questions q
     left join source_docs d on d.id = q.source_doc_id
     left join source_sections s on s.id = q.source_section_id where q.text = '${text}'`,
  )[0]

function expectOnScreen(saved, seen, topic) {
  step(`saved ${JSON.stringify(saved)}; on screen ${JSON.stringify(seen)}`)
  expect(seen.section === `${topic} Survey`, `the reader shows ${topic} Survey (got ${seen.section})`)
  expect(seen.ids.includes(saved?.blockId), 'the saved block was on screen')
  expect(saved.blockId === seen.middle, 'the saved block is the one at the middle of the reader')
  expect(saved.section === seen.section, `the saved block belongs to ${seen.section} (got ${saved.section})`)
}

try {
  await stubAi(page.context())
  await page.goto(run.WEB_URL)
  await page.getByPlaceholder('New concept').fill(TERM)
  await page.getByRole('button', { name: 'Add', exact: true }).click()
  await g.waitNode({ term: TERM })

  step('upload a long PDF with a text layer')
  await page.getByRole('button', { name: 'Articles', exact: true }).click()
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Upload PDF' }).click()])
  await chooser.setFiles(pdfPath)
  await page.waitForURL((url) => url.searchParams.has('src'), { timeout: 30000 })
  await page.locator('article h1').filter({ hasText: TITLE }).waitFor({ timeout: 15000 })
  const webSourceId = new URL(page.url()).searchParams.get('src')
  const [doc] = sqliteRows(run, `select id, char_count as chars, block_count as blocks from source_docs where web_source_id = '${webSourceId}'`)
  const sections = sqliteRows(run, `select title from source_sections where doc_id = '${doc.id}'`)
  step(`indexed ${JSON.stringify(doc)} in ${sections.length} sections`)
  expect(doc.chars > 60_000, `the PDF is over 60,000 characters (got ${doc.chars})`)
  expect(TOPICS.every((t) => sections.some((x) => x.title === `${t} Survey`)), 'every topic is a section')

  step('Notes on this page: scroll deep into the PDF and write a Note')
  await page.getByRole('button', { name: 'Notes', exact: true }).click()
  await scrollTo(page, 'Caverns', 8)
  const composer = page.getByPlaceholder('Write what you understood from this page…')
  await composer.fill(PANEL_NOTE)
  let seen = await onScreen(page)
  await s.capture('panel-note-before-save')
  await composer.press('Enter')
  await page.locator('p').getByText(PANEL_NOTE).waitFor()
  const panelNote = savedNote(PANEL_NOTE)
  expectOnScreen(panelNote, seen, 'Caverns')
  await page.getByRole('button', { name: 'Close notes on this page' }).click()

  step('node panel: write a Note in another section')
  await page.locator('.react-flow__controls-fitview').click()
  await g.settle()
  if (!(await page.getByRole('heading', { name: TERM, level: 2 }).isVisible())) { await g.click({ term: TERM }) }
  await page.getByText(`Checked against: ${TITLE}`).waitFor()
  await scrollTo(page, 'Rivers', 6)
  await page.getByPlaceholder(`Write what you understand about ${TERM} in your own words…`).fill(NODE_NOTE)
  seen = await onScreen(page)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.locator('p').getByText(NODE_NOTE).waitFor()
  expectOnScreen(savedNote(NODE_NOTE), seen, 'Rivers')

  step('node panel: ask a Question in a third section')
  await page.getByRole('tab', { name: /^Questions/ }).click()
  await page.getByText(`Answered from: ${TITLE}`).waitFor()
  await scrollTo(page, 'Oceans', 9)
  const ask = page.getByPlaceholder(`Ask a question about ${TERM}…`)
  await ask.fill(PDF_QUESTION)
  seen = await onScreen(page)
  await s.capture('pdf-question-before-save')
  await ask.press('Enter')
  await page.locator('p').getByText(PDF_QUESTION).waitFor()
  const question = savedQuestion(PDF_QUESTION)
  step(`saved ${JSON.stringify(question)}; on screen ${seen.section}`)
  expect(seen.section === 'Oceans Survey', `the reader shows Oceans Survey (got ${seen.section})`)
  expect(question.docId === doc.id && question.webSourceId === webSourceId, 'the Question names the PDF')
  expect(question.section === seen.section, `the Question names ${seen.section} (got ${question.section})`)

  step('sectionWindow: the saved anchor returns its section, and no anchor does not')
  process.env.LG_DB_PATH = run.LG_DB_PATH
  const { sectionWindow } = await import('../../../../server/sourceIndex.ts')
  const cavernsIn = (anchor) => {
    const text = sectionWindow(doc.id, { ...anchor, queries: [PANEL_NOTE] }).paragraphs.map((p) => p.text).join('\n')
    return Array.from({ length: PARAGRAPHS }, (_, p) => `Caverns entry 8-${p + 1}-1 `).filter((start) => text.includes(start)).length
  }
  const anchored = cavernsIn({ readingBlockId: panelNote.blockId })
  const unanchored = cavernsIn({})
  step(`Caverns Survey paragraphs in the window: ${anchored} of ${PARAGRAPHS} with the anchor, ${unanchored} without`)
  expect(anchored === PARAGRAPHS && unanchored === 0, 'only the anchored window holds the section')

  step('an ordinary web page leaves Questions with the concept’s own article')
  const search = page.getByPlaceholder('Search Wikipedia or paste a link')
  await search.fill(fixture.url)
  await page.getByRole('option', { name: /Preview web article/ }).click()
  await page.locator('article h1').filter({ hasText: ARTICLE_TITLE }).waitFor({ timeout: 15000 })
  await page.locator('article').getByRole('button', { name: 'Save', exact: true }).click()
  await page.waitForURL((url) => url.searchParams.has('src') && url.searchParams.get('src') !== webSourceId)
  await page.getByRole('tab', { name: /^Notes/ }).click()
  await page.getByText(`Checked against: ${ARTICLE_TITLE}`).waitFor()
  await page.getByRole('tab', { name: /^Questions/ }).click()
  expect((await page.getByText(/^(Answered from|Checked against):/).count()) === 0, 'no source chip on the questions tab')
  await ask.fill(PAGE_QUESTION)
  await ask.press('Enter')
  await page.locator('p').getByText(PAGE_QUESTION).waitFor()
  const pageQuestion = savedQuestion(PAGE_QUESTION)
  expect(pageQuestion.docId === null && pageQuestion.section === null, `the Question names no Source (got ${JSON.stringify(pageQuestion)})`)
  await s.capture('page-question')

  step('phone: the Add note pill saves the position, and a hidden reader has none')
  const phone = await page.context().browser().newPage({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
  await stubAi(phone.context())
  await phone.goto(`${run.WEB_URL}/?src=${webSourceId}#read`)
  await phone.locator('article h1').filter({ hasText: TITLE }).waitFor({ timeout: 15000 })
  await scrollTo(phone, 'Forests', 7)
  await phone.getByRole('button', { name: 'Add note' }).tap()
  const quick = phone.getByPlaceholder('Write what you understood from this page…')
  await quick.fill(PHONE_NOTE)
  seen = await onScreen(phone)
  await phone.screenshot({ path: path.join(run.evidence, 'reading-position/phone-note-before-save.png') })
  await phone.getByRole('button', { name: 'Save note' }).tap()
  await quick.waitFor({ state: 'hidden' })
  expectOnScreen(savedNote(PHONE_NOTE), seen, 'Forests')
  const positionNow = (id) => phone.evaluate(async (src) => (await import('/src/lib/readingPosition.ts')).readingBlockId(src), id)
  expect((await positionNow(webSourceId)) !== null, 'the shown reader has a position')
  expect((await positionNow('another-source')) === null, 'a Web Source that is not open has no position')
  await phone.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: /^Graph/ }).tap()
  await phone.waitForURL((url) => url.hash !== '#read')
  expect((await positionNow(webSourceId)) === null, 'the hidden reader has no position')

  ok = true
} catch (error) {
  step(`ERROR ${error.stack ?? error}`)
  await s.capture('failure').catch(() => {})
} finally {
  await s.close(ok)
  await fixture.close()
  console.log(ok ? 'RESULT pass' : 'RESULT fail')
  process.exitCode = ok ? 0 : 1
}
