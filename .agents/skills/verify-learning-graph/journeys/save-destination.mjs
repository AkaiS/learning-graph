// The reader names where an article is saved: before the save, after it, and in the panel that changes it.
// Desktop first, then phone, then the panel with 400 concepts.
// Launch with ANTHROPIC_BASE_URL=http://127.0.0.1:9 so the Source Claim prefetches reach no model.
import { expect, loadRun, openMenuItem, session } from '../scripts/lib.mjs'
import { graph } from '../scripts/graph.mjs'

const run = loadRun(process.argv[2])
const ACTIVE = 'Electromagnetism'
const OTHER = 'Vector calculus'
const PHONE = { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 }

async function journey(feature, options, drive) {
  if (process.exitCode) { return }
  const s = await session(run, feature, options)
  let ok = false
  try {
    await drive(s, helpers(s))
    ok = true
  } catch (error) {
    s.step(`FAILED: ${error.message}`)
    await s.capture('failure').catch(() => {})
    process.exitCode = 1
  } finally {
    await s.close(ok)
  }
}

function helpers(s) {
  const { page } = s
  const button = (name, options) => page.getByRole('button', { name, exact: true, ...options })
  const h = {
    button,
    panel: page.getByRole('dialog', { name: 'Where this source is saved' }),
    // The trigger stays focused under a closing panel for one frame, so wait for the focus.
    focused: (name) =>
      page.waitForFunction(
        (n) => (document.activeElement?.getAttribute('aria-label') ?? document.activeElement?.textContent?.trim()) === n, name, { timeout: 3000 },
      ),
    async openArticle(title) {
      await page.goto(`${run.WEB_URL}/?article=${encodeURIComponent(title)}`)
      await page.locator('article h1', { hasText: title }).waitFor({ timeout: 20000 })
    },
    concept: (term) => h.panel.getByRole('list', { name: 'Concepts' }).getByRole('listitem').filter({ hasText: term }).getByRole('button').first(),
    // The stored Source of an article: its concepts, each with its Domains.
    async stored(title) {
      const source = (await s.api('/sources')).find((x) => x.wikipediaTitle === title)
      if (!source) { return null }
      const { nodes, domains } = await s.api('/graph')
      return source.nodeIds.map((id) => ({
        term: nodes.find((n) => n.id === id).term,
        domains: domains.filter((d) => d.memberIds.includes(id)).map((d) => d.name),
      }))
    },
    async expectStored(title, wanted) {
      const got = await h.stored(title)
      expect(JSON.stringify(got) === JSON.stringify(wanted), `"${title}" is stored as ${JSON.stringify(wanted)} (got ${JSON.stringify(got)})`)
      s.step(`API: "${title}" ${JSON.stringify(got)}`)
    },
    nodeCount: async () => (await s.api('/graph')).nodes.length,
  }
  return h
}

const domainOnly = (term, ...domains) => ({ term, domains })

