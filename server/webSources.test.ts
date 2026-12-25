import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { count, eq } from 'drizzle-orm'
import { z } from 'zod/mini'
import { Article, MatchingArticle, NodeEntry, VerifiedPassage, WebSourceCapture, WebSourcePreview, WebSourceSummary } from '../shared/types.ts'
import type { CoursePlace, SourcePassage, Verdict } from '../shared/types.ts'

process.env.LG_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lg-web-sources-')), 'test.db')
const { db } = await import('./db.ts')
const { judgments, noteNodes, nodes, notes, webSources } = await import('./schema.ts')
const { noteRoutes, noteJudgeInput } = await import('./noteRoutes.ts')
const { webSourceRoutes } = await import('./webSourceRoutes.ts')
const ws = await import('./webSources.ts')
const { listSources } = await import('./conceptSources.ts')
const { nodeArticle, resolveNodeArticles } = await import('./sources.ts')
const { locatePassage } = await import('./judge.ts')
const { Hono } = await import('hono')

const app = new Hono().basePath('/api')
app.route('/', noteRoutes)
app.route('/', webSourceRoutes)

const Lookup = z.object({ source: z.nullable(WebSourceSummary) })
const ErrorBody = z.object({ error: z.string(), noteCount: z.optional(z.number()), wikipediaTitle: z.optional(z.nullable(z.string())) })
const Entries = z.array(NodeEntry)

const at = '2026-01-01T00:00:00.000Z'
const long = (s: string) => `${s} `.repeat(6).trim()
const page = (topic: string) => `<html><head><title>${topic} | Blog</title></head><body><article><h1>${topic}</h1>
<p>${long(`${topic} is the subject of this long and careful blog post about distributed systems.`)}</p>
<h2>Details</h2><p>${long(`The details of ${topic} matter when servers fail and messages are lost.`)}</p></article></body></html>`

