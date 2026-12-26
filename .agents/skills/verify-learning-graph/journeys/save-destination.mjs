// The reader names where an article is saved: before the save, after it, and in the control that changes it.
// Desktop's panel first, then the phone's concept field, also over a keyboard, then a graph or a Sources list that is
// slow or fails, then the panel with 400 concepts.
// Launch with ANTHROPIC_BASE_URL=http://127.0.0.1:9 so the Source Claim prefetches reach no model.
import { articleOption, expect, loadRun, openMenuItem, session } from '../scripts/lib.mjs'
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
    field: page.getByRole('textbox', { name: 'Type a concept' }),
    fieldList: page.getByRole('list', { name: 'Concepts' }),
    domainBar: page.getByRole('button', { name: /^New concepts go in/ }),
    domainList: page.getByRole('list', { name: 'New concepts go in' }),
    drawer: page.getByRole('region', { name: 'Domain', exact: true }),
    // The first button of a row. The field ignores a second pick within 350 ms.
    async pick(text) {
      await h.fieldList.getByRole('listitem').filter({ hasText: text }).getByRole('button').first().tap()
      await page.waitForTimeout(400)
    },
    inputFocused: () => h.field.evaluate((el) => el === document.activeElement),
    async expectNoSave() {
      const offers = await page.getByRole('button', { name: /^(Saves? to|Saved|Choose where to save|Add to a concept|New (concept|“))/ }).count()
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
  await articleOption(page, 'Open on Wikipedia')
  await s.capture('article-menu')
  await page.keyboard.press('Escape')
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
  const { button, bookmark, line, field, fieldList, domainBar, domainList, drawer, pick } = h
  const TITLE = 'Laplace operator'
  const status = page.getByRole('status')
  const nav = page.getByRole('navigation', { name: 'Screens' })
  const scrollTop = () => page.locator('article').evaluate((el) => el.parentElement.scrollTop)

  step('1. the line under the title is a 44px row, and a tap turns it into a focused field with the list')
  await h.openArticle(TITLE)
  const unsaved = line('Add to a concept…')
  await unsaved.waitFor()
  const gap = await page.locator('article').evaluate((el) => el.lastElementChild.getBoundingClientRect().top - el.querySelector('h1').getBoundingClientRect().bottom)
  step(`title to text: ${Math.round(gap)}px`)
  expect(gap <= 70, `the article text starts at most 70px under the title (${gap})`)
  for (const target of [unsaved, bookmark('Save to Sources'), button('Article options')]) {
    const { height } = await target.boundingBox()
    expect(height >= 44, `a tap target is 44px tall (${height})`)
  }
  await s.capture('phone-unsaved')
  await unsaved.tap()
  expect(await h.inputFocused(), 'the tap itself focuses the field')
  expect((await field.evaluate((el) => getComputedStyle(el).fontSize)) === '16px', 'the field is 16px, so iOS does not zoom')
  expect((await fieldList.getByRole('listitem').first().innerText()) === `New “${TITLE}”`, 'New is first while nothing is typed')
  const small = await page.locator('[aria-label="Concepts"] button').evaluateAll((els) => els.filter((el) => el.getBoundingClientRect().height < 44).length)
  expect(small === 0, 'every row is 44px tall')
  await domainBar.filter({ hasText: ACTIVE }).waitFor()
  expect((await nav.count()) === 0 && (await drawer.count()) === 0, 'the nav and the Domain drawer make room')
  await s.capture('field-open')
  await page.keyboard.press('Escape')
  await field.waitFor({ state: 'detached' })
  expect(await unsaved.evaluate((el) => el === document.activeElement), 'Escape gives the focus back to the line')
  await nav.waitFor()

  step('2. the bookmark saves in one tap; the line shows it, and no message does')
  await bookmark('Save to Sources').tap()
  await bookmark('Saved to Sources').waitFor()
  await line('Saved. Add a concept').waitFor()
  expect((await field.count()) === 0 && (await status.count()) === 0, 'the save opens nothing and shows no message')
  await s.capture('phone-saved')
  await h.expectStored(TITLE, [])

  step('3. on a saved article the bookmark opens the field, also from further down, and Done returns to the place')
  await page.locator('article').evaluate((el) => { el.parentElement.scrollTop = 900 })
  await bookmark('Saved to Sources').tap()
  expect(await h.inputFocused(), 'the bookmark focuses the field')
  const inView = await field.boundingBox()
  expect(inView.y >= 47 && inView.y < 300, `the field is in view (y ${inView.y})`)
  await s.capture('field-from-bookmark')
  await button('Done').tap()
  expect(Math.abs((await scrollTop()) - 900) <= 1, `the reading position is back (${await scrollTop()})`)

  step(`4. a new concept goes to "${OTHER}", and the reader stays in "${ACTIVE}"`)
  await bookmark('Saved to Sources').tap()
  await domainBar.tap()
  await domainList.waitFor()
  expect(!(await h.inputFocused()), 'choosing a Domain takes the focus from the field, so the keyboard hides')
  expect((await nav.count()) === 0 && (await drawer.count()) === 0, 'still no nav and no second Domain bar')
  await domainList.getByRole('button', { name: ACTIVE, exact: true, pressed: true }).waitFor()
  await domainList.getByRole('button', { name: 'No domain', exact: true }).waitFor()
  await s.capture('domain-list')
  await domainList.getByRole('button', { name: OTHER, exact: true }).tap()
  expect(await h.inputFocused(), 'the choice returns to the field')
  await pick(`New “${TITLE}”`)
  await button(`Show in graph: ${TITLE}`).waitFor()
  expect(await domainBar.isVisible(), 'the Domain bar stays when there is nothing new to add')
  await field.fill('Qzxv mistake')
  await pick('New “Qzxv mistake”')
  await button('Show in graph: Qzxv mistake').waitFor()
  await pick('Qzxv mistake')
  await fieldList.getByRole('button', { name: /^Qzxv mistake/ }).waitFor({ state: 'detached' })
  expect(!(await s.api('/graph')).nodes.some((n) => n.term === 'Qzxv mistake'), 'a concept made and taken off in the open field is deleted')
  await h.expectStored(TITLE, [domainOnly(TITLE, OTHER)])

  step('5. type to find a second concept; the field empties and keeps the focus')
  await field.fill('cur')
  await fieldList.getByRole('button', { name: 'New “cur”' }).waitFor()
  expect((await fieldList.getByRole('listitem').last().innerText()) === 'New “cur”', 'New is last while text is typed')
  await s.capture('typing')
  await field.fill(' cURL ')
  expect((await fieldList.getByRole('button', { name: /^New/ }).count()) === 0, 'a name that exists in another case offers no new concept')
  await pick('Curl')
  await button('Show in graph: Curl').waitFor()
  expect((await field.inputValue()) === '' && (await h.inputFocused()), 'the field is empty and focused')
  await s.capture('two-concepts')
  await button('Done').tap()
  const both = `Saved to ${TITLE} (${OTHER}), Curl (${OTHER})`
  await line(both).waitFor()
  expect((await line(both).innerText()) === `${TITLE}, Curl`, 'the line shows the names')
  await drawer.getByRole('button', { name: `Domain: ${ACTIVE}. Show domains` }).waitFor()
  expect((await status.count()) === 0, 'no message')
  await page.locator('article').evaluate((el) => { el.parentElement.scrollTop = 0 })
  await s.capture('saved-to-two')
  await h.expectStored(TITLE, [domainOnly(TITLE, OTHER), domainOnly('Curl', OTHER)])

  step(`6. Enter makes a typed concept in "${ACTIVE}": the Domain choice ended with the field. It is not the article's namesake`)
  await line(both).tap()
  await field.fill('Qzxv diffusion')
  await domainBar.filter({ hasText: ACTIVE }).waitFor()
  await page.keyboard.press('Enter')
  await button('Show in graph: Qzxv diffusion').waitFor()
  await h.expectStored(TITLE, [domainOnly(TITLE, OTHER), domainOnly('Curl', OTHER), domainOnly('Qzxv diffusion', ACTIVE)])

  step('7. a tap on a bound row unbinds it; a tap outside only closes the field')
  await page.waitForTimeout(400)
  await pick('Qzxv diffusion')
  await button('Show in graph: Qzxv diffusion').waitFor({ state: 'detached' })
  await h.expectStored(TITLE, [domainOnly(TITLE, OTHER), domainOnly('Curl', OTHER)])
  const sources = await button('Sources').boundingBox()
  await page.touchscreen.tap(sources.x + sources.width / 2, sources.y + sources.height / 2)
  await field.waitFor({ state: 'detached' })
  expect((await page.getByRole('heading', { name: 'Sources', exact: true }).count()) === 0, 'the tap outside does not reach the button under it')

  step('8. Show in graph closes the field and opens the concept; the field stays closed on the way back')
  await line(both).tap()
  await button(`Show in graph: ${TITLE}`).tap()
  await page.waitForFunction(() => location.hash === '#graph')
  await page.getByRole('heading', { name: TITLE }).filter({ visible: true }).first().waitFor()
  await graph(page).settle()
  await s.capture('shown-in-graph')
  await nav.getByRole('button', { name: 'Read' }).tap()
  await line(both).waitFor()

  step('9. a concept that cannot be made: the error shows, the text stays, and nothing is bound')
  await h.openArticle('Curl (mathematics)')
  await line('Add to a concept…').tap()
  await page.route('**/api/nodes', (route) => (route.request().method() === 'POST' ? route.fulfill({ status: 500, json: { error: 'Qzxv create failed' } }) : route.continue()))
  await field.fill('Qzxv rotation')
  await pick('New “Qzxv rotation”')
  await page.getByText('Qzxv create failed').filter({ visible: true }).first().waitFor()
  expect((await field.inputValue()) === 'Qzxv rotation', 'the typed name stays')
  await s.capture('create-failed')
  await page.unroute('**/api/nodes')
  await h.expectStored('Curl (mathematics)', [])

  step('10. another article closes the field')
  await page.evaluate(() => { history.pushState(null, '', '/?article=Potential%20energy#read'); dispatchEvent(new PopStateEvent('popstate')) })
  await page.locator('article h1', { hasText: 'Potential energy' }).waitFor({ timeout: 20000 })
  await line('Add to a concept…').waitFor()
  expect((await field.count()) === 0, 'the field is closed')

  step('11. a note on an article that is not saved makes its concept and saves the article to it')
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

  step('12. the ⋯ menu at the end of the line')
  await articleOption(page, 'Refresh')
  const items = await page.getByRole('menuitem').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height))
  expect(items.length === 2 && items.every((height) => height >= 44), `two rows of 44px (${items})`)
  await s.capture('article-menu')
})