await journey('save-destination-desktop', { viewport: { width: 1512, height: 900 } }, async (s, h) => {
  const { page, step } = s
  const { button, panel } = h

  step(`arrange through the API: "${ACTIVE}" (Magnetic flux) and "${OTHER}" (Curl), no articles`)
  const add = (term, x, y) => s.arrange('POST', '/nodes', { term, x, y, autoResolveWikipedia: false })
  for (const [x, [center, member]] of [[ACTIVE, 'Magnetic flux'], [OTHER, 'Curl']].entries()) {
    const domain = await s.arrange('POST', '/domains', { centerId: (await add(center, x * 600, 0)).id })
    await s.arrange('PUT', `/domains/${domain.id}/members/${(await add(member, x * 600 + 200, 120)).id}`, {})
  }

  step('empty reader: the bar has the title search and the Menu, and no save control')
  await page.goto(run.WEB_URL)
  await button('Menu').waitFor()
  expect((await button('Choose where to save').count()) === 0, 'no save control without an article')
  await s.capture('empty-reader')

  step('1. not saved: the button names Sources')
  await h.openArticle('Vector field')
  await button('Save to Sources').waitFor()
  await page.getByRole('link', { name: 'Open on Wikipedia' }).waitFor()
  await s.capture('unsaved')
  const field = async () => Math.round((await page.getByRole('combobox', { name: 'Search Wikipedia' }).boundingBox()).width)
  step(`title field width, not saved: ${await field()}px`)
  const nodesBefore = await h.nodeCount()

  step('2. the panel takes focus; Escape closes it and gives focus back to the arrow')
  await button('Choose where to save').click()
  await panel.waitFor()
  expect(await panel.evaluate((el) => el.contains(document.activeElement)), 'the panel holds the focus')
  await s.capture('unsaved-panel')
  await page.keyboard.press('Escape')
  await panel.waitFor({ state: 'detached' })
  await h.focused('Choose where to save')

  step('3. a save that fails claims nothing')
  await page.route('**/api/sources', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 500, json: { error: 'Qzxv save failed' } }) : route.continue()))
  await button('Save to Sources').click()
  await page.getByText('Qzxv save failed').waitFor()
  await button('Save to Sources').waitFor()
  await s.capture('failed-save')
  await page.unroute('**/api/sources')
  await h.expectStored('Vector field', null)

  step('4. a double click on Save saves once, opens nothing and adds no Concept Node')
  await button('Save to Sources').dblclick()
  await button('Saved to Sources').waitFor()
  await page.waitForTimeout(400)
  expect((await panel.count()) === 0, 'the second click does not open the panel')
  expect((await page.getByRole('status').count()) === 0, 'desktop shows no saved toast')
  await s.capture('saved-to-sources')
  step(`title field width, saved to Sources: ${await field()}px`)
  await h.expectStored('Vector field', [])
  expect((await h.nodeCount()) === nodesBefore, 'saving to Sources adds no Concept Node')

  step(`5. a new concept in "${OTHER}" while "${ACTIVE}" is shown`)
  await button('Saved to Sources').click()
  await panel.getByText('Saved to Sources. Not attached to a concept.').waitFor()
  const domainSelect = panel.getByRole('combobox', { name: 'Domain for the new concept' })
  expect((await domainSelect.locator('option:checked').textContent()) === ACTIVE, 'the shown Domain is the default')
  await domainSelect.selectOption({ label: OTHER })
  await s.capture('new-concept-domain')
  await panel.getByRole('button', { name: 'New concept “Vector field”' }).click()
  await button(`Saved to Vector field (${OTHER})`).waitFor()
  await page.getByRole('status').filter({ hasText: OTHER }).waitFor()
  await s.capture('new-concept-other-domain')
  await h.expectStored('Vector field', [domainOnly('Vector field', OTHER)])
  await button(`Domain: ${ACTIVE}`).waitFor()

  step('6. bind a second concept with the keyboard; the panel stays open')
  await button(`Saved to Vector field (${OTHER})`).focus()
  await page.keyboard.press('Enter')
  await panel.waitFor()
  expect((await panel.getByRole('button', { name: /^New concept/ }).count()) === 0, 'New concept is hidden once the namesake exists')
  await panel.getByRole('textbox', { name: 'Find a concept' }).fill('curl')
  await h.concept('Curl').focus()
  await page.keyboard.press('Space')
  await panel.getByRole('button', { name: 'Show in graph: Curl' }).waitFor()
  expect((await h.concept('Curl').getAttribute('aria-pressed')) === 'true', 'Curl reads as pressed')
  await panel.getByRole('textbox', { name: 'Find a concept' }).fill('')
  await s.capture('second-concept-bound')
  await h.expectStored('Vector field', [domainOnly('Vector field', OTHER), domainOnly('Curl', OTHER)])
  await page.keyboard.press('Escape')
  const both = `Saved to Vector field (${OTHER}), Curl (${OTHER})`
  await h.focused(both)
  expect((await button(both).getAttribute('title')) === both, 'the tooltip lists both concepts')
  await s.capture('two-concepts')
  step(`title field width, two concepts: ${await field()}px`)

  step(`7. Show in graph switches to "${OTHER}" and selects the concept; unbinding it changes the label`)
  await button(both).click()
  await panel.getByRole('button', { name: 'Show in graph: Curl' }).click()
  await button(`Domain: ${OTHER}`).waitFor()
  await page.getByRole('heading', { name: 'Curl', level: 2 }).waitFor()
  await panel.waitFor({ state: 'detached' })
  await graph(page).settle()
  await s.capture('shown-in-graph')
  await button(both).click()
  await h.concept('Curl').click()
  await panel.getByRole('button', { name: 'Show in graph: Curl' }).waitFor({ state: 'detached' })
  await page.keyboard.press('Escape')
  await button(`Saved to Vector field (${OTHER})`).waitFor()
  await h.expectStored('Vector field', [domainOnly('Vector field', OTHER)])

  step('8. Menu, then Practice from the Menu: it stays open, survives a reload, and gives focus back')
  await button('Menu').click()
  await page.getByRole('menuitem', { name: 'Tutor' }).waitFor()
  await s.capture('menu')
  await page.keyboard.press('Escape')
  await openMenuItem(page, 'Practice')
  const practice = page.getByRole('dialog', { name: 'Practice' })
  await practice.waitFor()
  await page.waitForTimeout(600)
  expect(await practice.isVisible(), 'Practice is still open after the menu has closed')
  await s.capture('practice-from-menu')
  await page.reload()
  await practice.waitFor()
  await page.keyboard.press('Escape')
  await practice.waitFor({ state: 'detached' })
  await h.focused('Menu')
  for (const key of ['Enter', 'End', 'Enter']) {
    await page.keyboard.press(key)
    await page.waitForTimeout(150)
  }
  await page.waitForTimeout(500)
  expect(await practice.isVisible(), 'Practice opens from the keyboard too')
  await page.keyboard.press('Escape')

  step('9. an article with a concept of its name saves to that concept in one click')
  await h.openArticle('Magnetic flux')
  await button('Save to Magnetic flux').waitFor()
  await s.capture('unsaved-with-concept')
  await button('Save to Magnetic flux').click()
  await h.focused(`Saved to Magnetic flux (${ACTIVE})`)
  await h.expectStored('Magnetic flux', [domainOnly('Magnetic flux', ACTIVE)])

  step('10. save and start a concept in no domain, in one step')
  await h.openArticle('Gradient')
  await button('Choose where to save').click()
  await domainSelect.selectOption({ label: 'No domain' })
  await panel.getByRole('button', { name: 'New concept “Gradient”' }).click()
  await panel.waitFor({ state: 'detached' })
  await button('Saved to Gradient').waitFor()
  await h.expectStored('Gradient', [domainOnly('Gradient')])

  step('11. a 480px bar: every control fits and the title field keeps room')
  const bar = page.getByRole('combobox', { name: 'Search Wikipedia' }).locator('xpath=ancestor::*[contains(@class,"@container")][1]')
  const barWidth = async () => (await bar.boundingBox()).width
  await page.setViewportSize({ width: Math.round(1512 * (480 / (await barWidth()))), height: 900 })
  await page.waitForTimeout(300)
  step(`bar ${Math.round(await barWidth())}px, title field ${await field()}px, saved`)
  expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth), 'the narrow bar does not overflow')
  await s.capture('narrow-saved')
  await h.openArticle('Divergence theorem')
  await button('Save to Sources').waitFor()
  step(`bar ${Math.round(await barWidth())}px, title field ${await field()}px, not saved`)
  expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth), 'the narrow bar does not overflow')
  await s.capture('narrow-unsaved')
})

