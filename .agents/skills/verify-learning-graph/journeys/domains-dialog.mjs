import { expect, loadRun, session } from '../scripts/lib.mjs'
import { graph } from '../scripts/graph.mjs'

const run = loadRun(process.argv[2])
const ALPHA = ['Qzxv Alpha', 'Qzxv Alpha one', 'Qzxv Alpha two']
const BETA = ['Qzxv Beta', 'Qzxv Beta one', 'Qzxv Beta two', 'Qzxv Beta three']
const LOOSE = 'Qzxv Gamma'
const ALL = [...ALPHA, ...BETA, LOOSE]
const NO_SELECTION = 'Select a node to make it the center of a new domain.'

async function arrangeNodes(s) {
  for (const [i, term] of ALL.entries()) {
    await s.arrange('POST', '/nodes', { term, x: (i % 3) * 220, y: Math.floor(i / 3) * 160, autoResolveWikipedia: false })
  }
}

async function arrangeDomain(s, terms) {
  const { nodes } = await s.api('/graph')
  const ids = terms.map((term) => nodes.find((n) => n.term === term).id)
  const domain = await s.arrange('POST', '/domains', { centerId: ids[0] })
  for (const id of ids.slice(1)) { await s.arrange('PUT', `/domains/${domain.id}/members/${id}`, {}) }
}

function driver(s) {
  const { page } = s
  const g = graph(page)
  // The phone top bar panel is also a dialog named `Domains`; only this one has the description.
  const dialog = page.getByRole('dialog', { name: 'Domains' }).filter({ hasText: 'Removing a domain keeps its nodes.' })
  const row = (name) => dialog.getByRole('listitem').filter({ hasText: new RegExp(`^${name} \\(`) })
  const button = (name, label) => row(name).getByRole('button', { name: label, exact: true })
  return {
    g,
    dialog,
    row,
    button,
    async rows(expected) {
      await page.waitForFunction((n) => document.querySelectorAll('[role="dialog"] li').length === n, expected.length)
      const texts = (await dialog.getByRole('listitem').locator('> span').allTextContents()).map((t) => t.trim())
      expect(JSON.stringify(texts) === JSON.stringify(expected), `the dialog lists ${expected.join(', ')} (got ${texts.join(', ')})`)
    },
    // The shown Domain is the only row without `Show`.
    async shown(name) {
      await row(name).waitFor()
      await button(name, 'Show').waitFor({ state: 'detached' })
      const [shows, removes] = [await dialog.getByRole('button', { name: 'Show', exact: true }).count(), await dialog.getByRole('button', { name: 'Remove', exact: true }).count()]
      expect(shows === removes - 1, `only the "${name}" row has no Show button (${shows} Show, ${removes} Remove)`)
    },
    async remove(name, accept) {
      let message = null
      page.once('dialog', (d) => { message = d.message(); void (accept ? d.accept() : d.dismiss()) })
      await button(name, 'Remove').click()
      expect(message === `Remove the domain “${name}”? Its nodes stay in the graph.`, `Remove asks first (got ${message})`)
      if (accept) { await row(name).waitFor({ state: 'detached' }) }
    },
    async nodesShown(expected) {
      await page.waitForFunction((n) => document.querySelectorAll('.react-flow__node').length === n, expected.length)
      for (const term of expected) { await g.waitNode({ term }, 'attached') }
    },
    async stored(expected) {
      const { nodes, domains } = await s.api('/graph')
      expect(JSON.stringify(domains.map((d) => d.name)) === JSON.stringify(expected), `stored Domains: ${expected.join(', ') || 'none'} (got ${domains.map((d) => d.name).join(', ')})`)
      expect(nodes.length === ALL.length, `all ${ALL.length} nodes are kept (got ${nodes.length})`)
    },
  }
}

async function drive(feature, options, body) {
  const s = await session(run, feature, options)
  let ok = false
  try {
    await body(s, driver(s))
    ok = true
  } catch (error) {
    s.step(`ERROR ${error.stack ?? error}`)
    await s.capture('failure').catch(() => {})
  } finally {
    await s.close(ok)
  }
  return ok
}

