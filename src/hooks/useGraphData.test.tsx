import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { JSDOM } from 'jsdom'
import type { Root } from 'react-dom/client'
import type { GraphNode } from '@/api'

const { window: dom } = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' })
Object.assign(globalThis, {
  window: dom,
  document: dom.document,
  localStorage: dom.localStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
})

// React checks for a DOM when it loads, so it loads after the globals above.
const { act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { useGraphData } = await import('@/hooks/useGraphData')

const node = (id: string, x: number, articleTitle: string | null): GraphNode => ({
  id,
  term: id,
  articleTitle,
  x,
  y: 0,
  understoodAt: null,
  lastUnderstandingCheck: null,
  autoResolveWikipedia: true,
  createdAt: '2026-01-01T00:00:00Z',
})
const STORED = [node('a', 0, null), node('b', 10, 'B')]

let answerSuggest: (nodes: Array<GraphNode>) => Promise<void>
globalThis.fetch = (input, init) => {
  const path = String(input).replace(/^.*\/api/, '')
  if (path === '/edges/suggest') {
    return new Promise((resolve) => {
      answerSuggest = (nodes) => act(async () => {
        resolve(Response.json({ edges: [], nodes }))
        await new Promise((done) => { setTimeout(done, 10) })
      })
    })
  }
  if (init?.method === 'PATCH') {
    const stored = STORED.find((n) => path === `/nodes/${n.id}`)
    return Promise.resolve(Response.json({ ...stored, ...JSON.parse(String(init.body)) }))
  }
  if (path === '/graph') { return Promise.resolve(Response.json({ nodes: STORED, edges: [], domains: [] })) }
  // Practice and Prerequisites requests do not affect the nodes' positions or titles.
  return new Promise(() => {})
}

const MOVED = [{ id: 'a', x: 100, y: 0 }, { id: 'b', x: 200, y: 0 }]
function Graph() {
  const { nodes, moveNodes } = useGraphData()
  return (
    <>
      <button type="button" onClick={() => moveNodes(MOVED)}>Move</button>
      <p>{nodes.map((n) => `${n.id} x=${n.x} article=${n.articleTitle}`).join(', ')}</p>
    </>
  )
}
const shown = () => document.querySelector('p')?.textContent

let root: Root
beforeEach(async () => {
  const container = document.querySelector('#root')
  assert.ok(container)
  root = createRoot(container)
  await act(async () => {
    root.render(<Graph />)
    await new Promise((done) => { setTimeout(done, 10) })
  })
})
afterEach(() => act(async () => root.unmount()))

void test('an edges/suggest response read before a move keeps the moved positions and adds the found article', async () => {
  await act(async () => document.querySelector('button')?.click())
  await answerSuggest([node('a', 0, 'A'), node('b', 10, 'B')])
  assert.equal(shown(), 'a x=100 article=A, b x=200 article=B')
})
