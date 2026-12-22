// Writes the text the note verification agent can read from each page, using the app's own
// database, block index and prompt printer. compare.ts runs this file once per version of the app.
// Usage: LG_DB_PATH=<empty db> tsx scripts/extraction/print.ts <pages.json> <html dir> <out dir>
import fs from 'node:fs'
import path from 'node:path'
import { db } from '../../server/db.ts'
import { renderSource } from '../../server/judge.ts'
import { articles } from '../../server/schema.ts'
import { ensureWikipediaIndexed, sectionWindow } from '../../server/sourceIndex.ts'
import { readPages } from './pages.ts'

const [pagesFile, htmlDir, outDir] = process.argv.slice(2)
if (!process.env.LG_DB_PATH) { throw new Error('Set LG_DB_PATH to a temporary file, so this never writes to the real database') }

for (const { title, revision } of readPages(pagesFile)) {
  const html = fs.readFileSync(path.join(htmlDir, `${revision}.html`), 'utf8')
  db.insert(articles).values({ title, html, revision, canonicalUrl: '', fetchedAt: '' }).run()
  const docId = await ensureWikipediaIndexed(title)
  const whole = docId && sectionWindow(docId, { queries: [], sectionBudgetChars: Number.MAX_SAFE_INTEGER })
  if (!whole) { throw new Error(`The app indexed nothing for ${title}`) }
  fs.writeFileSync(path.join(outDir, `${revision}.txt`), `${renderSource(whole)}\n`)
}
