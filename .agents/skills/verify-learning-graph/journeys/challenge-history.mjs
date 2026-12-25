// Journey: opening, closing, leaving, reloading and grading a challenge, with the URL and history
// position after each. Phone pushes an entry on open; desktop never does. Challenge,
// search and article requests are stubbed in the browser, so no Claude call starts.
// Usage: node .agents/skills/verify-learning-graph/journeys/challenge-history.mjs RUN_DIR
import { expect, loadRun, session } from '../scripts/lib.mjs'

const NODE_A = 'Qzxv challenge alpha'
const NODE_B = 'Qzxv challenge beta'
const ARTICLE_A = 'Qzxv article one'
const ARTICLE_B = 'Qzxv article two'
const HIDDEN = 'The reader is hidden while you answer a challenge.'
const PROMPT = 'Stubbed prompt: what is it?'

const run = loadRun(process.argv[2])

async function stubChallenges(page) {
  const starts = []
  let last = null
  await page.route('**/api/challenges', async (route) => {
    const { targetKind, targetId } = route.request().postDataJSON()
    starts.push(`${targetKind}:${targetId}`)
    last = {
      id: 'stub-challenge', targetKind, targetId, mode: 'recall', prompt: PROMPT, bannedWords: [], result: null,
      createdAt: new Date().toISOString(),
    }
    await route.fulfill({ status: 201, json: last })
  })
  await page.route('**/api/challenges/*/answer', async (route) => {
    const { answer } = route.request().postDataJSON()
    const result = {
      answer, verdict: 'correct', sourcePassages: [], usedBannedWords: [], passed: true, sourcePassage: null,
      stageBefore: 'untested', stageAfter: 'recalled', dueAt: null,
    }
    await route.fulfill({ json: { ...last, result } })
  })
  return starts
}

async function stubArticles(page) {
  await page.route('**/api/search?*', (route) => route.fulfill({ json: [{ title: ARTICLE_B, description: null }] }))
  await page.route('**/api/articles/*', (route) => {
    const title = decodeURIComponent(new URL(route.request().url()).pathname.split('/').at(-1))
    return route.fulfill({
      json: {
        title, html: `<p>${title} text</p>`, canonicalUrl: `https://en.wikipedia.org/wiki/${encodeURIComponent(title)}`,
        revision: 1, fetchedAt: new Date().toISOString(),
      },
    })
  })
}

function driver(page) {
  const answerBox = page.getByPlaceholder('Your answer, from memory')
  return {
    answerBox,
    overlay: page.getByText(HIDDEN),
    list: page.getByText(/^Ready for a challenge/),
    item: page.getByRole('button', { name: new RegExp(`${NODE_A}\\s*Recall challenge`) }),
    back: page.getByTitle('Back to Practice'),
    // `index` is the position in the tab's history, `length` its number of entries.
    at: () =>
      page.evaluate(() => {
        const params = new URL(location.href).searchParams
        return {
          index: window.navigation.currentEntry.index,
          length: window.navigation.entries().length,
          tab: params.get('tab'),
          challenge: params.get('challenge'),
          article: params.get('article'),
          hash: location.hash,
        }
      }),
    async opened() {
      await page.getByText(PROMPT).waitFor()
      await answerBox.waitFor()
    },
  }
}

function expectAt(actual, wanted, when) {
  for (const [key, value] of Object.entries(wanted)) {
    expect(actual[key] === value, `${when}: ${key} is ${value} (got ${JSON.stringify(actual)})`)
  }
}

async function journey(feature, pageOptions, body) {
  const s = await session(run, feature, pageOptions)
  let ok = false
  try {
    await body(s, driver(s.page), await stubChallenges(s.page))
    ok = true
  } catch (error) {
    s.step(String(error))
    await s.capture('failure').catch(() => {})
    process.exitCode = 1
  } finally {
    await s.close(ok)
  }
}

let nodeRef
let edgeRef

