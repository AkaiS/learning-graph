// Web Source journeys: a fixture blog article on 127.0.0.1, and a stand-in for the note judge.
// The API only fetches the fixture when the instance runs with LG_ALLOW_LOCAL_FETCH=1.
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import http from 'node:http'
import path from 'node:path'

export const ARTICLE_TITLE = 'Harness Engineering'
export const ARTICLE_PATH = '/posts/harness-engineering'
// A second article with the same body under another title and path, for journeys that need two Web Sources.
export const SECOND_ARTICLE_TITLE = 'Golden Set Upkeep'
export const SECOND_ARTICLE_PATH = '/posts/golden-set-upkeep'

// Each quote is one sentence of one paragraph below. The judge stub cites them verbatim.
export const QUOTES = [
  'A harness is the code that runs the model, feeds it context, and checks what it produced.',
  'Every failure the harness catches early is a failure the user never has to report.',
]

export const ARTICLE_BODY = `
<article>
  <h1>${ARTICLE_TITLE}</h1>
  <p class="byline">By Verify Fixture · 12 December 2026</p>
  <p>Teams that ship language model features learn quickly that the model is only one part of the system. ${QUOTES[0]} When the harness is weak, every change to a prompt becomes a gamble, because nobody can say whether the output got better or worse.</p>
  <h2>Why the harness matters</h2>
  <p>A good harness turns vague impressions into numbers that a team can argue about. It records which inputs were used, which version of the prompt ran, and which checks passed. Those records let an engineer compare two runs on the same data instead of comparing two memories of a demo.</p>
  <p>${QUOTES[1]} That is the main reason to invest in it before the product has many users: the cost of a missed regression grows with every person who depends on the feature.</p>
  <h2>What to build first</h2>
  <p>Start with a small golden set of real inputs and the outputs a careful person would accept. Add a runner that replays the golden set against the current prompt and reports the pass rate. Only then add dashboards, because a dashboard over unreliable checks only makes unreliable numbers look official.</p>
  <ul>
    <li>Version the golden set, and re-baseline the current prompt whenever it changes.</li>
    <li>Log every run with its hypothesis, so a later reader knows why it happened.</li>
  </ul>
  <h2>Keeping it honest</h2>
  <p>A harness is only useful while people trust it. Review a sample of its verdicts by hand every week, and fix the checks that disagree with careful human judgment. A check that is wrong in a consistent direction is easier to fix than one that is wrong at random.</p>
</article>`

export function articleHtml(body = ARTICLE_BODY, title = ARTICLE_TITLE) {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${title}</title>
<meta property="og:site_name" content="Fixture Blog"></head>
<body>
<header><nav><a href="/">Fixture Blog</a> · <a href="/about">About</a></nav></header>
<main>${body}</main>
<footer><p>© 2026 Fixture Blog</p></footer>
</body></html>`
}

/** Serves the fixture articles on 127.0.0.1 at a free port. `url` is the first article's URL, `secondUrl` the second's. */
export async function startFixture(run) {
  if (run.LG_ALLOW_LOCAL_FETCH !== '1') {
    throw new Error('the API cannot fetch 127.0.0.1: launch this run with LG_ALLOW_LOCAL_FETCH=1 scripts/launch.sh')
  }
  const server = http.createServer((req, res) => {
    const reqPath = req.url?.split('?')[0]
    if (reqPath === ARTICLE_PATH) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(articleHtml())
    } else if (reqPath === SECOND_ARTICLE_PATH) {
      res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' })
      res.end(articleHtml(ARTICLE_BODY.replace(`<h1>${ARTICLE_TITLE}</h1>`, `<h1>${SECOND_ARTICLE_TITLE}</h1>`), SECOND_ARTICLE_TITLE))
    } else {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('not found')
    }
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    url: `http://127.0.0.1:${port}${ARTICLE_PATH}`,
    secondUrl: `http://127.0.0.1:${port}${SECOND_ARTICLE_PATH}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  }
}

export function sqlite(run, query) {
  return execFileSync('sqlite3', ['-json', path.join(run.RUN_DIR, 'state/learning-graph.db'), query], { encoding: 'utf8' }).trim()
}

export function sqliteRows(run, query) {
  const out = sqlite(run, query)
  return out ? JSON.parse(out) : []
}

const sq = (value) => `'${String(value).replaceAll("'", "''")}'`
const textOf = (html) => html.replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim()

/** The `lgp-<n>` paragraph of the captured copy that contains `quote`, and its section heading. */
function locate(html, quote) {
  // As server/articleText.ts sectionTitle: the nearest h2–h6, else 'Introduction'.
  let section = 'Introduction'
  for (const m of html.matchAll(/<h[2-6][^>]*>([\s\S]*?)<\/h[2-6]>|<(p|li)\b[^>]*\bid="(lgp-\d+)"[^>]*>([\s\S]*?)<\/\2>/g)) {
    if (m[1] !== undefined) { section = textOf(m[1]); continue }
    if (textOf(m[4]).includes(quote)) { return { paragraphId: m[3], sectionTitle: section } }
  }
  throw new Error(`quote not found in the captured copy: ${quote}`)
}

/**
 * Replaces POST /api/notes/:id/judge for every page in `context`, so no journey calls Claude.
 * For a Note on a Web Source it writes a `stub.verdict` judgments row citing `stub.quotes` in that Web Source
 * (the same row the real judge writes) and answers with that Judgment. A Note with no Web Source gets a
 * `not_addressed` row that cites nothing. Set `stub.quotes` and `stub.verdict` before the save.
 */
export async function stubNoteJudge(context, run, step) {
  const stub = { quotes: [QUOTES[0]], verdict: 'correct', calls: 0 }
  await context.route('**/api/notes/*/judge', async (route) => {
    const noteId = new URL(route.request().url()).pathname.split('/').at(-2)
    const [note] = sqliteRows(run, `select text, web_source_id from notes where id = ${sq(noteId)}`)
    if (!note) { return route.fulfill({ status: 404, json: { error: 'stub: note not found' } }) }
    // A Note on a Concept Node with no Web Source and no article: the real judge has nothing to cite and answers 502.
    const [source] = note.web_source_id
      ? sqliteRows(run, `select title, html, content_hash from web_sources where id = ${sq(note.web_source_id)}`)
      : []
    const verdict = source ? stub.verdict : 'not_addressed'
    const sourcePassages = source
      ? stub.quotes.map((quote) => ({ articleTitle: source.title, ...locate(source.html, quote), quote, webSourceId: note.web_source_id }))
      : []
    const judgment = { id: randomUUID(), verdict, sourcePassages, claim: note.text, createdAt: new Date().toISOString() }
    const sources = source ? [{ title: source.title, revision: null, webSourceId: note.web_source_id, contentHash: source.content_hash }] : []
    sqlite(
      run,
      `insert into judgments (id, target_kind, target_id, claim, verdict, source_passages, sources, model, created_at) values (${[
        judgment.id, 'note', noteId, note.text, verdict, JSON.stringify(sourcePassages), JSON.stringify(sources), 'verify-stub', judgment.createdAt,
      ].map(sq).join(', ')})`,
    )
    stub.calls++
    step(`judge stub: note ${noteId} ${verdict}, cites ${sourcePassages.map((p) => p.paragraphId).join(', ') || 'nothing'}`)
    return route.fulfill({ json: judgment })
  })
  return stub
}
