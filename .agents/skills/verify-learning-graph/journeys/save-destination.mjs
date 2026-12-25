// The reader names where an article is saved: before the save, after it, and in the panel that changes it.
// Desktop first, then phone, then a graph or a Sources list that is slow or fails, then the panel with 400 concepts.
// Launch with ANTHROPIC_BASE_URL=http://127.0.0.1:9 so the Source Claim prefetches reach no model.
import { expect, loadRun, openMenuItem, session } from '../scripts/lib.mjs'
import { graph } from '../scripts/graph.mjs'

const run = loadRun(process.argv[2])
const ACTIVE = 'Electromagnetism'
const OTHER = 'Vector calculus'
const LOADING = 'Loading where this article is saved'
const FAILED = 'Could not load where this article is saved'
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
    // On a phone the bookmark in the top bar and the line under the title can have the same name.
    bookmark: (name) => page.locator('button:not(article button)').and(button(name)),
    line: (name) => page.locator('article').getByRole('button', { name, exact: true }),
    async expectNoSave() {
      const offers = await page.getByRole('button', { name: /^(Saves? to|Saved to|Choose where to save|New concept)/ }).count()
      expect(offers === 0, 'no control names a place or offers a save')
    },
    // Answers GET requests to an API path with a 500 until the returned function runs.
    async failGet(path) {
      const url = `**/api/${path}`
      const handler = (route) => (route.request().method() === 'GET' ? route.fulfill({ status: 500, json: { error: `Qzxv ${path} failed` } }) : route.continue())
      await page.route(url, handler)
      return () => page.unroute(url, handler)
    },
    // Holds GET requests to an API path until the returned function runs.
    async holdGet(path) {
      const url = `**/api/${path}`
      let release
      const released = new Promise((done) => { release = done })
      const handler = async (route) => {
        if (route.request().method() === 'GET') { await released }
        await route.continue()
      }
      await page.route(url, handler)
      return release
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
  const { button, panel, bookmark, line } = h
  const TITLE = 'Laplace operator'
  const toast = page.getByRole('status').filter({ hasText: 'Saved to' })

  step('1. the line under the title names the place, and its button opens the panel')
  await h.openArticle(TITLE)
  const unsavedLine = line('Saves to Sources. Choose where to save')
  await unsavedLine.waitFor()
  const target = await bookmark('Save to Sources').boundingBox()
  expect(target.height >= 44, `the bookmark is 44px tall (${target.height})`)
  const search = await page.getByRole('combobox', { name: 'Search Wikipedia' }).boundingBox()
  step(`search field ${Math.round(search.width)}px, bookmark ${target.width}px`)
  await s.capture('phone-unsaved')
  await unsavedLine.tap()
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

  step('2. the bookmark saves to the same place in one tap, and the toast names it')
  await bookmark('Save to Sources').tap()
  await toast.filter({ hasText: 'Saved to Sources' }).waitFor()
  await bookmark('Saved to Sources').waitFor()
  await line('Saved to Sources').waitFor()
  expect((await panel.count()) === 0, 'the save opens no panel')
  await s.capture('phone-saved')
  await h.expectStored(TITLE, [])

  step('3. the note composer ends the toast: it does not come back')
  await button('Add note').tap()
  await toast.waitFor({ state: 'detached' })
  await button('Hide note composer').tap()
  await button('Add note').waitFor()
  await page.waitForTimeout(500)
  expect((await toast.count()) === 0, 'the toast stays away after the composer closes')

  step(`4. on a saved article the bookmark opens the panel: a new concept in "${OTHER}"`)
  await bookmark('Saved to Sources').tap()
  await panel.getByRole('combobox', { name: 'Domain for the new concept' }).selectOption({ label: OTHER })
  await page.waitForTimeout(300)
  await s.capture('phone-panel-from-bookmark')
  await panel.getByRole('button', { name: `New concept “${TITLE}”` }).tap()
  await bookmark(`Saved to ${TITLE} (${OTHER})`).waitFor()
  await page.getByRole('status').filter({ hasText: 'Added to' }).waitFor()
  await page.getByText(`in ${OTHER}`, { exact: true }).waitFor()
  await s.capture('saved-to-concept')
  await h.expectStored(TITLE, [domainOnly(TITLE, OTHER)])

  step('5. bind a second concept, then Show in graph opens it on the Graph screen')
  await line(`Saved to ${TITLE} (${OTHER})`).tap()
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

  step('6. another article and another screen end the toast too')
  await h.openArticle('Curl (mathematics)')
  await bookmark('Save to Sources').tap()
  await toast.waitFor()
  await page.locator('article a[href^="./"]').first().tap()
  await page.locator('article h1', { hasNotText: 'Curl (mathematics)' }).waitFor({ timeout: 20000 })
  await page.goBack()
  await page.locator('article h1', { hasText: 'Curl (mathematics)' }).waitFor({ timeout: 20000 })
  await bookmark('Saved to Sources').waitFor()
  await page.waitForTimeout(500)
  expect((await toast.count()) === 0, 'the toast stays away after Back to its article')
  await h.openArticle('Potential energy')
  await bookmark('Save to Sources').tap()
  await toast.waitFor()
  const screens = page.getByRole('navigation', { name: 'Screens' })
  await screens.getByRole('button', { name: 'Graph' }).tap()
  await page.waitForFunction(() => location.hash === '#graph')
  await screens.getByRole('button', { name: 'Read' }).tap()
  await page.waitForFunction(() => location.hash === '#read')
  await page.waitForTimeout(500)
  expect((await toast.count()) === 0, 'the toast stays away after Graph and back')

  step('7. a note on an article that is not saved makes its concept and saves the article to it')
  await h.openArticle('Kinetic energy')
  await bookmark('Save to Sources').waitFor()
  await button('Add note').tap()
  await page.getByPlaceholder('Write what you understand about Kinetic energy').fill('Qzxv note on an unsaved article')
  await s.capture('note-on-unsaved')
  await button('Create node and save note').tap()
  await page.waitForFunction(() => !document.querySelector('textarea'))
  await page.waitForTimeout(500)
  const [bound] = await h.stored('Kinetic energy')
  expect(bound?.term === 'Kinetic energy', 'the article is bound to its new concept')
  const place = `Saved to ${bound.term} (${bound.domains.join(', ')})`
  await bookmark(place).waitFor()
  await line(place).waitFor()
})