const PHONE = { viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625, hasTouch: true, isMobile: true }
await journey('challenge-history-phone', PHONE, async (s, d, starts) => {
  const { page, step } = s
  const nav = page.getByRole('navigation', { name: 'Screens' })
  const navItem = (name) => nav.getByRole('button', { name: new RegExp(`^${name}`) })
  const readLock = navItem('Read').locator('svg.lucide-lock')

  async function expectReader(hidden) {
    await navItem('Read').tap()
    await page.waitForFunction(() => location.hash === '#read')
    await d.overlay.waitFor({ state: hidden ? 'visible' : 'detached' })
    expect((await readLock.count()) === (hidden ? 1 : 0), `Read ${hidden ? 'shows' : 'does not show'} the lock`)
    const covered = await page.evaluate((text) => {
      const slot = document.querySelector('[data-phone-screen="reader"]')
      const r = slot.getBoundingClientRect()
      const top = document.elementFromPoint(r.left + r.width / 2, r.top + 40)
      return !slot.inert && !!top?.closest('.absolute.inset-0.z-20')?.textContent.includes(text)
    }, HIDDEN)
    expect(covered === hidden, `the reader is ${hidden ? '' : 'not '}covered`)
  }
  async function showPractice() {
    await navItem('Practice').tap()
    await page.waitForFunction(() => location.hash === '#panel')
  }

  step('precondition (API): two Qzxv nodes, a note and Marked Understood on the first, an edge between them')
  const a = await s.arrange('POST', '/nodes', { term: NODE_A, x: 0, y: 0 })
  const b = await s.arrange('POST', '/nodes', { term: NODE_B, x: 260, y: 0 })
  await s.arrange('POST', `/nodes/${a.id}/notes`, { text: 'A note about alpha.' })
  await s.arrange('PUT', `/nodes/${a.id}/understood`)
  const edge = await s.arrange('POST', '/edges', { sourceId: a.id, targetId: b.id })
  nodeRef = `node:${a.id}`
  edgeRef = `edge:${edge.id}`

  await page.goto(run.WEB_URL)
  await showPractice()
  await d.list.waitFor()
  const start = await d.at()
  const list = { tab: 'practice', challenge: null, hash: '#panel' }
  const open = { tab: 'practice', challenge: nodeRef, hash: '#panel' }
  expectAt(start, list, 'Practice list')

  step('1. open a challenge from Practice: one new entry, the reader is hidden behind a lock')
  await d.item.tap()
  await d.opened()
  expectAt(await d.at(), { ...open, index: start.index + 1, length: start.length + 1 }, 'open')
  await s.capture('open')
  const startsWhenOpen = starts.length
  await expectReader(true)
  expectAt(await d.at(), { challenge: nodeRef, index: start.index + 1 }, 'Read with a challenge open')
  await s.capture('reader-hidden')
  await showPractice()
  await d.opened()
  await page.waitForTimeout(300)
  expect(starts.length === startsWhenOpen, `screen changes do not request the challenge again (${starts.length} vs ${startsWhenOpen})`)

  step('2. in-app Back to Practice steps back to the entry before the challenge')
  await d.back.tap()
  await d.list.waitFor()
  await page.waitForFunction(() => !location.search.includes('challenge='))
  expectAt(await d.at(), { ...list, index: start.index, length: start.length + 1 }, 'in-app close')
  await s.capture('closed-in-app')
  await expectReader(false)
  await showPractice()

  step('3. open again and leave with browser Back; Forward reopens it and the in-app button steps back again')
  await d.item.tap()
  await d.opened()
  expectAt(await d.at(), { ...open, index: start.index + 1, length: start.length + 1 }, 'reopen')
  await page.goBack()
  await d.list.waitFor()
  expectAt(await d.at(), { ...list, index: start.index, length: start.length + 1 }, 'browser Back')
  await expectReader(false)
  await showPractice()
  await page.goForward()
  await d.opened()
  expectAt(await d.at(), { ...open, index: start.index + 1 }, 'browser Forward')
  await d.back.tap()
  await d.list.waitFor()
  await page.waitForFunction(() => !location.search.includes('challenge='))
  expectAt(await d.at(), { ...list, index: start.index }, 'close after Forward')

  step('4. reload with the challenge in the URL; closing replaces that entry instead of stepping back')
  await d.item.tap()
  await d.opened()
  await page.reload()
  await d.opened()
  expectAt(await d.at(), { ...open, index: start.index + 1 }, 'reload')
  await s.capture('reloaded')
  await d.back.tap()
  await d.list.waitFor()
  expectAt(await d.at(), { ...list, index: start.index + 1, length: start.length + 1 }, 'close after reload')
  await expectReader(false)
  await showPractice()

  step('5. a graded challenge leaves the URL at once, keeps its result, and closing does not step back')
  await d.item.tap()
  await d.opened()
  const pushed = await d.at()
  expectAt(pushed, { ...open, index: start.index + 2 }, 'open before grading')
  await d.answerBox.fill('An answer from memory.')
  await page.getByRole('button', { name: 'Submit', exact: true }).tap()
  await page.getByText('Passed', { exact: true }).waitFor()
  expectAt(await d.at(), { ...list, index: pushed.index, length: pushed.length }, 'graded')
  await s.capture('graded')
  await expectReader(false)
  await showPractice()
  await page.getByText('Passed', { exact: true }).waitFor()
  await page.getByText('Back to Practice', { exact: true }).tap()
  await d.list.waitFor()
  await page.waitForTimeout(300)
  expectAt(await d.at(), { ...list, index: pushed.index, length: pushed.length }, 'close after grading')

  step('6. an edge challenge from the URL is titled with both terms, and closing replaces')
  await page.goto(`${run.WEB_URL}/?tab=practice&challenge=${edgeRef}#panel`)
  await d.opened()
  await page.getByText(`${NODE_A} → ${NODE_B}`, { exact: true }).waitFor()
  const linked = await d.at()
  expectAt(linked, { ...open, challenge: edgeRef }, 'edge link')
  await d.back.tap()
  await d.list.waitFor()
  expectAt(await d.at(), { ...list, index: linked.index, length: linked.length }, 'close edge link')

  step('7. open an article from the search box while a challenge is open; closing removes the challenge and keeps the article')
  await stubArticles(page)
  await page.goto(`${run.WEB_URL}/?article=${encodeURIComponent(ARTICLE_A)}&tab=practice#panel`)
  await d.item.tap()
  await d.opened()
  const beforeArticle = await d.at()
  const search = page.getByPlaceholder('Search Wikipedia or paste a link').filter({ visible: true })
  await search.tap()
  await search.fill(ARTICLE_B)
  await page.getByRole('option', { name: ARTICLE_B }).tap()
  await page.waitForFunction(() => location.hash === '#read')
  const article = { article: ARTICLE_B, index: beforeArticle.index + 1, length: beforeArticle.length + 1 }
  expectAt(await d.at(), { ...article, challenge: nodeRef }, 'article opened during the challenge')
  await expectReader(true)
  await showPractice()
  await d.opened()
  await d.back.tap()
  await page.waitForTimeout(300)
  await s.capture('closed-after-article')
  expectAt(await d.at(), { ...list, ...article }, 'close after opening an article')
  await d.list.waitFor()
  await expectReader(false)

  step('8. Back returns to the entry with the challenge, still hidden; closing there does not step to another challenge')
  await page.goBack()
  await d.opened()
  expectAt(await d.at(), { ...open, article: ARTICLE_A, index: beforeArticle.index }, 'Back to the challenge')
  await expectReader(true)
  await showPractice()
  await d.back.tap()
  await d.list.waitFor()
  expectAt(await d.at(), { ...list, article: ARTICLE_A }, 'close after Back')
  await expectReader(false)
  await s.api('/practice')
})

