// Regression journey for the Web Source fixes: Saved articles order and filters, rapid concept linking,
// Notes over a selected edge, an unverified Matching Article row, and node and Web Source deletes
// while Saved articles is open.
import { expect, loadRun, session } from '../scripts/lib.mjs'
import { graph } from '../scripts/graph.mjs'
import { ARTICLE_TITLE, SECOND_ARTICLE_TITLE, startFixture, stubNoteJudge } from '../scripts/webFixture.mjs'

const A = 'Qzxv harness checks'
const B = 'Qzxv golden set runner'
const C = 'Qzxv drift alarm'
const D = 'Qzxv rubric ledger'
const NOTE_LINKED = 'A harness runs the model and checks its output, so prompt changes stop being a gamble.'
const NOTE_UNLINKED = 'A golden set only stays useful while someone re-baselines it after every change.'
const NOTE_UNVERIFIED = 'The harness replaces the model, so no prompt ever needs checking.'
const NOTE_AFTER = 'A harness check that runs on every prompt change catches regressions early.'

const run = loadRun(process.argv[2])
const fixture = await startFixture(run)
const s = await session(run, 'web-sources-regressions', { viewport: { width: 1280, height: 800 } })
const { page, step } = s
const g = graph(page)
const consoleErrors = []
page.on('console', (m) => m.type() === 'error' && consoleErrors.push(m.text()))
page.on('pageerror', (e) => consoleErrors.push(e.message))
page.on('response', (r) => { if (r.status() >= 400) { step(`HTTP ${r.status()} ${r.request().method()} ${r.url()}`) } })
let ok = false

const savedList = page.locator('div.absolute.inset-0').filter({ has: page.getByRole('heading', { name: 'Saved articles' }) })
const rows = savedList.locator('li')
const notesHeading = page.getByText('Notes on this page', { exact: true })
const noteCard = (text) => page.locator('div.group.rounded-md.border').filter({ hasText: text })
const param = (name) => new URL(page.url()).searchParams.get(name)

async function until(read, check, msg, timeout = 5000) {
  const end = Date.now() + timeout
  let value = await read()
  while (!check(value) && Date.now() < end) {
    await page.waitForTimeout(150)
    value = await read()
  }
  expect(check(value), `${msg} (got ${JSON.stringify(value)})`)
  return value
}

async function rowTexts() {
  return (await rows.allInnerTexts()).map((t) => t.replace(/\s+/g, ' '))
}

async function openNotes() {
  if (!(await notesHeading.isVisible())) { await page.getByRole('button', { name: 'Notes', exact: true }).click() }
  await notesHeading.waitFor()
}

async function closeNotes() {
  if (await notesHeading.isVisible()) { await page.getByRole('button', { name: 'Close notes on this page' }).click() }
  await notesHeading.waitFor({ state: 'hidden' })
}

async function openSavedArticles() {
  await page.getByRole('button', { name: 'Articles', exact: true }).click()
  await savedList.waitFor()
}

async function closeSavedArticles() {
  await page.getByRole('button', { name: 'Close saved articles' }).click()
  await savedList.waitFor({ state: 'hidden' })
}

async function fitAndClick(id) {
  await page.locator('.react-flow__controls-fitview').click()
  await g.settle()
  await g.click(id)
}

/** Pastes `url`, previews it, and writes `text` as the first Note, which saves the page. Returns the Web Source id. */
async function saveFirstNote(url, title, text) {
  await page.getByPlaceholder('Search Wikipedia or paste a link').fill(url)
  const preview = page.getByRole('option', { name: /Preview web article/ })
  await preview.waitFor()
  await preview.click()
  await page.locator('article h1').filter({ hasText: title }).waitFor({ timeout: 15000 })
  await openNotes()
  const composer = page.getByPlaceholder('Write what you understood from this page…')
  await composer.fill(text)
  await composer.press('Enter')
  await noteCard(text).waitFor()
  await page.waitForURL((u) => u.searchParams.has('src') && !u.searchParams.has('preview'))
  return param('src')
}

