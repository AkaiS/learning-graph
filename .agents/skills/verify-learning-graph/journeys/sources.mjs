// Save an article as a Source, make a concept from it, bind a second Source, unbind the primary.
// Runs the same steps on the desktop layout, then on the phone layout with other articles.
import { expect, loadRun, openMenuItem, session } from '../scripts/lib.mjs'

const run = loadRun(process.argv[2])
const LAYOUTS = [
  { feature: 'sources-desktop', phone: false, first: "Ohm's law", second: 'Electric current' },
  {
    feature: 'sources-phone', phone: true, first: "Hooke's law", second: 'Elastic modulus',
    page: { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2 },
  },
]

for (const { feature, phone, first, second, page: options } of LAYOUTS) {
  const s = await session(run, feature, options)
  const { page, step } = s
  const row = (title) => page.getByRole('listitem', { name: title, exact: true })
  const button = (name) => page.getByRole('button', { name, exact: true })
  const nodeNamed = async (term) => (await s.api('/graph')).nodes.find((n) => n.term === term)
  const boundTitles = async (id) => (await s.api(`/nodes/${id}/sources`)).map((b) => b.title)
  const openArticle = async (title) => {
    await page.goto(`${run.WEB_URL}/?article=${encodeURIComponent(title)}`)
    await page.locator('article h1', { hasText: title }).waitFor({ timeout: 20000 })
  }
  const saveSource = async () => {
    if (phone) {
      await button('Save source').click()
      await page.getByRole('status').filter({ hasText: 'Saved to Sources' }).waitFor()
      await button('Add note').waitFor()
    } else {
      await button('Save to Sources').click()
      await button('Saved to Sources').waitFor()
    }
  }
  const bindTo = async (term) => {
    if (phone) {
      await button('Bind to concept…').click()
      await page.getByRole('combobox', { name: 'Search or create concept' }).fill(term)
      await page.getByRole('option', { name: term, exact: true }).click()
      await button(`Unlink ${term}`).waitFor()
      await s.capture('binding')
      await page.keyboard.press('Escape')
      await button('Done').click()
      await page.getByRole('status').filter({ hasText: `Saved to ${term}` }).waitFor()
    } else {
      await button('Saved to Sources').click()
      await page.getByRole('textbox', { name: 'Find a concept' }).fill(term)
      await page.getByRole('listitem').getByRole('button', { name: term, exact: true, pressed: false }).click()
      await button(`Show in graph: ${term}`).waitFor()
      await s.capture('binding')
      await page.keyboard.press('Escape')
      await button(`Saved to ${term}`).waitFor()
    }
  }
  const openSources = async () => {
    if (phone) { await button('Sources').click() } else { await openMenuItem(page, 'Sources') }
    await page.getByRole('heading', { name: 'Sources', exact: true }).waitFor()
  }
  const openConceptSources = async (id) => {
    await page.goto(`${run.WEB_URL}/?node=${id}${phone ? '#graph' : ''}`)
    await page.locator('summary', { hasText: 'Sources (' }).click()
    await page.getByRole('list', { name: 'Bound sources' }).waitFor()
  }
  const bound = (title) => page.getByRole('list', { name: 'Bound sources' }).getByRole('listitem').filter({ hasText: title })

  let ok = false
  try {
    const nodesBefore = (await s.api('/graph')).nodes.length

    step(`1. save "${first}" from the reader: a Source and no Concept Node`)
    await openArticle(first)
    await s.capture('article-not-saved')
    await saveSource()
    await s.capture('saved')
    expect((await s.api('/graph')).nodes.length === nodesBefore, 'saving adds no Concept Node')
    await openSources()
    await row(first).waitFor()
    expect((await row(first).getByRole('list', { name: 'Concepts' }).count()) === 0, 'the new Source shows no concept')
    await s.capture('sources-page')
    await button('No concept yet').click()
    await row(first).waitFor()
    await button('All').click()

    step(`2. New concept from "${first}": a node with the title, and the Source primary`)
    await row(first).getByRole('button', { name: 'New concept' }).click()
    await row(first).getByRole('list', { name: 'Concepts' }).getByText(first).waitFor()
    const node = await nodeNamed(first)
    expect(node?.articleTitle === first, `the "${first}" node has the article as its primary`)
    expect((await row(first).getByRole('button', { name: 'New concept' }).count()) === 0, 'New concept is gone once the namesake is bound')
    await s.capture('concept-made')
    await button('No concept yet').click()
    await row(first).waitFor({ state: 'detached' })

    step(`3. save "${second}" and bind it to "${first}" from the ${phone ? 'toast' : 'save panel'}`)
    await openArticle(second)
    await saveSource()
    await bindTo(first)
    expect((await boundTitles(node.id)).join() === [first, second].join(), 'both Sources are bound, in order')
    expect((await nodeNamed(first)).articleTitle === first, 'the second Source does not replace the primary')
    await openConceptSources(node.id)
    await bound(first).getByText('Primary').waitFor()
    expect((await bound(second).getByText('Primary').count()) === 0, 'only the first Source is marked Primary')
    await s.capture('two-bound-sources')

    step(`4. unbind "${first}": "${second}" becomes the primary`)
    await button(`Unbind ${first}`).click()
    await bound(second).getByText('Primary').waitFor()
    await bound(first).waitFor({ state: 'detached' })
    expect((await nodeNamed(first)).articleTitle === second, 'the API reports the promoted primary')
    expect((await boundTitles(node.id)).join() === second, 'one Source is left')
    await s.capture('primary-promoted')

    step('5. unbind the last Source: the node keeps no article, also after a reload')
    await button(`Unbind ${second}`).click()
    await page.locator('summary', { hasText: 'Sources (' }).waitFor({ state: 'detached' })
    await page.reload()
    await page.waitForTimeout(3000)
    const bare = await nodeNamed(first)
    expect(bare.articleTitle === null && !bare.autoResolveWikipedia, 'auto-resolve does not bring an article back')
    ok = true
  } catch (error) {
    step(`FAILED: ${error.message}`)
    await s.capture('failure')
    process.exitCode = 1
  } finally {
    await s.close(ok)
  }
}
