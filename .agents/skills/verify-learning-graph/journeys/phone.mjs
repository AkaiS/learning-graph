import { expect, loadRun, session } from '../scripts/lib.mjs'
import { graph } from '../scripts/graph.mjs'

const ARTICLE = "Ohm's law"
const SOURCE = 'Qzxv phone source'
const TARGET = 'Qzxv phone target'
const NOTE_LINES = ['First line of a phone note.', 'Second line after Enter.']
const DESCRIPTION = 'Phone edge: source leads to target.'

const run = loadRun(process.argv[2])
const s = await session(run, 'phone', {
  viewport: { width: 412, height: 915 },
  deviceScaleFactor: 2.625,
  hasTouch: true,
  isMobile: true,
})
const { page, step } = s
let ok = false

const nav = page.getByRole('navigation', { name: 'Screens' })
const navItem = (name) => nav.getByRole('button', { name: new RegExp(`^${name}`) })
const node = (term) => graph(page).node({ term })
const selectionBar = page.getByRole('toolbar', { name: 'Selection' })
const sheet = (term) => page.getByRole('heading', { name: term, level: 2 })
const blur = () => page.evaluate(() => document.activeElement?.blur())
// The ConceptSheet sits outside the screen slots; close it before a check that reads the slot at the centre.
async function closeSheet() {
  const close = page.getByRole('button', { name: 'Close concept' })
  if (await close.isVisible()) { await close.tap() }
}