await journey('save-destination-not-loaded-desktop', { viewport: { width: 1512, height: 900 } }, async (s, h) => {
  const { page, step } = s
  const { button, panel } = h
  const retry = page.locator('[role="alert"]').getByRole('button', { name: 'Retry' })

  step('1. a slow graph: the control is disabled and names no place, then names the concept')
  const releaseGraph = await h.holdGet('graph')
  await h.openArticle('Magnetic flux')
  await button(LOADING).waitFor()
  expect(await button(LOADING).isDisabled(), 'the control is disabled')
  await h.expectNoSave()
  await s.capture('desktop-loading')
  releaseGraph()
  await button(`Saved to Magnetic flux (${ACTIVE})`).waitFor()

  step('2. a graph that fails: no save, and Retry loads it')
  const healGraph = await h.failGet('graph')
  await page.reload()
  await page.getByText(FAILED).waitFor()
  await h.expectNoSave()
  await healGraph()
  await retry.click()
  await button(`Saved to Magnetic flux (${ACTIVE})`).waitFor()

  step('3. the save is stored and the list then fails: no place, and Retry shows the save')
  await h.openArticle('Stokes\' theorem')
  await button('Save to Sources').waitFor()
  const healList = await h.failGet('sources')
  await button('Save to Sources').click()
  await page.getByText(FAILED).waitFor()
  await h.expectNoSave()
  await h.expectStored('Stokes\' theorem', [])
  await s.capture('desktop-failed')
  const bar = page.getByRole('combobox', { name: 'Search Wikipedia' }).locator('xpath=ancestor::*[contains(@class,"@container")][1]')
  await page.setViewportSize({ width: Math.round(1512 * (480 / (await bar.boundingBox()).width)), height: 900 })
  await page.waitForTimeout(300)
  const width = async (el) => Math.round((await el.boundingBox()).width)
  step(`bar ${await width(bar)}px, title field ${await width(page.getByRole('combobox', { name: 'Search Wikipedia' }))}px, failed`)
  expect(await bar.evaluate((el) => el.scrollWidth <= el.clientWidth), 'the narrow bar does not overflow')
  await s.capture('narrow-failed')
  await page.setViewportSize({ width: 1512, height: 900 })
  await healList()
  await retry.click()
  await button('Saved to Sources').waitFor()

  step('4. the list fails after a bind: the open panel shows no binding, and its Retry shows the new one')
  await button('Saved to Sources').click()
  const failAgain = await h.failGet('sources')
  await h.concept('Curl').click()
  await panel.getByText(FAILED).waitFor()
  await h.expectNoSave()
  expect((await panel.getByRole('listitem').count()) === 0, 'the panel lists no concept')
  await s.capture('desktop-panel-failed')
  await failAgain()
  await panel.getByRole('button', { name: 'Retry' }).click()
  await panel.getByRole('button', { name: 'Show in graph: Curl' }).waitFor()
  await h.expectStored('Stokes\' theorem', [domainOnly('Curl', OTHER)])
})

await journey('save-destination-not-loaded-phone', PHONE, async (s, h) => {
  const { page, step } = s
  const { panel, bookmark, line } = h

  step('1. a slow Sources list: the bookmark is a disabled spinner, then saves')
  const releaseList = await h.holdGet('sources')
  await h.openArticle('Work (physics)')
  await bookmark(LOADING).waitFor()
  expect((await bookmark(LOADING).isDisabled()) && (await line(LOADING).isDisabled()), 'the bookmark and the line are disabled')
  await h.expectNoSave()
  await s.capture('phone-loading')
  releaseList()
  await bookmark('Save to Sources').waitFor()

  step('2. a Sources list that fails: the bookmark saves nothing and opens Retry')
  const healList = await h.failGet('sources')
  await page.reload()
  // Once the graph has loaded, the app asks for the list a second time.
  await page.waitForLoadState('networkidle')
  await bookmark(FAILED).waitFor()
  await h.expectNoSave()
  await s.capture('phone-failed')
  await bookmark(FAILED).tap()
  await panel.getByText(FAILED).waitFor()
  await page.waitForTimeout(300)
  await s.capture('phone-failed-panel')
  await h.expectStored('Work (physics)', null)
  await healList()
  await panel.getByRole('button', { name: 'Retry' }).tap()
  await bookmark('Save to Sources').waitFor()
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