if (!process.exitCode) {
  await journey('challenge-history-desktop', {}, async (s, d, starts) => {
    const { page, step } = s
    const list = { tab: 'practice', challenge: null, hash: '' }
    const open = { ...list, challenge: nodeRef }

    await page.goto(run.WEB_URL)
    await page.getByRole('button', { name: /^Practice/ }).click()
    await d.list.waitFor()
    const start = await d.at()

    step('desktop: opening a challenge hides the reader and replaces the entry; closing replaces it too')
    await d.item.click()
    await d.opened()
    await d.overlay.waitFor()
    expectAt(await d.at(), { ...open, index: start.index, length: start.length }, 'desktop open')
    await s.capture('open')
    await d.back.click()
    await d.list.waitFor()
    await d.overlay.waitFor({ state: 'detached' })
    expectAt(await d.at(), { ...list, index: start.index, length: start.length }, 'desktop close')
    await s.capture('closed')

    step('desktop: reload with the challenge in the URL, then close it')
    await d.item.click()
    await d.opened()
    await page.reload()
    await d.opened()
    await d.back.click()
    await d.list.waitFor()
    await d.overlay.waitFor({ state: 'detached' })
    expectAt(await d.at(), { ...list, index: start.index, length: start.length }, 'desktop close after reload')
    expect(starts.every((t) => t === nodeRef), `every request is for ${nodeRef} (${starts})`)
  })
}