async function checkScreen(expected, label) {
  const state = await page.evaluate(() => ({
    hash: location.hash,
    slots: [...document.querySelectorAll('[data-phone-screen]')].map((el) => ({
      screen: el.getAttribute('data-phone-screen'),
      inert: el.inert,
      visibility: getComputedStyle(el).visibility,
    })),
    onTop: document
      .elementFromPoint(innerWidth / 2, innerHeight / 2)
      ?.closest('[data-phone-screen]')
      ?.getAttribute('data-phone-screen'),
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  const shown = state.slots.filter((x) => !x.inert)
  expect(state.slots.length === 3, `${label}: three screen slots are mounted`)
  expect(shown.length === 1 && shown[0].screen === expected, `${label}: only ${expected} is active (${JSON.stringify(state.slots)})`)
  expect(
    state.slots.every((x) => (x.screen === expected) === (x.visibility === 'visible')),
    `${label}: inactive slots are visibility:hidden`,
  )
  expect(state.onTop === expected, `${label}: ${expected} is drawn on top (got ${state.onTop})`)
  expect(state.scrollWidth <= state.innerWidth, `${label}: no horizontal overflow (${state.scrollWidth} > ${state.innerWidth})`)
  step(`${label}: screen=${expected} hash=${state.hash || '(none)'} scrollWidth=${state.scrollWidth}`)
  await s.capture(label)
}

try {
  await page.goto(run.WEB_URL)
  await nav.waitFor()
  expect(await page.evaluate(() => matchMedia('(pointer: coarse)').matches), 'the context matches (pointer: coarse)')
  await checkScreen('reader', 'reader-empty')

  step(`search "${ARTICLE}" and tap the suggestion`)
  await page.getByRole('combobox', { name: 'Search Wikipedia' }).fill(ARTICLE)
  const option = page.getByRole('option', { name: /Ohm's law/i }).first()
  await option.waitFor({ timeout: 15000 })
  await option.tap()
  await page.locator('article h1', { hasText: ARTICLE }).waitFor({ timeout: 15000 })
  await checkScreen('reader', 'reader-article')

  step('save with the bookmark in the top bar, then make a concept in the line under the title')
  await page.getByRole('button', { name: 'Save to Sources', exact: true }).tap()
  await page.getByRole('button', { name: 'Saved. Add a concept', exact: true }).tap()
  await page.getByRole('button', { name: `New “${ARTICLE}”` }).tap()
  await page.getByRole('button', { name: `Show in graph: ${ARTICLE}` }).waitFor()
  await page.getByRole('button', { name: 'Done', exact: true }).tap()
  await page.getByRole('button', { name: 'Add note' }).waitFor()
  const g1 = await s.api('/graph')
  const articleNode = g1.nodes.find((n) => n.term === ARTICLE)
  expect(articleNode?.articleTitle === ARTICLE, `the "${ARTICLE}" node is stored with its article`)
  await checkScreen('reader', 'article-added')

  step('switch to Graph and add two concepts with the + button')
  await navItem('Graph').tap()
  for (const term of [SOURCE, TARGET]) {
    await page.getByRole('button', { name: 'Add a concept' }).tap()
    await page.getByPlaceholder('New concept').fill(term)
    await page.getByRole('button', { name: 'Add', exact: true }).tap()
    await node(term).waitFor()
  }
  await page.getByRole('button', { name: 'Close concept' }).tap()
  await blur()
  await page.getByRole('button', { name: 'Tidy', exact: true }).tap()
  await page.waitForTimeout(700)
  await checkScreen('graph', 'graph')

  step(`tap the "${ARTICLE}" node: its ConceptSheet opens and the screen stays on Graph`)
  await node(ARTICLE).tap()
  await sheet(ARTICLE).waitFor()
  await checkScreen('graph', 'graph-node-selected')

  step('the ConceptSheet article button opens the article')
  await page.getByRole('button', { name: `${ARTICLE}. Open “${ARTICLE}” in the reader` }).tap()
  await page.locator('article h1', { hasText: ARTICLE }).waitFor()
  await checkScreen('reader', 'read-from-graph')

  step('follow a link to a second article, switch to Graph, then Back returns to the first article on Read')
  const wikiLink = page.locator('article a[href^="./"]').first()
  await wikiLink.waitFor({ timeout: 15000 })
  await wikiLink.tap()
  await page.waitForFunction((first) => {
    const h1 = document.querySelector('article h1')?.textContent?.trim()
    return Boolean(h1 && h1 !== first)
  }, ARTICLE, { timeout: 15000 })
  const secondArticle = (await page.locator('article h1').textContent())?.trim()
  await navItem('Graph').tap()
  await closeSheet()
  await checkScreen('graph', 'graph-after-second-article')
  await page.evaluate(() => history.back())
  await page.locator('article h1', { hasText: ARTICLE }).waitFor({ timeout: 15000 })
  await checkScreen('reader', 'back-to-first-article')
  await page.evaluate(() => history.forward())
  await page.locator('article h1', { hasText: secondArticle }).waitFor({ timeout: 15000 })
  await page.evaluate(() => history.back())
  await page.locator('article h1', { hasText: ARTICLE }).waitFor({ timeout: 15000 })

  step('bottom bar Graph switches back to Graph')
  await navItem('Graph').tap()
  await closeSheet()
  await checkScreen('graph', 'back-to-graph')

  step(`tap "${SOURCE}", then Write a note; Enter inserts a line break, Save note saves`)
  await node(SOURCE).tap()
  await page.getByRole('button', { name: 'Write a note' }).tap()
  const composer = page.getByPlaceholder('Write a note…')
  await composer.waitFor()
  await composer.tap()
  await page.keyboard.type(NOTE_LINES[0])
  await page.keyboard.press('Enter')
  await page.keyboard.type(NOTE_LINES[1])
  expect((await composer.inputValue()) === NOTE_LINES.join('\n'), 'Enter inserted a line break instead of saving')
  // The bottom bar is hidden while the note box has focus.
  await nav.waitFor({ state: 'hidden' })
  expect(await page.evaluate(() => location.hash) === '#graph', 'the note is written on the Graph screen')
  await s.capture('note-draft')
  await page.getByRole('button', { name: 'Save note' }).tap()
  await page.getByText(NOTE_LINES[1]).waitFor()
  await s.capture('note-saved')
  const sourceNode = (await s.api('/graph')).nodes.find((n) => n.term === SOURCE)
  const notes = await s.api(`/nodes/${sourceNode.id}/notes`)
  expect(notes.length === 1 && notes[0].text === NOTE_LINES.join('\n'), 'the stored note keeps both lines')

  step(`Connect to another concept from the "${SOURCE}" sheet, then tap "${TARGET}"`)
  await page.getByRole('button', { name: 'Back to concept' }).tap()
  await blur()
  await page.getByRole('button', { name: 'Connect to another concept' }).tap()
  await selectionBar.getByText(`Tap the node “${SOURCE}” points at`).waitFor()
  await s.capture('connect-banner')
  await node(TARGET).tap()
  await selectionBar.getByText(`${SOURCE} → ${TARGET}`).waitFor()
  await checkScreen('graph', 'edge-selected')

  step('Define connection opens the define sheet; describe the edge and tap Save definition')
  await selectionBar.getByRole('button', { name: 'Define connection' }).tap()
  const description = page.getByPlaceholder(`How does ${SOURCE} relate to ${TARGET}?`)
  await description.waitFor()
  await description.fill(DESCRIPTION)
  await page.getByRole('button', { name: 'Save definition' }).tap()
  await page.getByText('Edit the connection').waitFor()
  expect(await page.evaluate(() => location.hash) === '#graph', 'the edge is defined on the Graph screen')
  await s.capture('edge-defined')
  const g2 = await s.api('/graph')
  const targetNode = g2.nodes.find((n) => n.term === TARGET)
  const edge = g2.edges.find((e) => e.sourceId === sourceNode.id && e.targetId === targetNode?.id)
  expect(edge?.description === DESCRIPTION, `the edge is stored with its description (got ${edge?.description})`)
  await page.getByRole('button', { name: 'Hide define sheet' }).tap()
  await blur()
  await selectionBar.getByRole('button', { name: 'Edit definition' }).waitFor()
  await checkScreen('graph', 'back-from-edge')

  step('Practice is reachable from the bottom bar')
  await navItem('Practice').tap()
  await page.waitForFunction(() => {
    const current = document.querySelector('nav[aria-label="Screens"] [aria-current="page"]')
    return current?.textContent?.startsWith('Practice')
  })
  expect(new URL(page.url()).searchParams.get('tab') === 'practice', 'the URL has tab=practice')
  await checkScreen('panel', 'practice')

  ok = true
} catch (error) {
  step(String(error))
  await s.capture('failure').catch(() => {})
  process.exitCode = 1
} finally {
  await s.close(ok)
}
