import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'

const PAUSE_MS = 1500
const ATTEMPTS = 6
const sleep = (ms: number) => new Promise((resolve) => { setTimeout(resolve, ms) })

const Pages = z.array(z.object({ title: z.string(), revision: z.number() }))
export type Page = z.infer<typeof Pages>[number]

export function readPages(file: string): Array<Page> {
  return Pages.parse(JSON.parse(fs.readFileSync(file, 'utf8')))
}

/** Saves each page's body HTML, as getArticle() stores it, to `<dir>/<revision>.html` unless it is there. */
export async function downloadPages(pages: Array<Page>, dir: string): Promise<void> {
  fs.mkdirSync(dir, { recursive: true })
  for (const { title, revision } of pages) {
    const file = path.join(dir, `${revision}.html`)
    if (fs.existsSync(file)) { continue }
    const doc = await fetchPage(`https://en.wikipedia.org/api/rest_v1/page/html/${encodeURIComponent(title)}/${revision}`)
    const body = /<body[^>]*>([\s\S]*)<\/body>/i.exec(doc)?.[1]
    if (!body) { throw new Error(`${title} revision ${revision} has no <body>`) }
    fs.writeFileSync(`${file}.part`, body)
    fs.renameSync(`${file}.part`, file)
    await sleep(PAUSE_MS)
  }
}

async function fetchPage(url: string): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    const res = await fetch(url, { headers: { 'User-Agent': 'extraction-test/0.1', Accept: 'text/html' } })
    if (res.ok) { return res.text() }
    const retry = res.status === 429 || res.status >= 500
    if (!retry || attempt === ATTEMPTS) { throw new Error(`Wikipedia returned ${res.status} for ${url}`) }
    const asked = Number(res.headers.get('retry-after')) || 0
    const seconds = Math.min(120, Math.max(asked, 5 * 2 ** (attempt - 1)))
    console.log(`Wikipedia returned ${res.status}. Trying again in ${seconds} s.`)
    await sleep(seconds * 1000)
  }
}
