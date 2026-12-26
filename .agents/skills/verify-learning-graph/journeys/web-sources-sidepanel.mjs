// The built extension in Chrome's real side panel, beside a stand-in for the course portal.
// Needs `npm run build:extension` first. The judge is stubbed; no request reaches nasm.org.
import fs from 'node:fs'
import path from 'node:path'
import { extensionBrowser } from '../scripts/extension.mjs'
import { expect, loadRun, openMenuItem } from '../scripts/lib.mjs'
import { CHAPTER, COURSE, DEFINITION, LESSON, PORTAL_REFERER, QUOTE, TERM, pageUrl, servePortal } from '../scripts/portalFixture.mjs'
import { articleHtml, ARTICLE_TITLE, stubNoteJudge } from '../scripts/webFixture.mjs'

const EXISTING = 'Qzxv shoulder load'
const CREATED = 'Qzxv desk posture'
const NOTE = 'The invented survey says desk workers often have a shoulder that tires first.'
const SECOND_NOTE = 'The chest works early while the upper back works late.'
const BLOG_URL = 'https://blog.example.test/posts/harness-engineering'
const MISSPELLED = 'Certified Trainer 7th Ed'
const CORRECTED_LESSON = 'Evidence of Dysfunction, corrected'

const run = loadRun(process.argv[2])
const dir = path.join(run.evidence, 'web-sources-sidepanel')
fs.mkdirSync(dir, { recursive: true })
const log = []
const step = (message) => { log.push(message); console.log(message) }
const browser = await extensionBrowser(run, dir)
let shots = 0
let ok = false

async function api(route, init) {
  const response = await fetch(`${run.API_URL}${route}`, {
    ...init,
    headers: { authorization: `Bearer ${run.LG_CAPTURE_TOKEN}`, 'content-type': 'application/json' },
  })
  if (!response.ok) { throw new Error(`${route}: ${response.status} ${await response.text()}`) }
  const body = await response.json()
  if (!init) { fs.writeFileSync(path.join(dir, `api${route.replaceAll('/', '_')}.json`), JSON.stringify(body, null, 2)) }
  return body
}

async function capture(name, page, content = page.locator('body')) {
  const base = path.join(dir, `${String(++shots).padStart(2, '0')}-${name}`)
  await page.screenshot({ path: `${base}.png` })
  fs.writeFileSync(`${base}.aria.yml`, await content.ariaSnapshot())
  step(`captured ${path.basename(base)}`)
}

const same = (actual, expected, message) =>
  expect(JSON.stringify(actual) === JSON.stringify(expected), `${message}: got ${JSON.stringify(actual)}, wanted ${JSON.stringify(expected)}`)