function send(method: string, route: string, body?: unknown): Promise<Response> {
  return Promise.resolve(
    app.request(`http://127.0.0.1/api${route}`, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  )
}

const status = async (method: string, route: string, body?: unknown) => (await send(method, route, body)).status

async function call<T>(schema: z.ZodMiniType<T>, method: string, route: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await send(method, route, body)
  return { status: res.status, body: schema.parse(await res.json()) }
}

function node(id: string, extra: Partial<typeof nodes.$inferInsert> = {}) {
  db.insert(nodes).values({ id, term: id, x: 0, y: 0, createdAt: at, autoResolveWikipedia: false, ...extra }).run()
}

function judged(noteId: string, verdict: Verdict, sourcePassages: Array<SourcePassage>, createdAt = at) {
  db.insert(judgments)
    .values({ id: `j-${noteId}-${createdAt}`, targetKind: 'note', targetId: noteId, claim: 'c', verdict, sourcePassages, sources: [], model: 'm', createdAt })
    .run()
}

function noteOn(nodeId: string, id: string, webSourceId: string | null, createdAt: string) {
  db.insert(notes).values({ id, webSourceId, text: id, createdAt }).run()
  db.insert(noteNodes).values({ noteId: id, nodeId, linkedAt: createdAt }).run()
}

const rowCount = (table: typeof webSources | typeof notes | typeof noteNodes) => db.select({ n: count() }).from(table).get()?.n ?? 0
const storedNote = (id: string) => db.select().from(notes).where(eq(notes.id, id)).get()
const storedNode = (id: string) => db.select().from(nodes).where(eq(nodes.id, id)).get()

function fakeFetcher() {
  const calls: Array<string> = []
  return {
    calls,
    deps: {
      fetchPage: async (url: string) => {
        calls.push(url)
        return { url, html: page('Paxos') }
      },
    },
  }
}

async function saved(url: string, topic = 'Raft') {
  return (await call(WebSourceCapture, 'POST', '/web-sources', { url, html: page(topic) })).body.source.id
}

await test('I7: lookup and preview write nothing to SQLite, and capture reuses the preview', async () => {
  ws.clearPreviewCache()
  const fetcher = fakeFetcher()
  const url = 'https://blog.example.com/paxos?utm_source=hn'
  assert.deepEqual((await call(Lookup, 'POST', '/web-sources/lookup', { url })).body, { source: null })
  assert.equal(rowCount(webSources), 0)

  const preview = await ws.previewWebSource({ url }, fetcher.deps)
  const again = await ws.previewWebSource({ url: 'https://blog.example.com/paxos#intro' }, fetcher.deps)
  assert.equal(again.previewId, preview.previewId)
  assert.equal(fetcher.calls.length, 1, 'the second preview of the same URL key comes from memory')
  assert.match(preview.html, /id="lgp-1"/)
  assert.equal(rowCount(webSources), 0)

  const captured = await ws.captureWebSource({ url, previewId: preview.previewId }, fetcher.deps)
  assert.equal(fetcher.calls.length, 1, 'saving a preview does not fetch the page again')
  assert.equal(captured.created, true)
  assert.equal(captured.source.captureMethod, 'server_fetch')
  assert.equal(rowCount(webSources), 1)
  const found = (await call(Lookup, 'POST', '/web-sources/lookup', { url: 'https://BLOG.example.com/paxos/' })).body.source
  assert.equal(found?.id, captured.source.id)
})

await test('I6 and I5: one Web Source per URL key, and its html is frozen once it has a Note', async () => {
  const url = 'https://blog.example.com/raft'
  const first = await call(WebSourceCapture, 'POST', '/web-sources', { url, html: page('Raft') })
  assert.equal(first.status, 201)
  assert.equal(first.body.created, true)
  const id = first.body.source.id

  const recapture = await call(WebSourceCapture, 'POST', '/web-sources', { url: `${url}?fbclid=abc#top`, html: page('Raft v2') })
  assert.equal(recapture.status, 200)
  assert.equal(recapture.body.source.id, id)
  assert.equal(recapture.body.pageChanged, true)
  assert.match(ws.getWebSource(id)?.html ?? '', /Raft v2/, 'a Web Source with no Notes takes the newer page')

  assert.equal(await status('POST', '/notes', { text: 'Raft elects one leader per term.', webSourceId: id }), 201)
  const frozen = await call(WebSourceCapture, 'POST', '/web-sources', { url, html: page('Raft v3') })
  assert.equal(frozen.body.pageChanged, true)
  assert.doesNotMatch(ws.getWebSource(id)?.html ?? '', /Raft v3/, 'Source Passages keep pointing at the saved paragraphs')

  const article = (await call(Article, 'GET', `/web-sources/${id}`)).body
  assert.equal(article.webSourceId, id)
  assert.equal(article.revision, null)
  assert.equal(article.canonicalUrl, url)
})

await test('a captured page is also a Source, and a new capture renames both', async () => {
  const url = 'https://blog.test/renamed-page'
  const { body } = await call(WebSourceCapture, 'POST', '/web-sources', { url, html: page('Clocks'), title: 'Clocks' })
  const savedAs = () => listSources().filter((s) => s.kind === 'web' && s.webSourceId === body.source.id).map((s) => s.title)
  assert.deepEqual(savedAs(), [body.source.title])

  const again = await call(WebSourceCapture, 'POST', '/web-sources', { url, html: page('Vector clocks'), title: 'Vector clocks' })
  assert.notEqual(again.body.source.title, body.source.title)
  assert.deepEqual(savedAs(), [again.body.source.title])
})

await test('a Wikipedia URL or a bad URL is refused with 400', async () => {
  const wiki = await call(ErrorBody, 'POST', '/web-sources', { url: 'https://en.wikipedia.org/wiki/Raft_(algorithm)' })
  assert.equal(wiki.status, 400)
  assert.equal(wiki.body.wikipediaTitle, 'Raft (algorithm)')
  assert.equal(await status('POST', '/web-sources/preview', { url: 'javascript:alert(1)' }), 400)
  assert.equal(await status('POST', '/web-sources/lookup', {}), 400)
})

await test('I1: a Note needs a Web Source or at least one Concept Node', async () => {
  const sourceId = await saved('https://blog.example.com/i1')
  node('i1')
  assert.equal(await status('POST', '/notes', { text: 'floating' }), 400)
  assert.equal(await status('POST', '/notes', { text: 'floating', nodeIds: [] }), 400)
  assert.equal(await status('POST', '/notes', { text: 'x', webSourceId: 'nope' }), 404)
  assert.equal(await status('POST', '/notes', { text: 'x', nodeIds: ['nope'] }), 404)
  assert.equal(await status('POST', '/notes', { text: 'x', nodeIds: 'i1' }), 400)
  const before = rowCount(notes)

  const unlinked = await call(NodeEntry, 'POST', '/notes', { text: 'An Unlinked Note.', webSourceId: sourceId })
  assert.equal(unlinked.status, 201)
  assert.deepEqual([unlinked.body.nodeId, unlinked.body.nodeIds, unlinked.body.webSource?.id], [null, [], sourceId])

  const plain = await call(NodeEntry, 'POST', '/notes', { text: 'A plain note.', nodeIds: ['i1', 'i1'] })
  assert.deepEqual([plain.body.nodeId, plain.body.nodeIds, plain.body.webSource], ['i1', ['i1'], null])
  assert.equal(rowCount(notes), before + 2)

  const onNode = await call(NodeEntry, 'POST', '/nodes/i1/notes', { text: 'Written on the concept.' })
  assert.equal(onNode.status, 201)
  assert.deepEqual(onNode.body.nodeIds, ['i1'])
  assert.equal(await status('POST', '/nodes/missing/notes', { text: 'x' }), 404)
})

await test('one Note links to many Concept Nodes, idempotently, and lists under each', async () => {
  const sourceId = await saved('https://blog.example.com/mn')
  node('mn-a')
  node('mn-b')
  const note = (await call(NodeEntry, 'POST', '/notes', { text: 'Shared idea.', webSourceId: sourceId, nodeIds: ['mn-a'] })).body

  const linked = (await call(NodeEntry, 'PUT', `/notes/${note.id}/nodes/mn-b`)).body
  assert.deepEqual(linked.nodeIds, ['mn-a', 'mn-b'])
  assert.equal(linked.nodeId, 'mn-a')
  assert.deepEqual((await call(NodeEntry, 'PUT', `/notes/${note.id}/nodes/mn-b`)).body.nodeIds, ['mn-a', 'mn-b'])
  assert.equal(db.select({ n: count() }).from(noteNodes).where(eq(noteNodes.noteId, note.id)).get()?.n, 2)
  assert.equal(await status('PUT', `/notes/${note.id}/nodes/missing`), 404)
  assert.equal(await status('PUT', '/notes/missing/nodes/mn-a'), 404)

  for (const id of ['mn-a', 'mn-b']) {
    const listed = (await call(Entries, 'GET', `/nodes/${id}/notes`)).body
    assert.deepEqual(listed.map((e) => e.id), [note.id])
  }
  assert.deepEqual((await call(Entries, 'GET', `/web-sources/${sourceId}/notes`)).body.map((e) => e.id), [note.id])
})

await test('I3: unlinking never strands a Note with no Web Source and no Concept Node', async () => {
  const sourceId = await saved('https://blog.example.com/i3')
  node('i3-a', { lastUnderstandingCheck: { totalCore: 2, coveredCount: 1, gaps: [] } })
  node('i3-b')
  const plain = (await call(NodeEntry, 'POST', '/notes', { text: 'Plain.', nodeIds: ['i3-a', 'i3-b'] })).body
  const web = (await call(NodeEntry, 'POST', '/notes', { text: 'Web.', webSourceId: sourceId, nodeIds: ['i3-a'] })).body

  assert.deepEqual((await call(NodeEntry, 'DELETE', `/notes/${plain.id}/nodes/i3-a`)).body.nodeIds, ['i3-b'])
  assert.equal(await status('DELETE', `/notes/${plain.id}/nodes/i3-b`), 400)
  assert.deepEqual((await call(NodeEntry, 'DELETE', `/notes/${plain.id}/nodes/i3-a`)).body.nodeIds, ['i3-b'], 'unlinking twice is a no-op')
  assert.equal(await status('PATCH', `/notes/${plain.id}`, { nodeIds: [] }), 400)

  const unlinked = await call(NodeEntry, 'DELETE', `/notes/${web.id}/nodes/i3-a`)
  assert.equal(unlinked.status, 200)
  assert.deepEqual([unlinked.body.nodeId, unlinked.body.nodeIds], [null, []])
  assert.equal(storedNode('i3-a')?.lastUnderstandingCheck, null, 'no Note left, so the last check is stale')

  const relinked = (await call(NodeEntry, 'PATCH', `/notes/${web.id}`, { nodeIds: ['i3-b', 'i3-a'] })).body
  assert.deepEqual(new Set(relinked.nodeIds), new Set(['i3-a', 'i3-b']))
  assert.deepEqual((await call(NodeEntry, 'PATCH', `/notes/${web.id}`, { nodeIds: [] })).body.nodeIds, [])
  assert.equal(await status('PATCH', `/notes/${web.id}`, { nodeIds: ['missing'] }), 404)
})

await test('I4: a Note’s text cannot be edited', async () => {
  node('i4')
  const note = (await call(NodeEntry, 'POST', '/notes', { text: 'Original.', nodeIds: ['i4'] })).body
  assert.equal(await status('PATCH', `/notes/${note.id}`, { text: 'Rewritten.' }), 400)
  assert.equal(storedNote(note.id)?.text, 'Original.')
})

await test('deleting a Note removes its links and judgments', async () => {
  node('del')
  const note = (await call(NodeEntry, 'POST', '/notes', { text: 'Gone soon.', nodeIds: ['del'] })).body
  judged(note.id, 'correct', [])
  assert.equal(await status('DELETE', `/notes/${note.id}`), 204)
  assert.equal(db.select().from(noteNodes).where(eq(noteNodes.noteId, note.id)).all().length, 0)
  assert.equal(db.select().from(judgments).where(eq(judgments.targetId, note.id)).all().length, 0)
})

await test('I9: a Web Source with Notes is deleted only with ?withNotes=1, taking its Notes and judgments', async () => {
  const sourceId = await saved('https://blog.example.com/i9')
  node('i9', { lastUnderstandingCheck: { totalCore: 1, coveredCount: 0, gaps: [] } })
  const note = (await call(NodeEntry, 'POST', '/notes', { text: 'On i9.', webSourceId: sourceId, nodeIds: ['i9'] })).body
  judged(note.id, 'correct', [])

  const refused = await call(ErrorBody, 'DELETE', `/web-sources/${sourceId}`)
  assert.equal(refused.status, 409)
  assert.equal(refused.body.noteCount, 1)
  assert.throws(() => db.delete(webSources).where(eq(webSources.id, sourceId)).run(), /FOREIGN KEY/, 'ON DELETE RESTRICT backs the route')

  assert.equal(await status('DELETE', `/web-sources/${sourceId}?withNotes=1`), 204)
  assert.equal(db.select().from(webSources).where(eq(webSources.id, sourceId)).get(), undefined)
  assert.equal(storedNote(note.id), undefined)
  assert.equal(db.select().from(judgments).where(eq(judgments.targetId, note.id)).all().length, 0)
  assert.equal(storedNode('i9')?.lastUnderstandingCheck, null)
  assert.equal(await status('DELETE', `/web-sources/${sourceId}`), 404)

  const empty = await saved('https://blog.example.com/i9-empty')
  assert.equal(await status('DELETE', `/web-sources/${empty}`), 204)
})

await test('I10: stored Web Source paragraphs are numbered lgp-<n> and unique', async () => {
  const sourceId = await saved('https://blog.example.com/i10')
  const html = db.select().from(webSources).where(eq(webSources.id, sourceId)).get()?.html ?? ''
  const ids = [...html.matchAll(/id="([^"]+)"/g)].map((m) => m[1])
  assert.ok(ids.length > 0 && ids.every((id) => /^lgp-\d+$/.test(id)))
  assert.equal(new Set(ids).size, ids.length)
})

await test('a Web Source Note is judged only against its Web Source, and its passages carry the Web Source id', async () => {
  const sourceId = await saved('https://blog.example.com/judge', 'Gossip')
  node('judge-node', { term: 'Gossip protocol', articleTitle: 'Gossip protocol', autoResolveWikipedia: true })
  const created = (await call(NodeEntry, 'POST', '/notes', { text: 'Gossip spreads.', webSourceId: sourceId })).body
  db.insert(noteNodes).values({ noteId: created.id, nodeId: 'judge-node', linkedAt: at }).run()
  const note = storedNote(created.id)
  assert.ok(note)

  const input = await noteJudgeInput(note)
  assert.ok(!('error' in input))
  assert.deepEqual(input.sources.map((s) => [s.webSourceId, s.revision]), [[sourceId, null]], 'never the linked node’s Wikipedia article')
  assert.equal(
    input.context,
    'The statement is the learner\'s note about the concept "Gossip protocol", written while reading the web article "Gossip | Blog".',
  )
  const paragraph = input.sources[0].paragraphs[0]
  const passage = locatePassage(paragraph.id, paragraph.text.slice(0, 40), input.sources)
  assert.equal(passage?.webSourceId, sourceId)
  assert.match(passage?.paragraphId ?? '', /^lgp-\d+$/)

  node('plain-node', { term: 'Plain concept' })
  const plain = storedNote((await call(NodeEntry, 'POST', '/notes', { text: 'Plain.', nodeIds: ['plain-node'] })).body.id)
  assert.ok(plain)
  const plainInput = await noteJudgeInput(plain)
  assert.ok(!('error' in plainInput))
  assert.equal(plainInput.context, 'The statement is the learner\'s note about the concept "Plain concept".')
  assert.deepEqual(plainInput.sources, [], 'a learner-named concept has no article to judge against')
})

await test('autoResolveWikipedia false keeps a learner-named Concept Node off Wikipedia search', async () => {
  const realFetch = globalThis.fetch
  let searches = 0
  globalThis.fetch = async () => {
    searches += 1
    throw new Error('network is off in this test')
  }
  try {
    node('named', { term: 'My own idea' })
    const named = storedNode('named')
    assert.ok(named)
    assert.equal(await nodeArticle(named), null)
    await resolveNodeArticles([named])
    assert.equal(searches, 0)
    assert.equal(storedNode('named')?.articleTitle, null)

    node('auto', { term: 'Auto idea', autoResolveWikipedia: true })
    const auto = storedNode('auto')
    assert.ok(auto)
    await resolveNodeArticles([auto])
    assert.equal(searches, 1, 'an ordinary Concept Node still looks itself up')
  } finally {
    globalThis.fetch = realFetch
  }
})

await test('matchingArticles ranks the Wikipedia articles and Web Sources a node’s Notes were written on', async () => {
  node('match', { articleTitle: 'Raft_(algorithm)' })
  const ws1 = await saved('https://blog.example.com/match-1', 'Leader election')
  const ws2 = await saved('https://blog.example.com/match-2', 'Log replication')
  const wiki: SourcePassage = { articleTitle: 'Raft (algorithm)', sectionTitle: 'Basics', paragraphId: 'mwAB', quote: 'Raft is a consensus algorithm.' }
  const web = (quote: string): SourcePassage => ({ articleTitle: 'Leader election | Blog', sectionTitle: 'Introduction', paragraphId: 'lgp-1', quote, webSourceId: ws1 })
  noteOn('match', 'p1', null, '2026-02-01T00:00:00.000Z')
  noteOn('match', 'p2', null, '2026-02-02T00:00:00.000Z')
  noteOn('match', 'w1', ws1, '2026-02-03T00:00:00.000Z')
  noteOn('match', 'w2', ws1, '2026-02-04T00:00:00.000Z')
  noteOn('match', 'w3', ws2, '2026-02-05T00:00:00.000Z')
  judged('p1', 'correct', [wiki])
  judged('w1', 'correct', [web('first verified')])
  judged('w2', 'incorrect', [web('stale')], '2026-02-04T00:00:00.000Z')
  judged('w2', 'correct', [web('second verified')], '2026-02-06T00:00:00.000Z')

  const rows = (await call(z.array(MatchingArticle), 'GET', '/nodes/match/articles')).body
  assert.deepEqual(
    rows.map((r) => [r.kind, r.webSourceId ?? r.title, r.noteCount, r.verifiedNoteCount]),
    [
      ['web', ws1, 2, 2],
      ['wikipedia', 'Raft (algorithm)', 2, 1],
      ['web', ws2, 1, 0],
    ],
  )
  assert.equal(rows[0].firstVerifiedPassage?.quote, 'first verified')
  assert.equal(rows[1].firstVerifiedPassage?.paragraphId, 'mwAB')
  assert.equal(rows[2].firstVerifiedPassage, null)
  assert.deepEqual((await call(z.array(MatchingArticle), 'GET', '/nodes/missing/articles')).body, [])

  const Passages = z.array(VerifiedPassage)
  const verified = (await call(Passages, 'GET', `/verified-passages?webSource=${ws1}`)).body
  assert.deepEqual(verified.map((v) => [v.noteId, v.sourcePassage.quote, v.nodeIds]), [
    ['w1', 'first verified', ['match']],
    ['w2', 'second verified', ['match']],
  ])
  const onWikipedia = (await call(Passages, 'GET', '/verified-passages?article=Raft_(algorithm)&nodeId=match')).body
  assert.deepEqual(onWikipedia.map((v) => v.noteId), ['p1'])
  node('other')
  assert.deepEqual((await call(Passages, 'GET', `/verified-passages?webSource=${ws1}&nodeId=other`)).body, [])
  assert.deepEqual((await call(Passages, 'GET', '/verified-passages')).body, [])
})

await test('listWebSources searches titles and counts Notes', async () => {
  const listed = (await call(z.array(WebSourceSummary), 'GET', '/web-sources?q=Leader%20election')).body
  assert.deepEqual(listed.map((s) => [s.title, s.noteCount]), [['Leader election', 2]])
  assert.ok((await call(z.array(WebSourceSummary), 'GET', '/web-sources')).body.length >= 5)
})

async function searchedTitles(q: string) {
  return (await call(z.array(WebSourceSummary), 'GET', `/web-sources?q=${encodeURIComponent(q)}`)).body.map((s) => s.title.replace(' | Blog', ''))
}

await test('listWebSources treats underscore, percent, and backslash in the search as literal characters', async () => {
  for (const [slug, topic] of [['us', 'Snake_case'], ['ux', 'SnakeXcase'], ['pct', '100% uptime'], ['pct0', '1000 uptime'], ['bs', String.raw`Back\slash`], ['bx', 'BackXslash']]) {
    await saved(`https://like.example.com/${slug}`, topic)
  }
  assert.deepEqual(await searchedTitles('Snake_case'), ['Snake_case'])
  assert.deepEqual(await searchedTitles('100%'), ['100% uptime'])
  assert.deepEqual(await searchedTitles(String.raw`Back\slash`), [String.raw`Back\slash`])
})

function redirectingFetcher(finalUrl: string, topic = 'Paxos') {
  const calls: Array<string> = []
  return {
    calls,
    deps: {
      fetchPage: async (url: string) => {
        calls.push(url)
        return { url: finalUrl, html: page(topic) }
      },
    },
  }
}

await test('a fetched page is keyed and stored by the URL it redirected to', async () => {
  ws.clearPreviewCache()
  const before = rowCount(webSources)
  const toWiki = redirectingFetcher('https://en.wikipedia.org/wiki/Paxos_(computer_science)')
  await assert.rejects(ws.captureWebSource({ url: 'https://short.example/wiki' }, toWiki.deps), {
    message: 'Open Wikipedia articles in the Wikipedia reader',
    wikipediaTitle: 'Paxos (computer science)',
  })
  await assert.rejects(ws.previewWebSource({ url: 'https://short.example/wiki' }, toWiki.deps), ws.WebSourceInputError)
  assert.equal(rowCount(webSources), before)

  const finalId = await saved('https://blog.example.com/final-target', 'Final')
  const toSaved = redirectingFetcher('https://blog.example.com/final-target?utm_source=x')
  const deduped = await ws.captureWebSource({ url: 'https://short.example/final' }, toSaved.deps)
  assert.deepEqual([deduped.created, deduped.source.id], [false, finalId])
  const preview = await ws.previewWebSource({ url: 'https://short.example/final2' }, toSaved.deps)
  assert.equal(preview.url, 'https://blog.example.com/final-target?utm_source=x')
  assert.equal((await ws.captureWebSource({ url: 'https://short.example/final2', previewId: preview.previewId }, toSaved.deps)).source.id, finalId)
  assert.equal(rowCount(webSources), before + 1)
})

await test('URL credentials never reach web_sources.url or preview.url', async () => {
  ws.clearPreviewCache()
  const pasted = await call(WebSourceCapture, 'POST', '/web-sources', { url: 'https://user:secret@blog.example.com/creds', html: page('Creds') })
  assert.equal(pasted.body.source.url, 'https://blog.example.com/creds')
  assert.equal(db.select().from(webSources).where(eq(webSources.id, pasted.body.source.id)).get()?.url, 'https://blog.example.com/creds')

  const fetcher = redirectingFetcher('https://user:secret@blog.example.com/creds-fetched')
  const preview = await ws.previewWebSource({ url: 'https://user:secret@blog.example.com/creds-fetched' }, fetcher.deps)
  assert.equal(preview.url, 'https://blog.example.com/creds-fetched')
  const saved2 = await ws.captureWebSource({ url: 'https://blog.example.com/creds-fetched', previewId: preview.previewId }, fetcher.deps)
  assert.equal(saved2.source.url, 'https://blog.example.com/creds-fetched')
})

await test('saving an expired preview answers 409 instead of fetching a different edition', async () => {
  ws.clearPreviewCache()
  const fetcher = fakeFetcher()
  const url = 'https://blog.example.com/expired'
  await assert.rejects(ws.captureWebSource({ url, previewId: 'gone' }, fetcher.deps), ws.WebSourceConflictError)
  assert.equal(fetcher.calls.length, 0)
  const refused = await call(ErrorBody, 'POST', '/web-sources', { url, previewId: 'gone' })
  assert.deepEqual([refused.status, refused.body.error], [409, 'Preview expired. Reload the page before saving.'])
  assert.equal((await call(Lookup, 'POST', '/web-sources/lookup', { url })).body.source, null)
})

await test('a Note deleted while it is being judged gets no orphan judgment', async () => {
  const { runJudge, JudgmentTargetGoneError } = await import('./entries.ts')
  node('gone-judge')
  const note = (await call(NodeEntry, 'POST', '/notes', { text: 'Soon deleted.', nodeIds: ['gone-judge'] })).body
  const judge = async () => {
    assert.equal(await status('DELETE', `/notes/${note.id}`), 204)
    return { verdict: 'correct' as const, sourcePassages: [], sources: [], model: 'm' }
  }
  assert.equal(typeof JudgmentTargetGoneError, 'function')
  await assert.rejects(runJudge('note', note.id, 'c', 'ctx', [], judge), /deleted while it was being checked/)
  await assert.rejects(runJudge('edge', 'no-such-edge', 'c', 'ctx', [], judge), JudgmentTargetGoneError)
  assert.equal(db.select().from(judgments).where(eq(judgments.targetId, note.id)).all().length, 0)
})

const tableCounts = () => [rowCount(webSources), rowCount(notes), rowCount(noteNodes)]

await test('POST /web-sources/capture-note saves the Web Source and its Note together, or nothing', async () => {
  ws.clearPreviewCache()
  node('cn-a')
  node('cn-b')
  const url = 'https://blog.example.com/capture-note'
  const before = tableCounts()

  assert.equal(await status('POST', '/web-sources/capture-note', { url, text: '  ' }), 400)
  assert.equal(await status('POST', '/web-sources/capture-note', { url, text: 'x', nodeIds: 'cn-a' }), 400)
  const missing = await call(ErrorBody, 'POST', '/web-sources/capture-note', { url, text: 'x', nodeIds: ['cn-a', 'nope'] })
  assert.deepEqual([missing.status, missing.body.error], [404, 'Concept not found'])
  assert.equal(await status('POST', '/web-sources/capture-note', { url, previewId: 'gone', text: 'x' }), 409)
  assert.deepEqual(tableCounts(), before, 'a refused request writes nothing')

  const preview = await ws.previewWebSource({ url }, fakeFetcher().deps)
  const Created = z.object({ source: WebSourceSummary, note: NodeEntry })
  const created = await call(Created, 'POST', '/web-sources/capture-note', {
    url, previewId: preview.previewId, text: 'Paxos needs a majority.', nodeIds: ['cn-a', 'cn-b', 'cn-a'],
  })
  assert.equal(created.status, 201)
  assert.equal(created.body.note.webSource?.id, created.body.source.id)
  assert.deepEqual(created.body.note.nodeIds, ['cn-a', 'cn-b'])
  assert.equal(created.body.source.noteCount, 1)
  assert.deepEqual(tableCounts(), [before[0] + 1, before[1] + 1, before[2] + 2])
})

const COURSE_URL = 'https://pages-delivery.nasm.org/s/2/o/2/a/8/p/3'
const lessonPage = (heading: string, text = 'An invented line about how the joint behaves during a long day at a desk.') =>
  `<html><head><title>Invented Course</title></head><body><header>CHAPTER 1 | Invented Chapter</header><header>LESSON 4 | Invented Lesson</header>
<main><h3>${heading}</h3><p>${long(text)}</p></main><nav><a href="2">2</a><a href="3" aria-current="page">3</a></nav></body></html>`
const readPage = (url: string, html: string, title = '') => call(WebSourcePreview, 'POST', '/web-sources/preview', { url, html, title })

await test('a preview with html reads that html every time, and never serves a pasted link', async () => {
  ws.clearPreviewCache()
  const url = 'https://blog.example.com/read-in-chrome'
  const first = await readPage(url, page('Gossip'))
  const second = await readPage(url, page('Anti-entropy'))
  assert.match(first.body.html, /Gossip/)
  assert.match(second.body.html, /Anti-entropy/)
  assert.doesNotMatch(second.body.html, /Gossip/)
  assert.equal(second.body.coursePlace, null)

  const fetcher = fakeFetcher()
  const pasted = await ws.previewWebSource({ url }, fetcher.deps)
  assert.deepEqual(fetcher.calls, [url])
  assert.match(pasted.html, /Paxos/)

  const saved1 = await call(WebSourceCapture, 'POST', '/web-sources', { url, previewId: first.body.previewId })
  assert.equal(saved1.body.source.captureMethod, 'browser_dom')
  assert.match(ws.getWebSource(saved1.body.source.id)?.html ?? '', /Gossip/, 'a save takes the read it names, not the latest one')
  assert.equal(await status('POST', '/web-sources/preview', { url, html: '<html><body></body></html>' }), 422)
})

await test('a course page is saved under the Course Place the learner corrected', async () => {
  const preview = (await readPage(COURSE_URL, lessonPage('SHOULDER DYSFUNCTION'))).body
  const detected: CoursePlace = {
    course: 'Invented Course',
    chapter: { number: 1, title: 'Invented Chapter' },
    lesson: { number: 4, title: 'Invented Lesson' },
    page: 3,
    pageTitle: 'Shoulder Dysfunction',
  }
  assert.deepEqual(preview.coursePlace, detected)
  const save = (coursePlace: unknown) => call(WebSourceCapture, 'POST', '/web-sources', { url: COURSE_URL, previewId: preview.previewId, coursePlace })

  const before = rowCount(webSources)
  assert.equal(await status('POST', '/web-sources', { url: COURSE_URL, previewId: preview.previewId, coursePlace: { course: 7 } }), 400)
  assert.equal(await status('POST', '/web-sources', { url: COURSE_URL, previewId: preview.previewId, coursePlace: { ...detected, page: -1 } }), 400)
  assert.equal(rowCount(webSources), before)

  const corrected = { ...detected, chapter: { number: null, title: '  ' }, pageTitle: ' Shoulder Trouble ' }
  const { source, created } = (await save(corrected)).body
  assert.equal(created, true)
  assert.deepEqual(source.coursePlace, { ...detected, chapter: null, pageTitle: 'Shoulder Trouble' })
  assert.equal(source.title, 'Lesson 4, page 3: Shoulder Trouble')
  assert.deepEqual((await call(Lookup, 'POST', '/web-sources/lookup', { url: COURSE_URL })).body.source?.coursePlace, source.coursePlace)

  const resaved = (await save(undefined)).body.source
  assert.equal(resaved.title, 'Lesson 4, page 3: Shoulder Trouble', 'a save without a place keeps the correction')
  const again = (await save({ ...detected, page: 5 })).body.source
  assert.deepEqual([again.id, again.title], [source.id, 'Lesson 4, page 5: Shoulder Dysfunction'])
  assert.ok(listSources().some((s) => s.kind === 'web' && s.webSourceId === source.id && s.title === again.title))
  const cleared = (await save({ course: '', chapter: null, lesson: null, page: null, pageTitle: '' })).body.source
  assert.deepEqual([cleared.coursePlace, cleared.title], [null, 'Invented Course'])
})

await test('a course page with a Note keeps its html, title and Course Place', async () => {
  const url = COURSE_URL.replace(/3$/, '4')
  const preview = (await readPage(url, lessonPage('NECK TENSION'))).body
  assert.ok(preview.coursePlace)
  const Created = z.object({ source: WebSourceSummary, note: NodeEntry })
  const coursePlace = { ...preview.coursePlace, page: 4, pageTitle: 'Neck Trouble' }
  const { source } = (await call(Created, 'POST', '/web-sources/capture-note', { url, previewId: preview.previewId, text: 'Desks stiffen necks.', coursePlace })).body
  assert.equal(source.title, 'Lesson 4, page 4: Neck Trouble')
  assert.deepEqual(source.coursePlace, coursePlace)
  const html = ws.getWebSource(source.id)?.html

  const newer = (await readPage(url, lessonPage('NECK TENSION', 'A rewritten invented line that says something else about the neck.'))).body
  const frozen = (await call(WebSourceCapture, 'POST', '/web-sources', { url, previewId: newer.previewId, coursePlace: { ...coursePlace, page: 9 } })).body
  assert.equal(frozen.pageChanged, true)
  assert.deepEqual([frozen.source.title, frozen.source.coursePlace], [source.title, coursePlace])
  assert.equal(ws.getWebSource(source.id)?.html, html)
  assert.equal(await status('POST', '/web-sources/capture-note', { url, previewId: newer.previewId, text: 'x', coursePlace: 'page 4' }), 400)
})

await test('the Course Place of a saved page can be corrected after it has a Note, and its text and Notes stay', async () => {
  const url = COURSE_URL.replace(/3$/, '7')
  const preview = (await readPage(url, lessonPage('HIP STIFFNESS'))).body
  assert.ok(preview.coursePlace)
  const Created = z.object({ source: WebSourceSummary, note: NodeEntry })
  const misspelled = { ...preview.coursePlace, course: 'Invented Corse' }
  const { source, note } = (await call(Created, 'POST', '/web-sources/capture-note', { url, previewId: preview.previewId, text: 'Hips stiffen.', coursePlace: misspelled })).body
  judged(note.id, 'correct', [{ articleTitle: source.title, sectionTitle: '', paragraphId: 'lgp-1', quote: 'q', webSourceId: source.id }])
  const html = ws.getWebSource(source.id)?.html
  const route = `/web-sources/${source.id}/course-place`

  const corrected = { ...misspelled, course: ' Invented Course ', page: 8 }
  const { body } = await call(WebSourceSummary, 'PUT', route, { coursePlace: corrected })
  assert.deepEqual(body.coursePlace, { ...corrected, course: 'Invented Course' })
  assert.deepEqual([body.title, body.noteCount], ['Lesson 4, page 8: Hip Stiffness', 1])
  assert.equal(ws.getWebSource(source.id)?.html, html)
  assert.equal(listSources().find((s) => s.kind === 'web' && s.webSourceId === source.id)?.title, body.title)
  assert.equal((await call(z.array(VerifiedPassage), 'GET', `/verified-passages?webSource=${source.id}`)).body.length, 1)

  const empty = { course: ' ', chapter: null, lesson: null, page: null, pageTitle: '' }
  for (const refused of [{}, { coursePlace: { course: 7 } }, { coursePlace: empty }]) { assert.equal(await status('PUT', route, refused), 400) }
  assert.deepEqual((await call(Lookup, 'POST', '/web-sources/lookup', { url })).body.source?.coursePlace, body.coursePlace)
  assert.equal(await status('PUT', '/web-sources/missing/course-place', { coursePlace: corrected }), 404)
})
