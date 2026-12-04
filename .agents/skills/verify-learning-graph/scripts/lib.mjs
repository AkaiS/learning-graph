// Shared journey helpers: browser session bound to one verification run, plus evidence capture.
import fs from 'node:fs'
import path from 'node:path'
import { createRequire } from 'node:module'

const repo = path.resolve(import.meta.dirname, '../../../..')
const require = createRequire(path.join(repo, '.verify-runs/.tools/package.json'))
const { chromium } = require('playwright-core')

export function loadRun(runDir) {
  if (!runDir) { throw new Error('usage: node <journey>.mjs RUN_DIR') }
  const env = Object.fromEntries(
    fs.readFileSync(path.join(runDir, 'state/instance.env'), 'utf8').trim().split('\n').map((l) => l.split(/=(.*)/s).slice(0, 2)),
  )
  return { ...env, evidence: path.join(runDir, 'evidence') }
}

// pageOptions go to browser.newPage, e.g. a phone viewport with hasTouch and isMobile.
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
  return {
    page,
    step,
    // Screenshot + ARIA snapshot of the whole page, numbered in capture order.
    async capture(name) {
      const base = path.join(dir, `${String(++n).padStart(2, '0')}-${name}`)
      await page.screenshot({ path: `${base}.png` })
      fs.writeFileSync(`${base}.aria.yml`, await page.locator('body').ariaSnapshot())
      step(`captured ${path.relative(run.evidence, base)}.{png,aria.yml}`)
    },
    async api(route) {
      const res = await fetch(`${run.API_URL}${route}`)
      const body = await res.json()
      fs.writeFileSync(path.join(dir, `api${route.replaceAll('/', '_')}.json`), JSON.stringify(body, null, 2))
      return body
    },
    // Arranges a precondition through the API. Throws on a non-2xx answer.
    async arrange(method, route, body) {
      const res = await fetch(`${run.API_URL}${route}`, { method, headers: { 'content-type': 'application/json' }, body: body && JSON.stringify(body) })
      if (!res.ok) { throw new Error(`${method} ${route}: ${res.status} ${await res.text()}`) }
      return res.status === 204 ? null : res.json()
    },
    async close(ok) {
      log.push(ok ? 'RESULT pass' : 'RESULT fail')
      fs.writeFileSync(path.join(dir, 'journey.log'), log.join('\n') + '\n')
      await browser.close()
    },
  }
}

export function expect(cond, msg) {
  if (!cond) { throw new Error(`expectation failed: ${msg}`) }
}