async function desktop(s, d) {
  const { page, step } = s
  const switcher = page.getByRole('button', { name: /^Domain: / })
  const openDialog = async () => {
    await switcher.click()
    await page.getByRole('button', { name: 'Manage domains…' }).click()
    await d.dialog.waitFor()
  }

  step('desktop: arrange Alpha (3), Beta (4) and a loose node through the API')
  await arrangeNodes(s)
  await arrangeDomain(s, ALPHA)
  await arrangeDomain(s, BETA)
  await page.goto(run.WEB_URL)
  await d.nodesShown(ALPHA)

  step('Manage domains… lists both Domains; with no selection there is no Make button')
  await openDialog()
  await d.rows(['Qzxv Alpha (3)', 'Qzxv Beta (4)'])
  await d.shown('Qzxv Alpha')
  await d.dialog.getByText(NO_SELECTION).waitFor()
  await s.capture('dialog')

  step('Show Beta switches the graph, tidies it, and leaves the dialog open')
  await d.button('Qzxv Beta', 'Show').click()
  await d.shown('Qzxv Beta')
  await d.nodesShown(BETA)
  await d.g.settle()
  const { nodes } = await s.api('/graph')
  const [center, ...members] = BETA.map((term) => nodes.find((n) => n.term === term))
  const ring = members.map((n) => Math.round(Math.hypot(n.x - center.x, n.y - center.y)))
  step(`distance of each Beta member from the center: ${ring.join(', ')}`)
  expect(Math.min(...ring) >= 150 && Math.max(...ring) - Math.min(...ring) <= 40, 'Show tidied Beta into one ring')
  await d.dialog.getByRole('button', { name: 'Close' }).click()
  await d.dialog.waitFor({ state: 'detached' })
  expect((await switcher.getAttribute('aria-label')) === 'Domain: Qzxv Beta', 'the switcher names Beta')

  step(`select "${LOOSE}" in All nodes and make it a Domain`)
  await switcher.click()
  await page.getByRole('dialog').getByRole('button', { name: `All nodes ${ALL.length}`, exact: true }).click()
  await d.nodesShown(ALL)
  await d.g.fitView()
  await d.g.settle()
  await d.g.click({ term: LOOSE })
  await page.getByRole('heading', { name: LOOSE, level: 2 }).waitFor()
  await openDialog()
  await d.dialog.getByRole('button', { name: `Make “${LOOSE}” a domain` }).click()
  await d.dialog.getByText(`“${LOOSE}” is already a domain’s center.`).waitFor()
  await d.rows(['Qzxv Alpha (3)', 'Qzxv Beta (4)', `${LOOSE} (1)`])
  await d.shown(LOOSE)
  await d.nodesShown([LOOSE])
  await s.capture('made-domain')

  step('a dismissed Remove changes nothing')
  await d.remove(LOOSE, false)
  await d.shown(LOOSE)
  await d.stored(['Qzxv Alpha', 'Qzxv Beta', LOOSE])

  step('Remove of the shown Domain shows the first one left')
  await d.remove(LOOSE, true)
  await d.shown('Qzxv Alpha')
  await d.nodesShown(ALPHA)
  await d.stored(['Qzxv Alpha', 'Qzxv Beta'])

  step('Remove of another Domain keeps the shown one; Escape closes the dialog')
  await d.remove('Qzxv Beta', true)
  await d.shown('Qzxv Alpha')
  await d.stored(['Qzxv Alpha'])
  await page.keyboard.press('Escape')
  await d.dialog.waitFor({ state: 'detached' })

  step('Remove of the last Domain shows every node and takes the switcher away')
  await openDialog()
  await d.remove('Qzxv Alpha', true)
  await d.nodesShown(ALL)
  await switcher.waitFor({ state: 'detached' })
  await d.stored([])
  await page.reload()
  await d.nodesShown(ALL)
  expect((await switcher.count()) === 0, 'no switcher after a reload')
  await s.capture('no-domains')
}

async function phone(s, d) {
  const { page, step } = s
  const switcher = page.getByRole('banner').getByRole('button', { name: /^Domain: / })
  const openDialog = async () => {
    await switcher.tap()
    await page.getByRole('button', { name: 'Manage domains…' }).tap()
    await d.dialog.waitFor()
  }
  const fits = async () => {
    const b = await d.dialog.boundingBox()
    expect(b.x >= 0 && b.y >= 0 && b.x + b.width <= 412 && b.y + b.height <= 915, `the dialog fits the phone screen (got ${JSON.stringify(b)})`)
  }

  step('phone: arrange Alpha and Beta again; open the dialog from the top bar on Graph')
  await arrangeDomain(s, ALPHA)
  await arrangeDomain(s, BETA)
  await page.goto(`${run.WEB_URL}/#graph`)
  await d.nodesShown(ALPHA)
  await openDialog()
  await d.rows(['Qzxv Alpha (3)', 'Qzxv Beta (4)'])
  await fits()
  await s.capture('dialog')
  await d.button('Qzxv Beta', 'Show').tap()
  await d.shown('Qzxv Beta')
  await d.nodesShown(BETA)
  await d.dialog.getByRole('button', { name: 'Close' }).tap()
  await d.dialog.waitFor({ state: 'detached' })

  step(`tap "${LOOSE}" in All nodes and make it a Domain`)
  await switcher.tap()
  await page.getByRole('button', { name: `All nodes ${ALL.length} concepts`, exact: true }).tap()
  await d.nodesShown(ALL)
  await d.g.fitView()
  await d.g.settle()
  await d.g.tap({ term: LOOSE })
  await page.getByRole('button', { name: 'Close concept' }).waitFor()
  await openDialog()
  await d.dialog.getByRole('button', { name: `Make “${LOOSE}” a domain` }).tap()
  await d.shown(LOOSE)
  await d.nodesShown([LOOSE])
  await d.dialog.getByRole('button', { name: 'Close' }).tap()
  await d.dialog.waitFor({ state: 'detached' })
  await d.stored(['Qzxv Alpha', 'Qzxv Beta', LOOSE])

  step('open the dialog from the drawer on Read and remove every Domain')
  await page.getByRole('navigation', { name: 'Screens' }).getByRole('button', { name: /^Read/ }).tap()
  const drawer = page.getByRole('region', { name: 'Domain', exact: true })
  await drawer.getByRole('button', { name: `Domain: ${LOOSE}. Show domains` }).tap()
  await drawer.getByRole('button', { name: 'Manage domains…' }).tap()
  await d.dialog.waitFor()
  await fits()
  await d.remove(LOOSE, true)
  await d.shown('Qzxv Alpha')
  await d.remove('Qzxv Beta', true)
  await d.remove('Qzxv Alpha', true)
  await d.dialog.getByText('No domains yet.').waitFor()
  await s.capture('no-domains')
  await d.dialog.getByRole('button', { name: 'Close' }).tap()
  await drawer.getByRole('button', { name: 'Domain: All nodes. Show domains' }).waitFor()
  await d.stored([])
}

const ok = (await drive('domains-dialog-desktop', {}, desktop))
  && (await drive('domains-dialog-phone', { viewport: { width: 412, height: 915 }, hasTouch: true, isMobile: true }, phone))
console.log(ok ? 'RESULT pass' : 'RESULT fail')
process.exitCode = ok ? 0 : 1