let panelPage = null
try {
  const { context } = browser
  const concept = await api('/nodes', { method: 'POST', body: JSON.stringify({ term: EXISTING, x: 0, y: 0, articleTitle: null, autoResolveWikipedia: false }) })
  const portal = await servePortal(context)

  step('options page: set the app URL')
  const options = await context.newPage()
  await options.goto(`chrome-extension://${browser.id}/options.html`)
  await options.locator('#origin').fill(run.WEB_URL)
  await options.keyboard.press('Enter')
  await options.getByText(`load ${run.WEB_URL}`).waitFor()
  await options.close()

  step('the portal refuses a direct request, and opens from the portal')
  const tab = await context.newPage()
  same((await tab.goto(pageUrl(3))).status(), 403, 'a request with no portal Referer')
  same((await tab.goto(pageUrl(3), { referer: PORTAL_REFERER })).status(), 200, 'a request from the portal')
  await capture('portal-page', tab)

  step('click the toolbar button: the side panel opens and reads the page by itself')
  panelPage = await browser.clickToolbarButton(tab)
  const judge = await stubNoteJudge(panelPage.context(), run, step)
  judge.quotes = [QUOTE]
  const panel = panelPage.frameLocator('iframe')
  const field = (name) => panel.getByRole(name === 'Course' ? 'combobox' : 'textbox', { name, exact: true })
  await field('Page title').waitFor()
  const found = {}
  for (const name of ['Course', 'Chapter', 'Chapter name', 'Lesson', 'Lesson name', 'Page', 'Page title']) { found[name] = await field(name).inputValue() }
  same(found, {
    Course: COURSE, Chapter: '1', 'Chapter name': CHAPTER, Lesson: '4', 'Lesson name': LESSON, Page: '3', 'Page title': 'Shoulder Dysfunction',
  }, 'the place found on the page')
  same(await api('/web-sources'), [], 'reading a page stores nothing')
  same(await browser.worker.evaluate(async () => (await chrome.permissions.getAll()).origins), [], 'no site access was asked for')
  await capture('panel-read', panelPage, panel.locator('body'))

  step('"Always allow" asks Chrome for this origin and no other')
  await panelPage.evaluate(() => {
    chrome.permissions.request = (wanted) => { window.asked = wanted; return Promise.resolve(false) }
  })
  await panel.getByRole('button', { name: 'Always allow on pages-delivery.nasm.org' }).click()
  await panelPage.waitForFunction(() => window.asked)
  same(await panelPage.evaluate(() => window.asked), { origins: ['https://pages-delivery.nasm.org/*'] }, 'the permission request')

  step('correct the lesson name and the page title, then save with a first Note, after one expired preview')
  await field('Lesson name').fill(CORRECTED_LESSON)
  await field('Page title').fill('Tired Shoulders')
  await panel.getByText('Lesson 4, page 3: Tired Shoulders').first().waitFor()
  let expired = 0
  await panelPage.context().route('**/api/web-sources/capture-note', async (route) => {
    if (expired++ > 0) { return route.fallback() }
    const sent = route.request().postDataJSON()
    return route.continue({ postData: JSON.stringify({ ...sent, previewId: 'expired' }) })
  })
  await panel.getByPlaceholder('Write what you understood from this page…').fill(NOTE)
  await panel.getByRole('button', { name: 'Save', exact: true }).click()
  await panel.getByRole('button', { name: 'Open in Learning Graph' }).waitFor()
  await panel.getByText('Substantiated', { exact: true }).waitFor()
  same(expired, 2, 'capture-note calls: one refused with 409, one stored')
  let sources = await api('/web-sources')
  same(sources.map(({ title, captureMethod, coursePlace, noteCount }) => ({ title, captureMethod, coursePlace, noteCount })), [{
    title: 'Lesson 4, page 3: Tired Shoulders',
    captureMethod: 'browser_dom',
    coursePlace: { course: COURSE, chapter: { number: 1, title: CHAPTER }, lesson: { number: 4, title: CORRECTED_LESSON }, page: 3, pageTitle: 'Tired Shoulders' },
    noteCount: 1,
  }], 'the saved page')
  const page3 = sources[0].id
  const { html } = await api(`/web-sources/${page3}`)
  expect(html.includes(QUOTE), 'the copy has the text of the closed shadow root')
  expect(html.includes(`<strong>${TERM}</strong>: ${DEFINITION}`), 'the copy has the key term with its definition')
  expect(!html.includes('CHAPTER 1') && !/<a[^>]*>4<\/a>/.test(html), 'the copy has no course bar and no page selector')
  expect(!(await panel.locator('body').innerText()).includes('/s/2/o/'), 'the panel does not show the URL')
  await capture('first-note-saved', panelPage, panel.locator('body'))

  step('link the Note to an existing concept and to a new one')
  await panel.getByPlaceholder('Link concepts…').click()
  const filter = panel.getByRole('combobox', { name: 'Search or create concept', expanded: true })
  await filter.fill('Qzxv shoulder')
  await panel.getByRole('option', { name: EXISTING }).click()
  await filter.fill(CREATED)
  await panel.getByRole('option', { name: `Create “${CREATED}”` }).click()
  await panel.getByRole('option', { name: CREATED, selected: true }).waitFor()
  await panelPage.keyboard.press('Escape')
  await panel.getByRole('button', { name: `Unlink ${CREATED}` }).waitFor()
  const created = (await api('/graph')).nodes.find((node) => node.term === CREATED)
  const linked = (await api(`/web-sources/${page3}/notes`))[0].nodeIds
  same(linked, [concept.id, created?.id], 'the concepts linked to the Note')
  await capture('concepts-linked', panelPage, panel.locator('body'))

  step('"Verified" paints the cited quote inside the closed shadow root of the live page')
  const painted = () => tab.evaluate(() => [...(CSS.highlights.get('lg-verified') ?? [])].map((range) => ({
    text: String(range),
    inShadowRoot: range.startContainer.getRootNode() !== document,
    color: getComputedStyle(range.startContainer.parentElement, '::highlight(lg-verified)').backgroundColor,
  })))
  const toggle = panel.getByRole('button', { name: 'Verified · 1' })
  same([await toggle.getAttribute('aria-pressed'), await toggle.getAttribute('title')], ['false', 'Show the sections your substantiated notes cite'], 'the toggle before painting')
  const beforePaint = await tab.evaluate(() => document.querySelector('.q1').outerHTML)
  await toggle.click()
  await tab.waitForFunction(() => CSS.highlights.get('lg-verified')?.size === 1)
  same(await painted(), [{ text: QUOTE, inShadowRoot: true, color: 'rgba(187, 247, 208, 0.9)' }], 'the painted text')
  await capture('quote-painted', tab)
  await toggle.click()
  await tab.waitForFunction(() => !CSS.highlights.has('lg-verified'))
  same(await tab.evaluate(() => document.querySelector('.q1').outerHTML), beforePaint, 'the course bar of the live page')

  step('start a second Note on page 3, then go to page 4: the draft stays with page 3')
  const composer = panel.getByPlaceholder('Write what you understood from this page…')
  await composer.fill(SECOND_NOTE)
  await tab.getByRole('link', { name: '4', exact: true }).click()
  await panel.getByText('The browser is on another page.').waitFor()
  same(await composer.inputValue(), SECOND_NOTE, 'the draft')
  await capture('draft-kept', panelPage, panel.locator('body'))
  await panel.getByRole('button', { name: 'Save', exact: true }).click()
  await panel.getByText(SECOND_NOTE).waitFor()
  same((await api(`/web-sources/${page3}/notes`)).map((note) => note.text), [NOTE, SECOND_NOTE], 'the Notes of page 3')

  step('show page 4: its own text is read, not the text page 3 left behind')
  await panel.getByRole('button', { name: 'Show the open page' }).click()
  await field('Page title').waitFor()
  same([await field('Page').inputValue(), await field('Page title').inputValue()], ['4', 'Knee Injuries'], 'page 4')
  await field('Lesson name').fill(CORRECTED_LESSON)
  await field('Course').fill(MISSPELLED)
  await panel.getByRole('option', { name: COURSE }).waitFor()
  await capture('course-suggested', panelPage, panel.locator('body'))
  await panel.getByRole('option', { name: COURSE }).click()
  same(await field('Course').inputValue(), COURSE, 'the picked course')
  await field('Course').fill(MISSPELLED)
  await panelPage.keyboard.press('Escape')
  same(await field('Course').inputValue(), MISSPELLED, 'the typed course')
  await capture('page-4-read', panelPage, panel.locator('body'))
  await panel.getByRole('button', { name: 'Save page' }).click()
  await panel.getByRole('button', { name: 'Open in Learning Graph' }).waitFor()
  sources = await api('/web-sources')
  const page4 = sources.find((source) => source.coursePlace.page === 4)
  same([sources.length, page4?.title], [2, 'Lesson 4, page 4: Knee Injuries'], 'two saved pages')
  expect((await api(`/web-sources/${page4.id}`)).html.includes('look above and below the joint'), 'page 4 has its own text')
  same(await api(`/web-sources/${page4.id}/notes`), [], 'page 4 has no Note')

  step('page 3 has Notes: edit its page title in the panel, and its text and Notes stay')
  await tab.goBack()
  await panel.getByRole('button', { name: 'Edit details' }).click()
  await field('Page title').fill('Weary Shoulders')
  await capture('edit-saved-page', panelPage, panel.locator('body'))
  await panel.getByRole('button', { name: 'Save details' }).click()
  await panel.getByRole('heading', { name: 'Lesson 4, page 3: Weary Shoulders', level: 1 }).waitFor()
  same((await api(`/web-sources/${page3}`)).html, html, 'the saved text')
  same((await api(`/web-sources/${page3}/notes`)).length, 2, 'the Notes')
  await panel.getByRole('button', { name: 'Edit details' }).click()
  await field('Page title').fill('Tired Shoulders')
  await panel.getByRole('button', { name: 'Save details' }).click()
  await panel.getByRole('heading', { name: 'Lesson 4, page 3: Tired Shoulders', level: 1 }).waitFor()
  await tab.goForward()
  await panel.getByRole('heading', { name: 'Lesson 4, page 4: Knee Injuries', level: 1 }).waitFor()

  step('go back to page 3 without a click on the toolbar: the panel shows it as saved')
  await tab.goBack()
  await panel.getByRole('heading', { name: 'Lesson 4, page 3: Tired Shoulders', level: 1 }).waitFor()
  await panel.getByText(SECOND_NOTE).waitFor()

  step('a tab the extension has no access to: the panel says how to read it and reads nothing')
  const app = await context.newPage()
  await app.goto(run.WEB_URL)
  await panel.getByText('Learning Graph cannot see this tab.').waitFor()
  await capture('tab-without-access', panelPage, panel.locator('body'))

  step('a click on the toolbar button reads an ordinary page: a title, and no course fields')
  await context.route(BLOG_URL, (route) => route.fulfill({ contentType: 'text/html', body: articleHtml() }))
  const blog = await context.newPage()
  await blog.goto(BLOG_URL)
  await browser.clickToolbarButton(blog)
  await panel.getByRole('heading', { name: ARTICLE_TITLE, level: 1 }).waitFor()
  await panel.getByRole('button', { name: 'Save page' }).waitFor()
  same(await field('Course').count(), 0, 'course fields on an ordinary page')
  await composer.fill('A draft about harnesses.')
  await capture('ordinary-page', panelPage, panel.locator('body'))
  await tab.bringToFront()
  await panel.getByRole('button', { name: 'Show the open page' }).click()
  await panel.getByRole('heading', { name: 'Lesson 4, page 3: Tired Shoulders', level: 1 }).waitFor()
  await panel.getByText(`Unsaved note on “${ARTICLE_TITLE}”.`).waitFor()
  same(await composer.inputValue(), '', 'the draft shown on page 3')
  await panel.getByRole('button', { name: 'Continue writing' }).click()
  same(await composer.inputValue(), 'A draft about harnesses.', 'the kept draft')
  await blog.bringToFront()
  await panel.getByRole('button', { name: 'Save page' }).click()
  await panel.getByRole('button', { name: 'Open in Learning Graph' }).waitFor()
  same(await composer.inputValue(), 'A draft about harnesses.', 'the draft after "Save page"')
  const ordinary = (await api('/web-sources')).find((source) => source.title === ARTICLE_TITLE)
  same([ordinary?.captureMethod, ordinary?.coursePlace, ordinary?.noteCount], ['browser_dom', null, 0], 'the ordinary page')
  await app.bringToFront()
  await app.reload()

  step('Sources: the two pages are under their course, chapter and lesson')
  await openMenuItem(app, 'Sources')
  const strayCourse = app.getByRole('region', { name: MISSPELLED })
  await strayCourse.waitFor()
  await capture('course-split', app)
  step('the misspelled course is its own group: pick the right course on its page, and the groups join')
  await strayCourse.getByRole('button', { name: 'Edit details of Lesson 4, page 4: Knee Injuries' }).click()
  await strayCourse.getByRole('combobox', { name: 'Course', exact: true }).click()
  await app.getByRole('option', { name: COURSE }).click()
  await capture('edit-in-sources', app)
  await strayCourse.getByRole('button', { name: 'Save details' }).click()
  await strayCourse.waitFor({ state: 'detached' })
  const course = app.getByRole('region', { name: COURSE })
  await course.waitFor()
  same(await course.getByRole('heading').allInnerTexts().then((texts) => texts.map((text) => text.split('\n')[0])), [
    COURSE, `Chapter 1. ${CHAPTER}`, `Lesson 4. ${CORRECTED_LESSON}`,
  ], 'the headings')
  const rows = () => course.locator('li[aria-label^="Lesson"]').evaluateAll((items) => items.map((item) => item.getAttribute('aria-label')))
  same(await rows(), ['Lesson 4, page 3: Tired Shoulders', 'Lesson 4, page 4: Knee Injuries'], 'the pages in order')
  await course.getByText('Page 3', { exact: true }).waitFor()
  same(await course.getByText('nasm.org').count(), 0, 'rows that name the host')
  await app.getByRole('list', { name: 'Other sources' }).getByRole('listitem', { name: ARTICLE_TITLE }).waitFor()
  await capture('sources-by-course', app)

  step('the text filter matches the chapter, "No concept yet" still applies, and the course folds')
  const text = app.getByRole('textbox', { name: 'Filter sources' })
  await text.fill('modern state')
  same((await rows()).length, 2, 'rows that match the chapter name')
  await text.fill('')
  await app.getByRole('button', { name: 'No concept yet' }).click()
  same(await rows(), ['Lesson 4, page 4: Knee Injuries'], 'rows with no concept')
  await app.getByRole('button', { name: 'All', exact: true }).click()
  const fold = course.getByRole('button', { name: COURSE })
  await fold.click()
  same(await fold.getAttribute('aria-expanded'), 'false', 'the folded course')
  await course.getByText('Page 3', { exact: true }).waitFor({ state: 'hidden' })
  await capture('course-folded', app)
  same([portal.refused, judge.calls], [1, 2], 'refused portal requests, judge calls')
  ok = true
} catch (error) {
  step(`FAIL ${error.stack}`)
  if (panelPage) { await capture('failure-panel', panelPage, panelPage.frameLocator('iframe').locator('body')).catch(() => {}) }
  for (const page of browser.context.pages()) { await capture('failure-page', page).catch(() => {}) }
} finally {
  step(ok ? 'RESULT pass' : 'RESULT fail')
  fs.writeFileSync(path.join(dir, 'journey.log'), `${log.join('\n')}\n`)
  await browser.close()
}
process.exit(ok ? 0 : 1)
