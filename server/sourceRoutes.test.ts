import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { z } from 'zod/mini'
import { GraphNode, Source, WebSourceCapture } from '../shared/types.ts'

process.env.LG_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lg-source-routes-')), 'test.db')
const { db } = await import('./db.ts')
const { createDomain, listDomains } = await import('./domains.ts')
const { createNode } = await import('./createNode.ts')
const { articles } = await import('./schema.ts')
const { sourceRoutes } = await import('./sourceRoutes.ts')
const { webSourceRoutes } = await import('./webSourceRoutes.ts')

function send(app: typeof sourceRoutes, method: string, route: string, body?: unknown): Promise<Response> {
  return Promise.resolve(
    app.request(`http://127.0.0.1${route}`, {
      method,
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  )
}

async function call<T>(schema: z.ZodMiniType<T>, method: string, route: string, body?: unknown): Promise<{ status: number; body: T }> {
  const res = await send(sourceRoutes, method, route, body)
  return { status: res.status, body: schema.parse(await res.json()) }
}

const learnerNode = (term: string) => createNode({ term, articleTitle: null, domainId: null, autoResolveWikipedia: false })

// A cached article, so POST /sources asks Wikipedia for nothing.
db.insert(articles)
  .values({ title: 'Alpha_decay', html: '<p>a</p>', canonicalUrl: 'https://en.wikipedia.org/wiki/Alpha_decay', fetchedAt: '2026-01-01T00:00:00.000Z' })
  .run()

const captured = await send(webSourceRoutes, 'POST', '/web-sources', {
  url: 'https://blog.test/decay',
  title: 'Decay chains',
  html: `<article><h1>Decay chains</h1><p>${'A long and careful paragraph about decay chains in heavy nuclei. '.repeat(12)}</p></article>`,
})
const page = WebSourceCapture.parse(await captured.json()).source

await test('POST /sources answers 201 for a new Source, then 200 with the same one', async () => {
  const first = await call(Source, 'POST', '/sources', { wikipediaTitle: 'alpha decay' })
  const again = await call(Source, 'POST', '/sources', { wikipediaTitle: 'Alpha_decay' })
  assert.deepEqual([first.status, again.status], [201, 200])
  assert.equal(first.body.title, 'Alpha decay')
  assert.equal(again.body.id, first.body.id)
  assert.equal((await send(sourceRoutes, 'POST', '/sources', { wikipediaTitle: ' ' })).status, 400)
})

await test('GET /sources lists Wikipedia and Web Sources, newest first', async () => {
  const { body } = await call(z.array(Source), 'GET', '/sources')
  assert.deepEqual(body.map((s) => [s.kind, s.title]), [['wikipedia', 'Alpha decay'], ['web', page.title]])
})

await test('PUT and DELETE bind and unbind a Source, and answer 200 when repeated', async () => {
  const node = learnerNode('Radioactivity')
  const source = (await call(z.array(Source), 'GET', '/sources')).body.find((s) => s.kind === 'web')
  assert.ok(source)
  const route = `/nodes/${node.id}/sources/${source.id}`
  const bound = async () => (await call(z.array(Source), 'GET', `/nodes/${node.id}/sources`)).body.map((s) => s.id)

  for (const method of ['PUT', 'PUT']) { assert.equal((await call(GraphNode, method, route)).status, 200) }
  assert.deepEqual(await bound(), [source.id])
  for (const method of ['DELETE', 'DELETE']) { assert.equal((await call(GraphNode, method, route)).status, 200) }
  assert.deepEqual(await bound(), [])

  assert.equal((await send(sourceRoutes, 'PUT', `/nodes/nope/sources/${source.id}`)).status, 404)
  assert.equal((await send(sourceRoutes, 'DELETE', `/nodes/${node.id}/sources/nope`)).status, 404)
})

await test('POST /sources/:id/concept makes a Concept Node in the Domain, with the Source bound', async () => {
  const domain = createDomain(learnerNode('Nuclear physics').id)
  assert.ok(domain)
  const source = (await call(z.array(Source), 'GET', '/sources')).body.find((s) => s.kind === 'web')
  assert.ok(source)

  const { status, body: node } = await call(GraphNode, 'POST', `/sources/${source.id}/concept`, { domainId: domain.id })

  assert.equal(status, 201)
  assert.deepEqual([node.term, node.articleTitle, node.autoResolveWikipedia], [page.title, null, false])
  assert.ok(listDomains().find((d) => d.id === domain.id)?.memberIds.includes(node.id))
  assert.deepEqual((await call(z.array(Source), 'GET', `/nodes/${node.id}/sources`)).body.map((s) => s.nodeIds), [[node.id]])
  assert.equal((await send(sourceRoutes, 'POST', '/sources/nope/concept', {})).status, 404)
})

await test('POST /sources/:id/concept rejects a malformed body or a missing domain without creating a node', async () => {
  const { body: source } = await call(Source, 'POST', '/sources', { wikipediaTitle: 'Alpha decay' })
  const before = (await call(z.array(Source), 'GET', '/sources')).body.find((s) => s.id === source.id)?.nodeIds.length
  assert.equal((await send(sourceRoutes, 'POST', `/sources/${source.id}/concept`, null)).status, 400)
  assert.equal((await send(sourceRoutes, 'POST', `/sources/${source.id}/concept`, { domainId: { id: 'x' } })).status, 400)
  assert.equal((await send(sourceRoutes, 'POST', `/sources/${source.id}/concept`, { domainId: 'no-such-domain' })).status, 404)
  const after = (await call(z.array(Source), 'GET', '/sources')).body.find((s) => s.id === source.id)?.nodeIds.length
  assert.equal(after, before)
})

await test('POST /sources answers 400 to a body that is not a JSON object', async () => {
  for (const body of [null, ['Alpha decay'], 'Alpha decay']) {
    assert.equal((await send(sourceRoutes, 'POST', '/sources', body)).status, 400)
  }
})