await journey('save-destination-phone', PHONE, async (s, h) => {
  const { page, step } = s
  const { button, panel } = h
  const TITLE = 'Laplace operator'

  step('1. the line under the title names the place, and its button opens the panel')
  await h.openArticle(TITLE)
  const line = button('Saves to Sources. Choose where to save')
  await line.waitFor()
  await s.capture('line-unsaved')
  await line.tap()
  await panel.waitFor()
  await page.waitForTimeout(300)
  const box = await panel.boundingBox()
  step(`panel x ${box.x} to ${box.x + box.width} of 390`)
  expect(box.x >= 16 && box.x + box.width <= 374, 'the panel keeps 16px margins')
  const small = await panel.locator('button, select, input').evaluateAll((els) =>
    els.flatMap((el) => (el.getBoundingClientRect().height < 44 ? [`${el.textContent || el.ariaLabel} ${el.getBoundingClientRect().height}`] : [])))
  expect(small.length === 0, `every row is 44px tall (${small})`)
  const fonts = await panel.locator('select, input').evaluateAll((els) => els.map((el) => getComputedStyle(el).fontSize))
  expect(fonts.length === 2 && fonts.every((f) => f === '16px'), `inputs are 16px (${fonts})`)
  await s.capture('panel-unsaved')
  await page.keyboard.press('Escape')
  await h.focused('Saves to Sources. Choose where to save')

  step('2. the pill saves to the same place, and the toast names it')
  await button('Save source').tap()
  await page.getByRole('status').filter({ hasText: 'Saved to Sources' }).waitFor()
  await button('Add note').waitFor()
  await button('Saved to Sources').waitFor()
  await s.capture('saved-to-sources')
  await h.expectStored(TITLE, [])

  step(`3. a new concept in "${OTHER}" from the panel`)
  await button('Saved to Sources').tap()
  await panel.getByRole('combobox', { name: 'Domain for the new concept' }).selectOption({ label: OTHER })
  await s.capture('panel-saved')
  await panel.getByRole('button', { name: `New concept “${TITLE}”` }).tap()
  await button(`Saved to ${TITLE} (${OTHER})`).waitFor()
  await page.getByRole('status').filter({ hasText: 'Added to' }).waitFor()
  await page.getByText(`in ${OTHER}`, { exact: true }).waitFor()
  await s.capture('saved-to-concept')
  await h.expectStored(TITLE, [domainOnly(TITLE, OTHER)])

  step('4. bind a second concept, then Show in graph opens it on the Graph screen')
  await button(`Saved to ${TITLE} (${OTHER})`).tap()
  await h.concept('Curl').tap()
  await panel.getByRole('button', { name: 'Show in graph: Curl' }).waitFor()
  await s.capture('panel-two-concepts')
  await h.expectStored(TITLE, [domainOnly(TITLE, OTHER), domainOnly('Curl', OTHER)])
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'no horizontal overflow')
  await panel.getByRole('button', { name: `Show in graph: ${TITLE}` }).tap()
  await page.waitForFunction(() => location.hash === '#graph')
  await page.getByRole('heading', { name: TITLE }).filter({ visible: true }).first().waitFor()
  await graph(page).settle()
  await s.capture('shown-in-graph')
})

