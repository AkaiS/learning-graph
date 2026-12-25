import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { JSDOM } from 'jsdom'
import type { Root } from 'react-dom/client'

const { window: dom } = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' })
Object.assign(globalThis, {
  window: dom,
  document: dom.document,
  localStorage: dom.localStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
})
dom.confirm = () => true

// React checks for a DOM when it loads, so it loads after the globals above.
const { act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { useNodeEntries } = await import('@/hooks/useNodeEntries')

const settle = () => new Promise((done) => { setTimeout(done, 10) })
const question = (id: string, nodeId: string, text: string) => ({
  id, nodeId, nodeIds: [nodeId], text, webSource: null, judgment: null, answer: null, createdAt: '2026-01-01T00:00:00Z',
})

let answerWrite: (body: unknown, status?: number) => Promise<void>
globalThis.fetch = (input, init) => {
  const path = String(input).replace(/^.*\/api/, '')
  if (path === '/nodes/a/questions' && init?.method === 'POST' || init?.method === 'DELETE') {
    return new Promise((resolve) => {
      answerWrite = (body, status = 200) => act(async () => {
        resolve(Response.json(body, { status }))
        await settle()
      })
    })
  }
  if (init?.method && init.method !== 'GET') { return new Promise(() => {}) }
  const stored = path.startsWith('/nodes/b/questions') ? [question('b1', 'b', 'About B')] : []
  return Promise.resolve(Response.json(stored))
}

function Entries({ nodeId }: { nodeId: string }) {
  const { entries, error, listRef, save, remove } = useNodeEntries({ nodeId, activeDomainId: null, onNotesChanged: () => {} })
  return (
    <div ref={listRef}>
      <button type="button" id="save" onClick={() => void save('questions', 'About A')}>Save</button>
      <button type="button" id="remove" onClick={() => void remove('questions', 'b1')}>Remove</button>
      <p>{[error, ...entries.questions.map((q) => q.text)].filter(Boolean).join(', ')}</p>
    </div>
  )
}

let root: Root
const show = (nodeId: string) => act(async () => {
  root.render(<Entries nodeId={nodeId} />)
  await settle()
})
const click = (id: string) => act(async () => document.querySelector<HTMLButtonElement>(`#${id}`)?.click())
const shown = () => document.querySelector('p')?.textContent

beforeEach(() => {
  const container = document.querySelector('#root')
  assert.ok(container)
  root = createRoot(container)
})
afterEach(() => act(async () => root.unmount()))

void test('an entry saved on one node is not added to the node opened since', async () => {
  await show('a')
  await click('save')
  await show('b')
  await answerWrite(question('a1', 'a', 'About A'))
  assert.equal(shown(), 'About B')
})

void test('a save that fails after another node was opened shows no error there', async () => {
  await show('a')
  await click('save')
  await show('b')
  await answerWrite({ error: 'boom' }, 500)
  assert.equal(shown(), 'About B')
})

void test('a delete that fails keeps the entry and shows the error', async () => {
  await show('b')
  await click('remove')
  await answerWrite({ error: 'boom' }, 500)
  assert.equal(shown(), 'boom, About B')
})