const LONG_DOMAIN = 'Partial differential equation and mathematical physics'
const KEYBOARD = 336

// Headless Chrome has no keyboard. Android Chrome makes the window shorter, which setViewportSize does. iOS Safari keeps
// the window and makes only the visual viewport shorter, which this stands in for.
function stubVisualViewport() {
  const stub = Object.assign(new EventTarget(), { height: innerHeight, width: innerWidth, offsetTop: 0, offsetLeft: 0, scale: 1 })
  Object.defineProperty(window, 'visualViewport', { value: stub })
  window.showKeyboard = (height) => {
    stub.height = innerHeight - height
    stub.dispatchEvent(new Event('resize'))
  }
}

for (const keyboard of ['shorter window', 'shorter visual viewport']) {
  await journey(`save-destination-keyboard-${keyboard.replaceAll(' ', '-')}`, { ...PHONE, viewport: { width: 360, height: 740 } }, async (s, h) => {
    const { page, step } = s
    const { button, line, field, fieldList, domainBar, domainList, drawer } = h
    const nav = page.getByRole('navigation', { name: 'Screens' })
    if (keyboard === 'shorter visual viewport') { await page.addInitScript(stubVisualViewport) }
    const setKeyboard = async (height) => {
      if (keyboard === 'shorter window') { await page.setViewportSize({ width: 360, height: 740 - height }) }
      else { await page.evaluate((px) => window.showKeyboard(px), height) }
      await page.waitForTimeout(300)
    }
    // Nothing is cut off, nothing is wider than the page, and the list ends above the bar, which ends at `visible`.
    const checkLayout = async (name, list, visible) => {
      const cut = await page.evaluate(() => [...document.querySelectorAll('[aria-label="Concepts"] *, [aria-label="New concepts go in"] *, button')]
        .filter((el) => el.closest('[inert]') === null && /New concepts go in|Concepts/.test(`${el.closest('ul')?.ariaLabel}${el.closest('button')?.textContent}`))
        .filter((el) => el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).display !== 'inline')
        .map((el) => el.textContent))
      expect(cut.length === 0, `${name}: no name is cut off (${JSON.stringify(cut)})`)
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${name}: no horizontal overflow`)
      const bar = await domainBar.boundingBox()
      const card = await list.locator('..').boundingBox()
      const box = { listTop: card.y, listBottom: card.y + card.height, barTop: bar.y, barBottom: bar.y + bar.height, visible }
      step(`${name}: ${JSON.stringify(box)}`)
      expect(Math.abs(box.barBottom - visible) <= 1, `${name}: the Domain bar sits at the bottom of the visible area`)
      expect(box.listBottom <= box.barTop, `${name}: the list ends above the Domain bar`)
      expect(card.x >= 0 && card.x + card.width <= 360, `${name}: the list is inside the page`)
      expect((await nav.count()) === 0 && (await drawer.count()) === 0, `${name}: one Domain bar and no nav`)
    }

    expect(LONG_DOMAIN.length === 54, 'the Domain name has 54 characters')
    const { domains } = await s.api('/graph')
    if (!domains.some((d) => d.name === LONG_DOMAIN)) {
      const center = await s.arrange('POST', '/nodes', { term: LONG_DOMAIN, x: 2000, y: 0, autoResolveWikipedia: false })
      const domain = await s.arrange('POST', '/domains', { centerId: center.id })
      const heat = await s.arrange('POST', '/nodes', { term: 'Qzxv heat equation with a long name of its own', x: 2200, y: 120, autoResolveWikipedia: false })
      await s.arrange('PUT', `/domains/${domain.id}/members/${heat.id}`, {})
    }

    step(`1. ${keyboard}: the Domain "${LONG_DOMAIN}" wraps in the bar, and the list scrolls above it`)
    await h.openArticle('Heat equation')
    await line('Add to a concept…').tap()
    await domainBar.tap()
    await setKeyboard(0)
    await checkLayout('Domain list, no keyboard', domainList, 740)
    await s.capture('domains')
    await domainList.getByRole('button', { name: LONG_DOMAIN, exact: true }).tap()
    await setKeyboard(KEYBOARD)
    await domainBar.filter({ hasText: LONG_DOMAIN }).waitFor()
    await checkLayout('all concepts, keyboard open', fieldList, 740 - KEYBOARD)
    const scrolls = await fieldList.locator('..').evaluate((el) => {
      el.scrollTop = 1e6
      return { top: el.scrollTop, room: el.clientHeight }
    })
    expect(scrolls.top > 0 && scrolls.room >= 120, `the list scrolls inside its box (${JSON.stringify(scrolls)})`)
    await s.capture('all-concepts')
    await domainBar.tap()
    expect((await domainList.locator('..').evaluate((el) => el.scrollTop)) === 0, 'the Domain list starts at its top')
    await domainBar.tap()

    step('2. typing')
    await field.fill('qzxv heat')
    await page.waitForTimeout(200)
    await checkLayout('typing, keyboard open', fieldList, 740 - KEYBOARD)
    await s.capture('typing')

    step('3. the Domain bar hides the keyboard, and the nav stays away')
    await domainBar.tap()
    await setKeyboard(0)
    await checkLayout('Domain list again', domainList, 740)
    await domainBar.tap()
    await setKeyboard(KEYBOARD)
    expect(await h.inputFocused(), 'Close returns to the field')
    expect((await field.inputValue()) === 'qzxv heat', 'the typed text is still there')
    await button('Done').tap()
    await setKeyboard(0)
    await nav.waitFor()
    await drawer.waitFor()
  })
}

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
  const { bookmark, line } = h

  step('1. a slow Sources list: the bookmark is a disabled spinner, then saves')
  const releaseList = await h.holdGet('sources')
  await h.openArticle('Work (physics)')
  await bookmark(LOADING).waitFor()
  expect((await bookmark(LOADING).isDisabled()) && (await line(LOADING).isDisabled()), 'the bookmark and the line are disabled')
  await h.expectNoSave()
  await s.capture('phone-loading')
  releaseList()
  await bookmark('Save to Sources').waitFor()

  step('2. a Sources list that fails: the line and the bookmark offer only Retry')
  const healList = await h.failGet('sources')
  await page.reload()
  // Once the graph has loaded, the app asks for the list a second time.
  await page.waitForLoadState('networkidle')
  await bookmark(`${FAILED}. Retry`).waitFor()
  await page.locator('article').getByText(FAILED).waitFor()
  await h.expectNoSave()
  await s.capture('phone-failed')
  await bookmark(`${FAILED}. Retry`).tap()
  await page.waitForTimeout(300)
  await h.expectStored('Work (physics)', null)
  await healList()
  await line('Retry').tap()
  await bookmark('Save to Sources').waitFor()

  step('3. the list fails while the field is open: no concept, no Domain bar, and Retry brings them back')
  await line('Add to a concept…').tap()
  const healAgain = await h.failGet('sources')
  await h.pick('Curl')
  await line('Retry').waitFor()
  await h.expectNoSave()
  expect((await h.fieldList.count()) === 0 && (await h.domainBar.count()) === 0, 'nothing to pick')
  await s.capture('field-failed')
  await healAgain()
  await line('Retry').tap()
  await page.getByRole('button', { name: 'Show in graph: Curl' }).waitFor()
  await h.expectStored('Work (physics)', [domainOnly('Curl', OTHER)])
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
