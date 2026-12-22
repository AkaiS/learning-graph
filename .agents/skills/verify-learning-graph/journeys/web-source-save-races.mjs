import { expect, loadRun, session } from '../scripts/lib.mjs'
import { ARTICLE_TITLE, SECOND_ARTICLE_TITLE, startFixture, stubNoteJudge } from '../scripts/webFixture.mjs'

// Saves of a previewed page are held until the journey releases them. A save that ends after the
// reader moved on must leave the reader where it is; one that ends on its own preview opens ?src=.
const run = loadRun(process.argv[2])
const fixture = await startFixture(run)
const NOTE_BOX = 'Write what you understood from this page…'
const failures = []

async function drive(feature, pageOptions, cases) {
  const s = await session(run, feature, pageOptions)
  const { page, step } = s
  let hold = false
  let held = []
  let ok = false
  const release = () => { hold = false; for (const go of held.splice(0)) { go() } }
  try {
    await stubNoteJudge(page.context(), run, step)
    await page.route(/\/api\/web-sources(\/capture-note)?$/, async (route) => {
      if (hold && route.request().method() === 'POST') { await new Promise((go) => { held.push(go) }) }
      await route.fallback()
    })
    const reader = {
      page,
      param: (name) => new URL(page.url()).searchParams.get(name),
      async preview(url, title) {
        await page.getByPlaceholder('Search Wikipedia or paste a link').fill(url)
        await page.getByRole('option', { name: /Preview web article/ }).click()
        await page.locator('article h1').filter({ hasText: title }).waitFor({ timeout: 15000 })
      },
      async startSave(action) {
        held = []
        hold = true
        await action()
        for (let i = 0; i < 100 && !held.length; i++) { await page.waitForTimeout(50) }
        expect(held.length === 1, `one save is in flight (got ${held.length})`)
      },
      async finishSave() {
        const saved = page.waitForResponse((r) => /\/api\/web-sources(\/capture-note)?$/.test(r.url()) && r.request().method() === 'POST')
        release()
        expect((await saved).ok(), 'the save succeeded')
        await page.waitForTimeout(800)
      },
    }
    for (const [name, scenario] of cases) {
      step(name)
      try {
        await page.goto(scenario.start)
        await scenario.drive(reader)
        step('  ok')
      } catch (error) {
        step(`  ${error}`)
        failures.push(`${feature}: ${name}`)
        release()
      }
      await s.capture(name.replaceAll(/\W+/g, '-').toLowerCase())
    }
    ok = !failures.some((f) => f.startsWith(feature))
  } finally {
    release()
    await s.close(ok)
  }
}

const at = (hash, fn) => ({ start: `${run.WEB_URL}/${hash}`, drive: fn })
const clickSave = (page) => page.getByRole('button', { name: 'Save', exact: true }).first().click()

try {
  await drive('web-source-save-races-desktop', { viewport: { width: 1280, height: 800 } }, [
    ['Save, then open another preview', at('', async (r) => {
      await r.preview(fixture.url, ARTICLE_TITLE)
      await r.startSave(() => clickSave(r.page))
      await r.preview(fixture.secondUrl, SECOND_ARTICLE_TITLE)
      await r.finishSave()
      expect(r.param('preview') === fixture.secondUrl, `the second preview stays open (got ${r.page.url()})`)
    })],
    ['First note, then Back', at('', async (r) => {
      await r.preview(`${fixture.url}?back`, ARTICLE_TITLE)
      await r.preview(fixture.secondUrl, SECOND_ARTICLE_TITLE)
      await r.page.getByRole('button', { name: 'Notes', exact: true }).click()
      const box = r.page.getByPlaceholder(NOTE_BOX)
      await box.fill('Qzxv first note')
      await r.startSave(() => box.press('Enter'))
      await r.page.goBack()
      await r.page.locator('article h1').filter({ hasText: ARTICLE_TITLE }).waitFor()
      await r.finishSave()
      expect(r.param('preview') === `${fixture.url}?back`, `the first preview stays open (got ${r.page.url()})`)
    })],
    ['Save and stay', at('', async (r) => {
      await r.preview(`${fixture.url}?stay`, ARTICLE_TITLE)
      await r.startSave(() => clickSave(r.page))
      await r.finishSave()
      expect(r.param('src') && !r.param('preview'), `the saved page opens (got ${r.page.url()})`)
    })],
  ])

  const phone = { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, hasTouch: true, isMobile: true }
  const writeNote = async (r) => {
    await r.page.getByRole('button', { name: 'Add note' }).tap()
    await r.page.getByPlaceholder(NOTE_BOX).fill('Qzxv phone note')
    await r.startSave(() => r.page.getByRole('button', { name: 'Save note' }).tap())
  }
  await drive('web-source-save-races-phone', phone, [
    ['Quick note, then Back', at('#read', async (r) => {
      await r.preview(`${fixture.url}?phone-back`, ARTICLE_TITLE)
      await r.preview(`${fixture.secondUrl}?phone-back`, SECOND_ARTICLE_TITLE)
      await writeNote(r)
      await r.page.goBack()
      await r.page.locator('article h1').filter({ hasText: ARTICLE_TITLE }).waitFor()
      await r.finishSave()
      expect(r.param('preview') === `${fixture.url}?phone-back`, `the first preview stays open (got ${r.page.url()})`)
    })],
    ['Quick note and stay', at('#read', async (r) => {
      await r.preview(`${fixture.url}?phone-stay`, ARTICLE_TITLE)
      await writeNote(r)
      await r.finishSave()
      expect(r.param('src') && !r.param('preview'), `the saved page opens (got ${r.page.url()})`)
    })],
  ])
} finally {
  await fixture.close()
}
if (failures.length) {
  console.log(`FAILED\n  ${failures.join('\n  ')}`)
  process.exitCode = 1
}