/** Picks each term in the Note card's ConceptCombobox without closing it between picks. */
async function link(card, terms) {
  await card.getByRole('combobox', { name: 'Search or create concept' }).click()
  const filter = page.getByRole('combobox', { name: 'Search or create concept', expanded: true })
  for (const term of terms) {
    await filter.fill(term)
    await page.getByRole('option', { name: new RegExp(`^${term}`) }).click()
  }
  await page.keyboard.press('Escape')
  for (const term of terms) { await card.getByRole('button', { name: `Unlink ${term}` }).waitFor() }
}

const noteOn = async (sourceId, text) => (await s.api(`/web-sources/${sourceId}/notes`)).find((n) => n.text === text)

try {
  const judge = await stubNoteJudge(page.context(), run, step)

  step('arrange through the API: four concepts with no Wikipedia article, all in one Domain, and an edge A → B')
  const node = (term, x, y) => s.arrange('POST', '/nodes', { term, x, y, articleTitle: null, autoResolveWikipedia: false })
  const [nA, nB, nC, nD] = [await node(A, 0, 0), await node(B, 260, 0), await node(C, 0, 220), await node(D, 260, 220)]
  const domain = await s.arrange('POST', '/domains', { centerId: nA.id })
  for (const n of [nB, nC, nD]) { await s.arrange('PUT', `/domains/${domain.id}/members/${n.id}`, {}) }
  const edge = await s.arrange('POST', '/edges', { sourceId: nA.id, targetId: nB.id })
  await page.goto(run.WEB_URL)
  await g.waitNode(nA.id)

  step(`save "${ARTICLE_TITLE}" with a Note linked to "${A}", then "${SECOND_ARTICLE_TITLE}" with an unlinked Note`)
  const w1 = await saveFirstNote(fixture.url, ARTICLE_TITLE, NOTE_LINKED)
  await link(noteCard(NOTE_LINKED), [A])
  await until(() => noteOn(w1, NOTE_LINKED), (n) => n?.nodeIds.join() === nA.id, `the ${ARTICLE_TITLE} Note links ${A}`)
  const w2 = await saveFirstNote(fixture.secondUrl, SECOND_ARTICLE_TITLE, NOTE_UNLINKED)
  expect((await noteOn(w2, NOTE_UNLINKED))?.nodeIds.length === 0, `the ${SECOND_ARTICLE_TITLE} Note is unlinked`)
  expect(judge.calls === 2, `the judge stub answered twice (got ${judge.calls})`)
  await s.capture('two-sources-saved')

  step('1. Saved articles: the unlinked-note article is first; No concept yet and the Domain pill filter')
  await openSavedArticles()
  let texts = await until(rowTexts, (t) => t.length === 2, 'Saved articles lists 2 rows')
  expect(texts[0].includes(SECOND_ARTICLE_TITLE) && texts[0].includes('1 unlinked note'), `first row is ${SECOND_ARTICLE_TITLE} with "1 unlinked note" (got ${JSON.stringify(texts)})`)
  expect(!texts[1].includes('unlinked note'), 'the linked article has no unlinked badge')
  await s.capture('saved-articles-elevated')
  await savedList.getByRole('button', { name: 'No concept yet', exact: true }).click()
  texts = await until(rowTexts, (t) => t.length === 1, 'No concept yet shows 1 row')
  expect(texts[0].includes(SECOND_ARTICLE_TITLE), `No concept yet shows ${SECOND_ARTICLE_TITLE}`)
  await s.capture('filter-no-concept')
  await savedList.getByRole('button', { name: domain.name, exact: true }).click()
  texts = await until(rowTexts, (t) => t.length === 1 && t[0].includes(ARTICLE_TITLE), `the "${domain.name}" Domain pill shows only ${ARTICLE_TITLE}`)
  await s.capture('filter-domain')
  await savedList.getByRole('button', { name: 'All', exact: true }).click()
  await closeSavedArticles()

  step(`2. Finding 7: pick "${C}" and "${D}" rapidly while the first PATCH /api/notes/* is held 250 ms`)
  let patches = 0
  let inFlight = 0
  await page.route('**/api/notes/*', async (route) => {
    if (route.request().method() !== 'PATCH') { return route.fallback() }
    patches++
    inFlight++
    if (patches === 1) { await new Promise((resolve) => setTimeout(resolve, 250)) }
    await route.fallback()
  })
  page.on('requestfinished', (r) => { if (r.method() === 'PATCH' && r.url().includes('/api/notes/')) { inFlight-- } })
  await openNotes()
  await link(noteCard(NOTE_UNLINKED), [C, D])
  await until(() => inFlight, (n) => n === 0, 'every PATCH /api/notes/* finished')
  await page.waitForTimeout(300)
  await page.unroute('**/api/notes/*')
  const raced = await noteOn(w2, NOTE_UNLINKED)
  expect(
    raced.nodeIds.length === 2 && raced.nodeIds.includes(nC.id) && raced.nodeIds.includes(nD.id),
    `both concepts persisted after ${patches} PATCH call(s) (got ${JSON.stringify(raced.nodeIds)})`,
  )
  await s.capture('rapid-link-persisted')

  step(`3. Finding 10: open ${ARTICLE_TITLE}, select edge A → B, then Notes shows Notes on this page`)
  await openSavedArticles()
  await rows.filter({ hasText: ARTICLE_TITLE }).getByRole('button', { name: new RegExp(`^${ARTICLE_TITLE}`) }).click()
  await page.waitForURL((u) => u.searchParams.get('src') === w1)
  if (await savedList.isVisible()) { await closeSavedArticles() }
  await closeNotes()
  await page.locator('.react-flow__controls-fitview').click()
  await g.settle()
  await g.clickEdge(edge.id)
  const edgePrompt = page.getByPlaceholder(`How does ${A} relate to ${B}?`)
  await edgePrompt.waitFor()
  await s.capture('edge-panel')
  await page.getByRole('button', { name: 'Notes', exact: true }).click()
  await notesHeading.waitFor()
  expect(!(await edgePrompt.isVisible()), 'EdgePanel gave way to Notes on this page')
  await s.capture('notes-over-edge')

  step(`4. Finding 13: an incorrect Note linked to "${B}"; its Articles row must not set ?verified=${nB.id}`)
  judge.verdict = 'incorrect'
  const composer = page.getByPlaceholder('Write what you understood from this page…')
  await composer.fill(NOTE_UNVERIFIED)
  await composer.press('Enter')
  await noteCard(NOTE_UNVERIFIED).waitFor()
  await until(() => judge.calls, (n) => n === 3, 'the judge stub answered the incorrect Note')
  judge.verdict = 'correct'
  await link(noteCard(NOTE_UNVERIFIED), [B])
  const bArticles = await until(() => s.api(`/nodes/${nB.id}/articles`), (a) => a.length === 1, `${B} has 1 Matching Article`)
  expect(bArticles[0].webSourceId === w1 && bArticles[0].verifiedNoteCount === 0, `${B}'s article has 0 verified Notes`)
  await closeNotes()
  await fitAndClick(nA.id)
  await page.getByRole('heading', { name: A, level: 2 }).waitFor()
  await page.locator('details').getByRole('button', { name: new RegExp(`^${ARTICLE_TITLE}`) }).click()
  await page.waitForURL((u) => u.searchParams.get('verified') === nA.id)
  await fitAndClick(nB.id)
  await page.getByRole('heading', { name: B, level: 2 }).waitFor()
  await page.locator('details').getByRole('button', { name: new RegExp(`^${ARTICLE_TITLE}`) }).click()
  await page.waitForTimeout(400)
  expect(param('verified') !== nB.id, `the URL has no verified=${nB.id} (got ${page.url()})`)
  expect(param('src') === w1, `the reader still shows ${ARTICLE_TITLE}`)
  await page.getByRole('button', { name: 'Verified · 1' }).waitFor()
  await s.capture('unverified-row-keeps-verified')

  step(`5. Finding 9: unlink "${D}", then delete "${C}" while Saved articles shows No concept yet`)
  await openSavedArticles()
  await rows.filter({ hasText: SECOND_ARTICLE_TITLE }).getByRole('button', { name: new RegExp(`^${SECOND_ARTICLE_TITLE}`) }).click()
  await page.waitForURL((u) => u.searchParams.get('src') === w2)
  if (await savedList.isVisible()) { await closeSavedArticles() }
  await openNotes()
  await noteCard(NOTE_UNLINKED).getByRole('button', { name: `Unlink ${D}` }).click()
  await until(() => noteOn(w2, NOTE_UNLINKED), (n) => n?.nodeIds.join() === nC.id, `the ${SECOND_ARTICLE_TITLE} Note links only ${C}`)
  await closeNotes()
  await openSavedArticles()
  await savedList.getByRole('button', { name: 'No concept yet', exact: true }).click()
  await savedList.getByText('No saved articles match this filter.').waitFor()
  await s.capture('no-concept-empty')
  await fitAndClick(nC.id)
  await page.getByRole('heading', { name: C, level: 2 }).waitFor()
  await page.getByRole('button', { name: 'Node settings' }).click()
  page.once('dialog', (d) => d.accept())
  await page.getByText('Delete node', { exact: true }).click()
  await g.waitNode(nC.id, 'detached')
  texts = await until(rowTexts, (t) => t.length === 1 && t[0].includes(SECOND_ARTICLE_TITLE) && t[0].includes('1 unlinked note'), `${SECOND_ARTICLE_TITLE} appears under No concept yet with "1 unlinked note"`)
  await s.capture('deleted-node-refreshes-list')
  const afterNodeDelete = (await s.api('/web-sources')).find((w) => w.id === w2)
  expect(afterNodeDelete.linkedNodeIds.length === 0 && afterNodeDelete.unlinkedNoteCount === 1, `GET /api/web-sources: ${SECOND_ARTICLE_TITLE} has no links`)
  await savedList.getByRole('button', { name: 'All', exact: true }).click()
  await closeSavedArticles()

  step(`6. Finding 8: with ${ARTICLE_TITLE} open and "${A}" selected, delete ${ARTICLE_TITLE} from Saved articles`)
  await fitAndClick(nA.id)
  await page.getByRole('heading', { name: A, level: 2 }).waitFor()
  await page.locator('details').getByRole('button', { name: new RegExp(`^${ARTICLE_TITLE}`) }).click()
  await page.waitForURL((u) => u.searchParams.get('src') === w1)
  await page.getByText(`Checked against: ${ARTICLE_TITLE}`).waitFor()
  await page.getByText(NOTE_LINKED).waitFor()
  await s.capture('before-source-delete')
  await openSavedArticles()
  page.once('dialog', (d) => d.accept())
  await savedList.getByRole('button', { name: `Delete ${ARTICLE_TITLE}` }).click()
  await until(rowTexts, (t) => t.length === 1, 'Saved articles lists 1 row after the delete')
  await closeSavedArticles()
  await until(() => param('src'), (src) => src !== w1, `the URL drops ?src=${w1}`)
  await until(() => page.getByText(NOTE_LINKED).count(), (n) => n === 0, 'NodePanel drops the deleted Note')
  await until(() => page.getByText(/^Checked against:/).count(), (n) => n === 0, 'the Checked against chip is gone')
  await until(() => page.locator('details').filter({ hasText: ARTICLE_TITLE }).count(), (n) => n === 0, 'Articles drops the deleted Web Source')
  await s.capture('after-source-delete')
  await page.getByRole('tab', { name: /^Notes/ }).click()
  await page.getByPlaceholder(`Write what you understand about ${A} in your own words…`).fill(NOTE_AFTER)
  await page.getByRole('button', { name: 'Save', exact: true }).click()
  await page.getByText(NOTE_AFTER).waitFor()
  await until(() => judge.calls, (n) => n === 4, 'the new Note was judged')
  const aNotes = await s.api(`/nodes/${nA.id}/notes`)
  expect(aNotes.length === 1 && aNotes[0].text === NOTE_AFTER && !aNotes[0].webSourceId, `GET /api/nodes/:id/notes holds only the new Note (got ${aNotes.length})`)
  expect((await s.api('/web-sources')).map((w) => w.id).join() === w2, `GET /api/web-sources holds only ${SECOND_ARTICLE_TITLE}`)
  await s.capture('note-saved-after-delete')

  expect(consoleErrors.length === 0, `0 console errors (got ${JSON.stringify(consoleErrors)})`)
  ok = true
} catch (error) {
  step(`ERROR ${error.stack ?? error}`)
  await s.capture('failure').catch(() => {})
} finally {
  step(`console errors: ${consoleErrors.length}`)
  await fixture.close()
  await s.close(ok)
  console.log(ok ? 'RESULT pass' : 'RESULT fail')
  process.exitCode = ok ? 0 : 1
}
