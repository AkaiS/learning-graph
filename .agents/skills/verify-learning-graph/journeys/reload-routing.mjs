// Journey: verifies URL article state, layout-aware Back/Forward routing (desktop = article-only,
// mobile = articles too; screen and tab changes use replaceState), and resilience to soft refresh (page.reload) across both desktop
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

    step('desktop: select a node, type a draft; opening Practice sets tab=practice and Escape clears it (replaceState, not push)')
    await g.node({ term: NODE_A }).click()
    const noteBox = page.getByPlaceholder(`Write what you understand about ${NODE_A} in your own words…`)
    await noteBox.waitFor()
    await noteBox.fill(DESKTOP_DRAFT)
    await page.getByRole('button', { name: /^Practice/ }).click()
    const practice = page.getByRole('dialog')
    const tab = () => new URL(page.url()).searchParams.get('tab')
    await practice.waitFor()
    expect(tab() === 'practice', `URL records tab=practice (${page.url()})`)
    await page.keyboard.press('Escape')
    await practice.waitFor({ state: 'hidden' })
    expect(tab() === null, `Escape clears tab=practice (${page.url()})`)
    await page.getByRole('button', { name: /^Practice/ }).click()
    await practice.waitFor()
    expect(new URL(page.url()).searchParams.get('node') === nodeA.id, `URL records node=${nodeA.id} (${page.url()})`)

    step('desktop: browser Back returns directly to Article 1 at saved scrollTop, closes Practice and keeps the node')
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
    expect(tab() === null && (await practice.count()) === 0, `Back closes Practice, which Article 1 was left without (${afterBack.url})`)
    expect(new URL(afterBack.url).searchParams.get('node') === nodeA.id, `Desktop kept selected node on Back (${afterBack.url})`)
    await s.capture('desktop-after-back')

    step('desktop: browser Forward returns to Article 2 and reopens Practice')
    await page.goForward()
    await h1.filter({ hasText: secondTitle }).waitFor({ timeout: 10000 })
    await practice.waitFor()
    expect(tab() === 'practice', `Forward restores tab=practice (${page.url()})`)

    step('desktop: reload restores Article 2, the open Practice popover, selected node, and unsaved draft')
    await page.reload()
    await h1.filter({ hasText: secondTitle }).waitFor({ timeout: 15000 })
    await practice.waitFor()
    expect(tab() === 'practice', `tab=practice persisted across reload (${page.url()})`)
    await page.getByRole('heading', { name: NODE_A, level: 2 }).waitFor()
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

    step('mobile: Add to graph (the pill then reads Add note); scroll down, open the quick-note composer, type a draft')
    await page.getByRole('button', { name: 'Add to graph' }).tap()
    await page.getByRole('button', { name: 'Add note' }).waitFor()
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

    step('mobile: switch to Graph, tap node A, Ask a question in its ConceptSheet, type a draft')
    await navItem('Graph').tap()
    await page.waitForFunction(() => location.hash === '#graph')
    await graph(page).node({ term: NODE_A }).tap()
    await page.getByRole('button', { name: 'Ask a question' }).tap()
    const qBox = page.getByPlaceholder('Ask a question…')
    await qBox.waitFor()
    await qBox.fill(QUESTION_DRAFT)
    expect(await page.evaluate(() => location.hash) === '#graph', 'the question is written on the Graph screen')

    step('mobile: reload; the ConceptSheet pager comes back open on the question, with the kept draft')
    const beforeReload = page.url()
    expect(new URL(beforeReload).searchParams.get('write') === 'questions', `URL records write=questions (${beforeReload})`)
    await page.reload()
    await qBox.waitFor({ timeout: 15000 })
    expect(page.url() === beforeReload, `the reload keeps the URL, with node= and write= (${page.url()})`)
    await page.getByText(NODE_A, { exact: true }).first().waitFor()
    expect((await activeScreen()) === 'graph', `still on graph after reload (got ${await activeScreen()})`)
    expect((await qBox.inputValue()) === QUESTION_DRAFT, `Questions draft restored after reload (got "${await qBox.inputValue()}")`)
    await s.capture('mobile-after-sheet-reload')
    await page.getByRole('button', { name: 'Back to concept' }).tap()
    await page.evaluate(() => document.activeElement?.blur())
    await page.getByRole('button', { name: 'Close concept' }).tap()

    step('mobile: Practice from the bottom bar (replaceState)')
    await navItem('Practice').tap()
    await page.waitForFunction(() => new URL(location.href).searchParams.get('tab') === 'practice' && location.hash === '#panel')
    expect((await activeNavLabel()).startsWith('Practice'), `Practice is current (got ${await activeNavLabel()})`)

    step('mobile: one Back skips the screen changes and returns to Article 1 on Read, with its scroll')
    await page.goBack()
    await h1.filter({ hasText: ARTICLE }).waitFor({ timeout: 10000 })
    await page.waitForFunction(() => location.hash === '#read')
    expect((await activeScreen()) === 'reader', `Back -> Reader (got ${await activeScreen()})`)
    await page.waitForTimeout(250)
    const backScroll = await page.evaluate(() => {
      const scroller = document.querySelector('article')?.closest('.overflow-y-auto')
      return scroller ? scroller.scrollTop : -1
    })
    expect(backScroll >= 400, `Back -> Reader (${ARTICLE}) restored scrollTop (got ${backScroll})`)
    await s.capture('mobile-after-back')

    step('mobile: Forward returns to Article 2 on Read')
    await page.goForward()
    await h1.filter({ hasText: secondTitle }).waitFor({ timeout: 10000 })
    expect((await activeScreen()) === 'reader', `Forward -> Reader (got ${await activeScreen()})`)

    ok = true
  } catch (error) {
    step(String(error))
    await s.capture('failure').catch(() => {})
    process.exitCode = 1
  } finally {
    await s.close(ok)
  }
}
