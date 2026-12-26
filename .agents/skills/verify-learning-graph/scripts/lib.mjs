import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const repo = path.resolve(import.meta.dirname, '../../../..')
const require = createRequire(path.join(repo, '.verify-runs/.tools/package.json'))
export const { chromium } = require('playwright-core')

export function loadRun(runDir) {
  if (!runDir) { throw new Error('usage: node <journey>.mjs RUN_DIR') }
  const env = Object.fromEntries(
    fs.readFileSync(path.join(runDir, 'state/instance.env'), 'utf8').trim().split('\n').map((l) => l.split(/=(.*)/s).slice(0, 2)),
  )
  return { ...env, evidence: path.join(runDir, 'evidence') }
}

export async function session(run, feature, pageOptions = {}) {
  const dir = path.join(run.evidence, feature)
  fs.mkdirSync(dir, { recursive: true })
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 }, ...pageOptions })
  const log = []
  page.on('console', (m) => m.type() === 'error' && log.push(`console.error: ${m.text()}`))
  page.on('pageerror', (e) => log.push(`pageerror: ${e.message}`))
  let n = 0
  const step = (msg) => { log.push(msg); console.log(msg) }
  const authHeaders = run.LG_CAPTURE_TOKEN ? { authorization: `Bearer ${run.LG_CAPTURE_TOKEN}` } : {}
  return {
    page,
    step,
    async capture(name) {
      const base = path.join(dir, `${String(++n).padStart(2, '0')}-${name}`)
      await page.screenshot({ path: `${base}.png` })
      fs.writeFileSync(`${base}.aria.yml`, await page.locator('body').ariaSnapshot())
      step(`captured ${path.relative(run.evidence, base)}.{png,aria.yml}`)
    },
    async api(route) {
      const res = await fetch(`${run.API_URL}${route}`, { headers: authHeaders })
      const body = await res.json()
      fs.writeFileSync(path.join(dir, `api${route.replaceAll('/', '_')}.json`), JSON.stringify(body, null, 2))
      return body
    },
    async arrange(method, route, body) {
      const res = await fetch(`${run.API_URL}${route}`, { method, headers: { ...authHeaders, 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
      if (!res.ok) { throw new Error(`${method} ${route}: ${res.status} ${await res.text()}`) }
      return res.status === 204 ? null : res.json()
    },
    assertViewportLocked: (selectors) => assertViewportLocked(page, selectors),
    async close(ok) {
      log.push(ok ? 'RESULT pass' : 'RESULT fail')
      fs.writeFileSync(path.join(dir, 'journey.log'), log.join('\n') + '\n')
      await browser.close()
    },
  }
}

// Desktop: Sources, Tutor and Practice are items of the reader bar's Menu.
export async function openMenuItem(page, name) {
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await page.getByRole('menuitem', { name: new RegExp(`^${name}`) }).click()
}

// Opens the ⋯ menu at the title and returns the item whose name starts with `name`.
export async function articleOption(page, name) {
  await page.getByRole('button', { name: 'Article options', exact: true }).click()
  const item = page.getByRole('menuitem', { name: new RegExp(`^${name}`) })
  await item.waitFor()
  return item
}

export async function waitForPracticeCount(page, count) {
  await page.getByRole('button', { name: 'Menu', exact: true }).click()
  await page.getByRole('menuitem', { name: `Practice ${count}`, exact: true }).waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('menu').waitFor({ state: 'detached' })
}

export function expect(cond, msg) {
  if (!cond) { throw new Error(`expectation failed: ${msg}`) }
}

// The page fits the viewport without scrolling, and each selector's first match is visible,
// has a size, and lies inside the viewport (1px tolerance for subpixel layout).
export async function assertViewportLocked(page, selectors = []) {
  const report = await page.evaluate((sels) => {
    const vw = window.innerWidth
    const vh = window.innerHeight
    const doc = document.documentElement
    const problems = []
    if (doc.scrollHeight > vh) { problems.push(`document scrollHeight ${doc.scrollHeight} > innerHeight ${vh}`) }
    if (doc.scrollWidth > vw) { problems.push(`document scrollWidth ${doc.scrollWidth} > innerWidth ${vw}`) }
    for (const sel of sels) {
      const el = document.querySelector(sel)
      if (!el) { problems.push(`${sel}: not found`); continue }
      const r = el.getBoundingClientRect()
      const style = getComputedStyle(el)
      const rect = `rect x=${r.left} y=${r.top} w=${r.width} h=${r.height} (right=${r.right} bottom=${r.bottom})`
      if (style.display === 'none' || style.visibility === 'hidden' || Number(style.opacity) === 0) {
        problems.push(`${sel}: not visible (display=${style.display} visibility=${style.visibility} opacity=${style.opacity})`)
      }
      if (r.width <= 0 || r.height <= 0) { problems.push(`${sel}: empty size, ${rect}`) }
      if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1) {
        problems.push(`${sel}: outside viewport, ${rect}`)
      }
    }
    return { vw, vh, problems }
  }, selectors)
  if (report.problems.length > 0) {
    throw new Error(`viewport not locked at ${report.vw}x${report.vh}:\n  ${report.problems.join('\n  ')}`)
  }
}
