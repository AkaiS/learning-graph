// Journey: verifies URL article state, layout-aware Back/Forward routing (desktop = article-only,
// mobile = views + articles), and resilience to soft refresh (page.reload) across both desktop
// and phone viewports (scroll position, selection, tabs, quick-note draft, node draft).
// Usage: node .agents/skills/verify-learning-graph/journeys/reload-routing.mjs RUN_DIR
import { expect, loadRun, session } from '../scripts/lib.mjs'
import { graph } from '../scripts/graph.mjs'

const ARTICLE = "Ohm's law"
const NODE_A = 'Qzxv reload alpha'
const NODE_B = 'Qzxv reload beta'
const QUICK_DRAFT = 'Half-typed mobile quick note before screen off.'
const QUESTION_DRAFT = 'Half-typed question before mobile refresh.'
const DESKTOP_DRAFT = 'Half-typed desktop note before reload.'

const run = loadRun(process.argv[2])

{
  const s = await session(run, 'reload-routing-desktop')
  const { page, step } = s
  const g = graph(page)
  let ok = false
  try {
    step('desktop: arrange two Qzxv nodes via API')
    const nodeA = await s.arrange('POST', '/nodes', { term: NODE_A, x: 0, y: 0 })
    await s.arrange('POST', '/nodes', { term: NODE_B, x: 260, y: 0 })

    await page.goto(run.WEB_URL)
    await g.waitNode(nodeA.id)

    step(`desktop: search and open "${ARTICLE}"`)
    const combo = page.getByRole('combobox', { name: 'Search Wikipedia' })
    await combo.fill(ARTICLE)
    await page.getByRole('option', { name: /Ohm's law/i }).first().click()
    const h1 = page.locator('article h1')
    await h1.filter({ hasText: ARTICLE }).waitFor({ timeout: 15000 })

    const url1 = new URL(page.url())
    expect(url1.searchParams.get('article') === ARTICLE, `desktop URL has article param (got ${page.url()})`)
    expect(url1.hash === '', `desktop URL omits screen hash (got ${url1.hash})`)

    step('desktop: scroll article 1 down and verify scroll persistence before navigating')
    await page.evaluate(() => {
      const scroller = document.querySelector('article')?.closest('.overflow-y-auto')
      if (scroller) { scroller.scrollTop = 450 }
    })
    await page.waitForTimeout(250)

    step('desktop: click a visible internal link without scrolling back to top')
    await page.evaluate(() => {
      const scroller = document.querySelector('article')?.closest('.overflow-y-auto')
      const box = scroller.getBoundingClientRect()
      const links = [...document.querySelectorAll('article a[href^="./"]')]
      const visible = links.find((a) => {
        const r = a.getBoundingClientRect()
        return r.height > 0 && r.top >= box.top + 20 && r.bottom <= box.bottom - 20
      })
      if (!visible) { throw new Error('No visible internal link found at scrolled position') }
      visible.click()
    })
    await page.waitForFunction(
      (first) => {
        const el = document.querySelector('article h1')
        return el && el.textContent && el.textContent.trim() !== first
      },
      ARTICLE,
      { timeout: 15000 },
    )
    const secondTitle = (await h1.textContent()).trim()
    expect(
      new URL(page.url()).searchParams.get('article') === secondTitle,
      `URL updated to second article "${secondTitle}" (got ${page.url()})`,
    )

    step('desktop: select a node, type a draft, and switch bottom tab to To do (should replaceState, not push)')
    await g.node({ term: NODE_A }).click()
    const noteBox = page.getByPlaceholder(`Write what you understand about ${NODE_A} in your own words…`)
    await noteBox.waitFor()
    await noteBox.fill(DESKTOP_DRAFT)
    await page.getByRole('button', { name: /^To do/ }).click()
    expect(new URL(page.url()).searchParams.get('tab') === 'todo', `URL records tab=todo (${page.url()})`)
    expect(new URL(page.url()).searchParams.get('node') === nodeA.id, `URL records node=${nodeA.id} (${page.url()})`)

    step('desktop: browser Back returns directly to Article 1 at saved scrollTop while keeping To do tab')
    await page.goBack()
    await h1.filter({ hasText: ARTICLE }).waitFor({ timeout: 10000 })
    await page.waitForTimeout(200)
    const afterBack = await page.evaluate(() => {
      const scroller = document.querySelector('article')?.closest('.overflow-y-auto')
      return {
        url: location.href,
        scrollTop: scroller ? scroller.scrollTop : -1,
      }
    })
    expect(afterBack.scrollTop >= 350, `Article 1 scroll restored after browser Back (got ${afterBack.scrollTop})`)
    expect(new URL(afterBack.url).searchParams.get('tab') === 'todo', `Desktop kept To do tab on Back (${afterBack.url})`)
    expect(new URL(afterBack.url).searchParams.get('node') === nodeA.id, `Desktop kept selected node on Back (${afterBack.url})`)
    await s.capture('desktop-after-back')

    step('desktop: browser Forward returns to Article 2')
    await page.goForward()
    await h1.filter({ hasText: secondTitle }).waitFor({ timeout: 10000 })

    step('desktop: reload restores Article 2, To do tab, selected node, and unsaved draft')
    await page.reload()
    await h1.filter({ hasText: secondTitle }).waitFor({ timeout: 15000 })
    expect(new URL(page.url()).searchParams.get('tab') === 'todo', `To do tab persisted across reload (${page.url()})`)
    await page.getByRole('button', { name: 'Selection', exact: true }).click()
    const restoredDraft = await page.getByPlaceholder(`Write what you understand about ${NODE_A} in your own words…`).inputValue()
    expect(restoredDraft === DESKTOP_DRAFT, `Desktop note draft persisted across reload (got "${restoredDraft}")`)
    await s.capture('desktop-after-reload')

    ok = true
  } catch (error) {
    step(String(error))
    await s.capture('failure').catch(() => {})
    process.exitCode = 1
  } finally {
    await s.close(ok)
  }
}

if (!process.exitCode) {
  const s = await session(run, 'reload-routing-mobile', {
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2.625,
    hasTouch: true,
    isMobile: true,
  })
  const { page, step } = s
  const nav = page.getByRole('navigation', { name: 'Screens' })
  const navItem = (name) => nav.getByRole('button', { name: new RegExp(`^${name}`) })
  const selectionBar = page.getByRole('toolbar', { name: 'Selection' })
  let ok = false

  async function activeScreen() {
    return page.evaluate(() =>
      [...document.querySelectorAll('[data-phone-screen]')]
        .find((el) => !el.inert)
        ?.getAttribute('data-phone-screen'),
    )
  }

  async function activeNavLabel() {
    return page.evaluate(() =>
      document.querySelector('nav[aria-label="Screens"] [aria-current="page"]')?.textContent?.trim() ?? '',
    )
  }

  try {
    await page.goto(run.WEB_URL)
    await nav.waitFor()

    step(`mobile: search and open "${ARTICLE}"`)
    await page.getByRole('combobox', { name: 'Search Wikipedia' }).fill(ARTICLE)
    await page.getByRole('option', { name: /Ohm's law/i }).first().tap()
    const h1 = page.locator('article h1')
    await h1.filter({ hasText: ARTICLE }).waitFor({ timeout: 15000 })

    step('mobile: scroll article down, open Quick Note composer, and type a draft')
    await page.evaluate(() => {
      const scroller = document.querySelector('article')?.closest('.overflow-y-auto')
      if (scroller) { scroller.scrollTop = 520 }
    })
    await page.waitForTimeout(250)
    await page.getByRole('button', { name: 'Add note' }).tap()
    const quickBox = page.getByPlaceholder(/Write what you understand/i).first()
    await quickBox.waitFor()
    await quickBox.fill(QUICK_DRAFT)
    await s.capture('mobile-before-reader-reload')

    step('mobile: simulate soft refresh (page.reload) mid-reading with open draft')
    await page.reload()
    await h1.filter({ hasText: ARTICLE }).waitFor({ timeout: 15000 })
    await page.waitForTimeout(250)
    expect((await activeScreen()) === 'reader', `still on reader after reload (got ${await activeScreen()})`)
    const readerAfterReload = await page.evaluate(() => {
      const scroller = document.querySelector('article')?.closest('.overflow-y-auto')
      return scroller ? scroller.scrollTop : -1
    })
    expect(readerAfterReload >= 400, `mobile reader scrollTop restored after reload (got ${readerAfterReload})`)
    const restoredQuick = await page.getByPlaceholder(/Write what you understand/i).first().inputValue()
    expect(restoredQuick === QUICK_DRAFT, `mobile quick-note draft restored after reload (got "${restoredQuick}")`)
    await s.capture('mobile-after-reader-reload')

    step('mobile: hide composer and follow a visible internal article link')
    await page.getByRole('button', { name: 'Hide note composer' }).tap()
    await page.evaluate(() => {
      const scroller = document.querySelector('article')?.closest('.overflow-y-auto')
      const box = scroller.getBoundingClientRect()
      const links = [...document.querySelectorAll('article a[href^="./"]')]
      const visible = links.find((a) => {
        const r = a.getBoundingClientRect()
        return r.height > 0 && r.top >= box.top + 20 && r.bottom <= box.bottom - 20
      })
      if (!visible) { throw new Error('No visible internal link found at scrolled position on mobile') }
      visible.click()
    })
    await page.waitForFunction(
      (first) => {
        const el = document.querySelector('article h1')
        return el && el.textContent && el.textContent.trim() !== first
      },
      ARTICLE,
      { timeout: 15000 },
    )
    const secondTitle = (await h1.textContent()).trim()
    step(`mobile: opened second article "${secondTitle}"`)

    step('mobile: switch to Graph, tap node A, tap Notes, switch to Questions tab, type a draft')
    await navItem('Graph').tap()
    await page.waitForFunction(() => location.hash === '#graph')
    await graph(page).node({ term: NODE_A }).tap()
    await selectionBar.getByRole('button', { name: 'Notes', exact: true }).tap()
    await page.waitForFunction(() => location.hash === '#panel')
    await page.getByRole('tab', { name: /^Questions/ }).tap()
    const qBox = page.getByPlaceholder(`Ask a question about ${NODE_A}…`)
    await qBox.waitFor()
    await qBox.fill(QUESTION_DRAFT)

    step('mobile: simulate soft refresh (page.reload) inside NodePanel Questions tab')
    await page.reload()
    await qBox.waitFor({ timeout: 15000 })
    expect((await activeScreen()) === 'panel', `still on panel after reload (got ${await activeScreen()})`)
    expect((await qBox.inputValue()) === QUESTION_DRAFT, `Questions draft restored after reload`)
    await s.capture('mobile-after-panel-reload')

    step('mobile: navigate to To do, then Practice')
    await navItem('To do').tap()
    await page.waitForFunction(() => new URL(location.href).searchParams.get('tab') === 'todo')
    await navItem('Practice').tap()
    await page.waitForFunction(() => new URL(location.href).searchParams.get('tab') === 'practice')

    step('mobile: Back walks through Practice -> To do -> Selection -> Graph -> Article 2 -> Article 1')
    await page.goBack()
    await page.waitForFunction(() => new URL(location.href).searchParams.get('tab') === 'todo')
    expect((await activeNavLabel()).startsWith('To do'), `Back 1 -> To do (got ${await activeNavLabel()})`)

    await page.goBack()
    await page.waitForFunction(() => location.hash === '#panel' && !new URL(location.href).searchParams.get('tab'))
    expect((await activeScreen()) === 'panel', `Back 2 -> Selection panel`)

    await page.goBack()
    await page.waitForFunction(() => location.hash === '#graph')
    expect((await activeScreen()) === 'graph', `Back 3 -> Graph`)

    await page.goBack()
    await page.waitForFunction(() => location.hash === '#read')
    await h1.filter({ hasText: secondTitle }).waitFor({ timeout: 10000 })
    expect((await activeScreen()) === 'reader', `Back 4 -> Reader (${secondTitle})`)

    await page.goBack()
    await h1.filter({ hasText: ARTICLE }).waitFor({ timeout: 10000 })
    await page.waitForTimeout(250)
    const backScroll = await page.evaluate(() => {
      const scroller = document.querySelector('article')?.closest('.overflow-y-auto')
      return scroller ? scroller.scrollTop : -1
    })
    expect(backScroll >= 400, `Back 5 -> Reader (${ARTICLE}) restored scrollTop (got ${backScroll})`)
    await s.capture('mobile-after-full-back-chain')

    step('mobile: Forward returns to Article 2, then Graph')
    await page.goForward()
    await h1.filter({ hasText: secondTitle }).waitFor({ timeout: 10000 })
    await page.goForward()
    await page.waitForFunction(() => location.hash === '#graph')
    expect((await activeScreen()) === 'graph', `Forward -> Graph`)

    ok = true
  } catch (error) {
    step(String(error))
    await s.capture('failure').catch(() => {})
    process.exitCode = 1
  } finally {
    await s.close(ok)
  }
}
