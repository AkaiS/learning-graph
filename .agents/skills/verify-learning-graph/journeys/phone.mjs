// Journey: the phone layout in a 412x915 touch context (a Pixel 7). Search and open an
// article, + Node, switch to Graph, tap a node (stays on Graph), selection bar Read,
// Notes with a multi-line note, Connect two nodes, Define the edge, To do and Practice,
// Feedback, and Back between screens. On every screen: the hidden panes are inert and
// the page does not scroll sideways.
// "+ Node" on "Ohm's law" starts one background Source Claim prefetch (a Claude call);
// every other node is a Qzxv term with no article, so nothing else calls Claude.
// Usage: node .agents/skills/verify-learning-graph/journeys/phone.mjs RUN_DIR
import { expect, loadRun, session } from '../scripts/lib.mjs'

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
const node = (term) => page.locator('.react-flow__node', { hasText: term })
const selectionBar = page.getByRole('toolbar', { name: 'Selection' })

// The shown screen is the one slot without inert; the other two are inert and hidden.
// The page itself never scrolls sideways.
async function checkScreen(expected, label) {
  const state = await page.evaluate(() => ({
    hash: location.hash,
    slots: [...document.querySelectorAll('[data-phone-screen]')].map((el) => ({
      screen: el.getAttribute('data-phone-screen'),
      inert: el.inert,
      visibility: getComputedStyle(el).visibility,
    })),
    // The slot drawn at the middle of the screen (a hidden pane's content must not show through).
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
  await page.getByRole('combobox').fill(ARTICLE)
  const option = page.getByRole('option', { name: /Ohm's law/i }).first()
  await option.waitFor({ timeout: 15000 })
  await option.tap()
  await page.locator('article h1', { hasText: ARTICLE }).waitFor({ timeout: 15000 })
  await checkScreen('reader', 'reader-article')

  step('tap + Node in the reader toolbar')
  await page.getByRole('button', { name: 'Node', exact: true }).tap()
  await page.getByRole('button', { name: 'In graph' }).waitFor()
  const g1 = await s.api('/graph')
  const articleNode = g1.nodes.find((n) => n.term === ARTICLE)
  expect(articleNode?.articleTitle === ARTICLE, `the "${ARTICLE}" node is stored with its article`)

  step('switch to Graph and add two concepts with the + button')
  await navItem('Graph').tap()
  for (const term of [SOURCE, TARGET]) {
    await page.getByRole('button', { name: 'Add a concept' }).tap()
    await page.getByPlaceholder('New concept').fill(term)
    await page.getByRole('button', { name: 'Add', exact: true }).tap()
    await node(term).waitFor()
  }
  await page.getByRole('button', { name: 'Tidy', exact: true }).tap()
  await page.waitForTimeout(700)
  await checkScreen('graph', 'graph')

  step(`tap the "${ARTICLE}" node: it is selected and the screen stays on Graph`)
  await node(ARTICLE).tap()
  await selectionBar.getByText(ARTICLE).waitFor()
  await checkScreen('graph', 'graph-node-selected')

  step('selection bar Read opens the article')
  await selectionBar.getByRole('button', { name: 'Read', exact: true }).tap()
  await page.locator('article h1', { hasText: ARTICLE }).waitFor()
  await checkScreen('reader', 'read-from-graph')

  step('Back (history.back) returns to Graph')
  await page.evaluate(() => history.back())
  await page.waitForFunction(() => location.hash === '#graph')
  await checkScreen('graph', 'back-to-graph')

  step(`tap "${SOURCE}", then Notes; write a two-line note with Enter and tap Save`)
  await node(SOURCE).tap()
  await selectionBar.getByRole('button', { name: 'Notes', exact: true }).tap()
  const composer = page.getByPlaceholder(`Write what you understand about ${SOURCE} in your own words…`)
  await composer.waitFor()
  await composer.tap()
  await page.keyboard.type(NOTE_LINES[0])
  await page.keyboard.press('Enter')
  await page.keyboard.type(NOTE_LINES[1])
  expect((await composer.inputValue()) === NOTE_LINES.join('\n'), 'Enter inserted a line break instead of saving')
  await checkScreen('panel', 'note-draft')
  await page.getByRole('button', { name: 'Save', exact: true }).tap()
  await page.getByText(NOTE_LINES[1]).waitFor()
  await checkScreen('panel', 'note-saved')
  const sourceNode = (await s.api('/graph')).nodes.find((n) => n.term === SOURCE)
  const notes = await s.api(`/nodes/${sourceNode.id}/notes`)
  expect(notes.length === 1 && notes[0].text === NOTE_LINES.join('\n'), 'the stored note keeps both lines')

  step(`Graph: tap "${SOURCE}", Connect, then tap "${TARGET}"`)
  await navItem('Graph').tap()
  await node(SOURCE).tap()
  await selectionBar.getByRole('button', { name: 'Connect', exact: true }).tap()
  await selectionBar.getByText(`Tap the node “${SOURCE}” points at`).waitFor()
  await s.capture('connect-banner')
  await node(TARGET).tap()
  await selectionBar.getByText(`${SOURCE} → ${TARGET}`).waitFor()
  await checkScreen('graph', 'edge-selected')

  step('selection bar Define opens the edge; describe it and tap Save')
  await selectionBar.getByRole('button', { name: 'Define', exact: true }).tap()
  const description = page.getByPlaceholder(`How does ${SOURCE} relate to ${TARGET}?`)
  await description.waitFor()
  await description.fill(DESCRIPTION)
  await page.getByRole('button', { name: 'Save', exact: true }).tap()
  await page.getByText('Defined', { exact: true }).waitFor()
  await checkScreen('panel', 'edge-defined')
  const g2 = await s.api('/graph')
  const targetNode = g2.nodes.find((n) => n.term === TARGET)
  const edge = g2.edges.find((e) => e.sourceId === sourceNode.id && e.targetId === targetNode?.id)
  expect(edge?.description === DESCRIPTION, `the edge is stored with its description (got ${edge?.description})`)

  step('Back from the edge returns to Graph')
  await page.evaluate(() => history.back())
  await page.waitForFunction(() => location.hash === '#graph')
  await checkScreen('graph', 'back-from-edge')

  step('To do and Practice are reachable from the bottom bar')
  for (const [name, label] of [
    ['To do', 'todo'],
    ['Practice', 'practice'],
  ]) {
    await navItem(name).tap()
    await page.waitForFunction((n) => {
      const current = document.querySelector('nav[aria-label="Screens"] [aria-current="page"]')
      return current?.textContent?.startsWith(n)
    }, name)
    await checkScreen('panel', label)
  }

  step('Feedback dropdown fits on screen; a tap outside closes it')
  await page.getByRole('button', { name: 'Feedback' }).tap()
  const box = page.getByPlaceholder('Describe the issue')
  await box.waitFor()
  const fits = await page.evaluate(() => {
    const r = document.querySelector('textarea[placeholder="Describe the issue"]').parentElement.getBoundingClientRect()
    return { left: r.left, right: r.right, width: innerWidth }
  })
  expect(fits.left >= 0 && fits.right <= fits.width, `Feedback dropdown is inside the viewport (${JSON.stringify(fits)})`)
  await checkScreen('panel', 'feedback-open')
  await page.touchscreen.tap(206, 500)
  await box.waitFor({ state: 'hidden' })

  ok = true
} catch (error) {
  step(String(error))
  await s.capture('failure').catch(() => {})
  process.exitCode = 1
} finally {
  await s.close(ok)
}