await journey('save-destination-many', { viewport: { width: 1512, height: 900 } }, async (s, h) => {
  const { page, step } = s
  const { button, panel } = h
  step('arrange 400 concepts through the API')
  for (let i = 0; i < 400; i++) {
    await s.arrange('POST', '/nodes', { term: `Qzxv filler ${i}`, x: 5000 + (i % 20) * 200, y: Math.floor(i / 20) * 200, autoResolveWikipedia: false })
  }
  await h.openArticle('Divergence theorem')
  await button('Choose where to save').click()
  await panel.waitFor()
  const list = panel.getByRole('list', { name: 'Concepts' })
  step(`${await list.getByRole('listitem').count()} rows`)
  const scroll = await list.evaluate((el) => {
    el.scrollTop = 1e6
    return { top: el.scrollTop, bottom: el.getBoundingClientRect().bottom, height: innerHeight }
  })
  expect(scroll.top > 0 && scroll.bottom <= scroll.height, `the list scrolls inside the window (${JSON.stringify(scroll)})`)
  // Wall time from the key press to the next painted frame.
  const typed = await panel.getByRole('textbox', { name: 'Find a concept' }).evaluate(async (input) => {
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set
    const times = []
    for (const text of ['f', 'fi', 'filler 39', '']) {
      const start = performance.now()
      set.call(input, text)
      input.dispatchEvent(new Event('input', { bubbles: true }))
      await new Promise((done) => { requestAnimationFrame(() => setTimeout(done)) })
      times.push(Math.round(performance.now() - start))
    }
    return times
  })
  step(`filter to next frame, ms: ${typed.join(', ')}`)
  expect(Math.max(...typed) < 250, `the filter answers within 250 ms (${typed})`)
  await panel.getByRole('textbox', { name: 'Find a concept' }).fill('filler 39')
  await s.capture('filtered')
  await h.concept('Qzxv filler 399').click()
  await button('Saved to Qzxv filler 399').waitFor()
  await h.expectStored('Divergence theorem', [domainOnly('Qzxv filler 399')])
})
