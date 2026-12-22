import { expect, loadRun, session } from '../scripts/lib.mjs'

// Desktop Tutor workspace: entry and history, the experiment controls, a sent message and its
// preview reply, the reference sidebar (formulas, articles, lock, rail), and what a reload keeps.
const run = loadRun(process.argv[2])
const s = await session(run, 'tutor')
const { page, step } = s
let ok = false

const param = (name) => new URL(page.url()).searchParams.get(name)
const tutorButton = page.getByRole('button', { name: 'Tutor', exact: true })
const primary = page.getByRole('navigation', { name: 'Primary' })
const experiment = page.getByLabel('Experiment', { exact: true })
const chat = page.getByRole('region', { name: 'Tutor chat' })
const reply = page.getByRole('textbox', { name: 'Reply' })
const reference = page.getByRole('complementary', { name: 'Reference' })
const rail = page.getByRole('navigation', { name: 'Reference rail' })
const cards = reference.getByRole('tabpanel').getByRole('listitem')

try {
  const before = await s.api('/graph')
  await page.goto(run.WEB_URL)

  step('Tutor in the reader top bar opens the workspace and pushes a history entry')
  await tutorButton.waitFor()
  const entries = await page.evaluate(() => history.length)
  await tutorButton.click()
  await page.getByRole('heading', { name: 'Short the terminals', level: 1 }).waitFor()
  expect(param('mode') === 'tutor', 'the URL has mode=tutor')
  expect(await page.evaluate(() => history.length) === entries + 1, 'opening the tutor pushed one entry')
  await s.assertViewportLocked(['[aria-label="Tutor chat"]', '[aria-label="Reply"]', 'aside[aria-label="Reference"]'])
  await s.capture('open')

  step('the A–B wire toggle and Experiment size change the experiment')
  const wire = page.getByRole('button', { name: 'A–B wire' })
  await page.getByText('A–B shorted by a wire').waitFor()
  await wire.click()
  await page.getByText('A–B open', { exact: true }).waitFor()
  expect(await wire.getAttribute('aria-pressed') === 'false', 'the wire toggle is off')
  expect(await experiment.getByRole('listitem').count() === 3, 'Normal lists 3 questions')
  await page.getByRole('button', { name: 'Larger', exact: true }).click()
  await page.getByRole('heading', { name: 'Then put the model to work' }).waitFor()
  expect(await experiment.getByRole('listitem').count() === 8, 'Larger lists 8 questions')
  await s.capture('larger-open')

  step('Shift+Enter breaks the line, Enter sends, and the reply is marked as a preview')
  await reply.fill('Qzxv first line')
  await reply.press('Shift+Enter')
  await reply.pressSequentially('Qzxv second line')
  expect(await reply.inputValue() === 'Qzxv first line\nQzxv second line', 'Shift+Enter inserted a line break')
  await reply.press('Enter')
  await chat.getByText('Qzxv second line').waitFor()
  await chat.getByText('Preview reply · the live tutor is not connected yet').waitFor()
  expect(await reply.inputValue() === '', 'the box clears after sending')
  expect(await page.getByRole('button', { name: 'Send' }).isDisabled(), 'Send is disabled with an empty box')
  await s.capture('sent')

  step('Expand and Restore change the chat height')
  const height = async () => (await chat.boundingBox()).height
  const fitted = await height()
  await page.getByRole('button', { name: 'Expand chat' }).click()
  await page.getByRole('button', { name: 'Restore chat height' }).waitFor()
  expect(await height() > fitted, 'the expanded chat is taller')
  await page.getByRole('button', { name: 'Restore chat height' }).click()
  await page.getByRole('button', { name: 'Expand chat' }).waitFor()

  step('Unit Toolkit: filter and search')
  expect(await cards.count() === 8, 'the toolkit lists 8 formulas')
  await reference.getByRole('button', { name: 'Kirchhoff', exact: true }).click()
  expect(await cards.count() === 2, 'Kirchhoff lists 2 formulas')
  await reference.getByRole('searchbox', { name: 'Search formulas' }).fill('zzz')
  await reference.getByText('No formula matches “zzz”.').waitFor()

  step('Articles: a built-in passage, then Tutor lock covers the tab')
  await reference.getByRole('tab', { name: 'Articles' }).click()
  await reference.getByRole('button', { name: 'Short circuit' }).click()
  await reference.getByRole('heading', { name: 'Short circuit', level: 2 }).waitFor()
  await page.getByRole('combobox', { name: 'Tutor lock' }).selectOption('Lock Articles')
  await reference.getByRole('heading', { name: 'Locked for this check' }).waitFor()
  await s.capture('articles-locked')
  await reference.getByRole('tab', { name: 'Unit Toolkit' }).click()
  await reference.getByRole('searchbox', { name: 'Search formulas' }).waitFor()

  step('D collapses the sidebar to the rail, but types a letter in the reply box')
  await reply.fill('')
  await reply.press('d')
  expect(await reply.inputValue() === 'd' && await reference.isVisible(), 'D in the reply box only types')
  await reply.evaluate((el) => el.blur())
  await page.keyboard.press('d')
  await rail.waitFor()
  await rail.getByRole('button', { name: 'Open Articles (locked)' }).waitFor()
  await s.capture('rail')

  step('Graph leaves the tutor; Back returns with the conversation and draft')
  await primary.getByRole('button', { name: 'Graph' }).click()
  await page.getByPlaceholder('New concept').waitFor()
  expect(param('mode') === null, 'Graph removes mode=tutor')
  await page.goBack()
  await chat.getByText('Qzxv second line').waitFor()
  expect(await reply.inputValue() === 'd', 'the draft is kept')

  step('Progress opens the workspace with Practice')
  await primary.getByRole('button', { name: 'Progress' }).click()
  await page.waitForFunction(() => new URL(location.href).searchParams.get('tab') === 'practice')
  expect(param('mode') === null, 'Progress removes mode=tutor')
  await s.capture('progress')
  await page.goBack()
  await chat.waitFor()

  step('a reload keeps the tutor and the collapsed sidebar, and resets the conversation')
  await page.reload()
  await chat.waitFor()
  expect(param('mode') === 'tutor', 'mode=tutor survives the reload')
  expect(await rail.isVisible(), 'the sidebar is still collapsed')
  expect(await chat.getByText('Qzxv second line').count() === 0, 'the sent message is gone')
  expect(await reply.inputValue() === '', 'the draft is gone')
  await s.capture('reloaded')

  const after = await s.api('/graph')
  expect(JSON.stringify(after) === JSON.stringify(before), 'the tutor stored nothing in the graph')
  ok = true
} catch (error) {
  step(String(error))
  await s.capture('failure').catch(() => {})
  process.exitCode = 1
} finally {
  await s.close(ok)
}
