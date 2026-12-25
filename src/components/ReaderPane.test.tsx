import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { JSDOM } from 'jsdom'
import type { Root } from 'react-dom/client'
import type { GraphNode, Source } from '@/api'
import type { LoadStatus } from '@/lib/loadStatus'

const { window: dom } = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' })
Object.assign(dom, { matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) })
Object.assign(globalThis, {
  window: dom,
  document: dom.document,
  localStorage: dom.localStorage,
  Element: dom.Element,
  HTMLElement: dom.HTMLElement,
  Node: dom.Node,
  NodeFilter: dom.NodeFilter,
  CustomEvent: dom.CustomEvent,
  MutationObserver: dom.MutationObserver,
  DOMParser: dom.DOMParser,
  DOMRect: dom.DOMRect,
  CSS: {},
  getComputedStyle: dom.getComputedStyle,
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  cancelAnimationFrame: clearTimeout,
  IS_REACT_ACT_ENVIRONMENT: true,
})
dom.Element.prototype.scrollTo = () => {}

// React checks for a DOM when it loads, so it loads after the globals above.
const { act, useEffect, useState } = await import('react')
const { createRoot } = await import('react-dom/client')
const { ConceptCatalogContext } = await import('@/hooks/useConceptCatalog')
const { SourceActionsContext } = await import('@/hooks/useSourceActions')
const { emitSourcesChanged } = await import('@/lib/sourcesSignal')
const { ReaderPane } = await import('@/components/ReaderPane')

const noop = () => {}

// What the server holds.
let stored: Array<Source> = []
let listReady = Promise.resolve()
// The articles a note asked to make a concept for.
let conceptsForNotes: Array<string> = []

globalThis.fetch = async (input) => {
  const path = decodeURIComponent(String(input))
  if (path.endsWith('/sources')) {
    await listReady
    return Response.json(stored)
  }
  const title = /\/articles\/(.+)$/.exec(path)?.[1]
  if (!title) { return Response.json([]) }
  return Response.json({ title, html: `<p>${title} text</p>`, canonicalUrl: `https://en.wikipedia.org/wiki/${title}`, revision: 1, fetchedAt: '2026-01-01T00:00:00Z' })
}

async function saveArticle(title: string) {
  const source: Source = { id: title, title, addedAt: '', nodeIds: [], kind: 'wikipedia', wikipediaTitle: title }
  stored = [...stored, source]
  emitSourcesChanged()
  return source
}

interface Shown {
  title: string
  // False while the phone shows another screen, or a challenge hides the reader.
  active: boolean
  graphStatus: LoadStatus
}
let show: (next: Partial<Shown>) => void = noop

function Phone({ initial }: { initial: Partial<Shown> }) {
  const [shown, setShown] = useState<Shown>({ title: 'Curl', active: true, graphStatus: 'loaded', ...initial })
  const [composerOpen, setComposerOpen] = useState(false)
  const [drawer, setDrawer] = useState<HTMLElement | null>(null)
  useEffect(() => { show = (next) => setShown((prev) => ({ ...prev, ...next })) }, [])
  const catalog = {
    nodes: [],
    graphStatus: shown.graphStatus,
    reloadGraph: () => show({ graphStatus: 'loading' }),
    activeDomainMemberIds: new Set<string>(),
    createConcept: async () => null,
  }
  return (
    <ConceptCatalogContext value={catalog}>
      <SourceActionsContext value={{ saveArticle, open: noop, setConcepts: async () => {}, newConcept: async () => null }}>
        <ReaderPane
          source={{ kind: 'wikipedia', title: shown.title }}
          navKind="push"
          scrollTarget={null}
          activeDomainId={null}
          domains={[]}
          onMoveToDomain={noop}
          onMakeDomain={noop}
          onSelectNode={noop}
          onNavigateArticle={noop}
          onCanonicalArticle={noop}
          onOpenWebSource={noop}
          onPreviewSaved={noop}
          onOpenSourcesList={noop}
          onPreviewUrl={noop}
          verified={null}
          onVerifiedChange={noop}
          sourceNotesOpen={false}
          onToggleSourceNotes={noop}
          phone
          mobile={{
            active: shown.active,
            composerOpen,
            onComposerOpenChange: setComposerOpen,
            selectedNode: null,
            onSelectDomain: noop,
            onNotesChanged: noop,
            onViewNodePanel: noop,
            onCreateNodeForNote: async (title) => {
              conceptsForNotes.push(title)
              const node: GraphNode = {
                id: 'new', term: title, articleTitle: title, x: 0, y: 0, createdAt: '',
                understoodAt: null, lastUnderstandingCheck: null, autoResolveWikipedia: true,
              }
              return node
            },
            graphError: null,
            actionSlot: drawer,
          }}
        />
        <div ref={setDrawer} />
      </SourceActionsContext>
    </ConceptCatalogContext>
  )
}

let root: Root
const settle = () => act(async () => { await new Promise((done) => { setTimeout(done, 20) }) })
const nameOf = (el: Element) => el.getAttribute('aria-label') ?? el.textContent ?? ''
const buttons = () => [...document.querySelectorAll('button')]
// The bookmark in the top bar that saves in one tap.
const saveControl = () => buttons().find((b) => nameOf(b).startsWith('Save to '))
const toast = () => [...document.querySelectorAll('[role="status"]')].map((el) => el.textContent).find((t) => t?.startsWith('Saved to')) ?? null
async function click(find: () => HTMLButtonElement | undefined) {
  const found = find()
  assert.ok(found, `button among ${buttons().map(nameOf).join(' | ')}`)
  await act(async () => found.click())
  await settle()
}
// The bookmark is the button before Sources, whatever its name is.
const bookmark = () => buttons()[buttons().findIndex((b) => nameOf(b) === 'Sources') - 1]
const panel = () => document.querySelector('[aria-label="Where this source is saved"]')?.textContent ?? null
const named = (name: string) => () => buttons().find((b) => nameOf(b) === name)
async function change(next: Partial<Shown>) {
  await act(async () => show(next))
  await settle()
}
async function openPhone(initial: Partial<Shown> = {}) {
  await act(async () => root.render(<Phone initial={initial} />))
  await settle()
}

beforeEach(() => {
  stored = []
  conceptsForNotes = []
  listReady = Promise.resolve()
  localStorage.clear()
  const container = document.querySelector('#root')
  assert.ok(container)
  root = createRoot(container)
})
afterEach(() => act(async () => root.unmount()))

void test('phone: no control offers a save before the sources list has loaded', async () => {
  let finishList = noop
  listReady = new Promise((done) => { finishList = done })
  await openPhone()
  assert.equal(saveControl(), undefined)
  assert.equal(bookmark()?.disabled, true)
  finishList()
  await settle()
  await click(saveControl)
  assert.deepEqual(stored.map((s) => s.title), ['Curl'])
})

void test('phone: a note makes no concept for the article until the graph has loaded', async () => {
  await openPhone({ graphStatus: 'loading' })
  await click(named('Add note'))
  const field = document.querySelector('textarea')
  assert.ok(field)
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.HTMLTextAreaElement.prototype, 'value')?.set?.call(field, 'My note')
    field.dispatchEvent(new dom.Event('input', { bubbles: true }))
  })
  assert.equal(named('Save note')()?.disabled, true)
  await change({ graphStatus: 'failed' })
  assert.equal(named('Save note')()?.disabled, true)
  await click(() => buttons().findLast((b) => nameOf(b) === 'Retry'))
  await change({ graphStatus: 'loaded' })
  await click(named('Create node and save note'))
  assert.deepEqual(conceptsForNotes, ['Curl'])
})

void test('phone: the bookmark saves in one tap, then opens the panel', async () => {
  await openPhone()
  assert.equal(nameOf(bookmark()), 'Save to Sources')
  await click(bookmark)
  assert.deepEqual(stored.map((s) => s.title), ['Curl'])
  assert.equal(nameOf(bookmark()), 'Saved to Sources')
  assert.equal(panel(), null)
  await click(bookmark)
  assert.match(panel() ?? '', /^Saved to Sources\. Not attached to a concept/)
  assert.equal(stored.length, 1)
})

void test('phone: when the graph failed, the bookmark opens Retry and saves nothing', async () => {
  await openPhone({ graphStatus: 'failed' })
  await click(bookmark)
  assert.equal(panel(), 'Could not load where this article is savedRetry')
  assert.deepEqual(stored, [])
  await click(() => buttons().findLast((b) => nameOf(b) === 'Retry'))
  assert.equal(bookmark().disabled, true)
  await change({ graphStatus: 'loaded' })
  assert.equal(nameOf(bookmark()), 'Save to Sources')
})

void test('phone: the Note pill opens the composer on an article that is not saved', async () => {
  await openPhone()
  await click(named('Add note'))
  assert.equal(document.querySelectorAll('textarea').length, 1)
  assert.deepEqual(stored, [])
})

const waysToHideTheToast: Array<{ way: string; hide: () => Promise<void>; comeBack: () => Promise<void> }> = [
  { way: 'another article', hide: () => change({ title: 'Gradient' }), comeBack: () => change({ title: 'Curl' }) },
  { way: 'the note composer', hide: () => click(named('Add note')), comeBack: () => click(named('Hide note composer')) },
  { way: 'another phone screen or a challenge', hide: () => change({ active: false }), comeBack: () => change({ active: true }) },
]
for (const { way, hide, comeBack } of waysToHideTheToast) {
  void test(`phone: the saved toast does not come back after ${way} hid it`, async () => {
    await openPhone()
    await click(saveControl)
    assert.match(toast() ?? '', /^Saved to Sources/)
    await hide()
    assert.equal(toast(), null)
    await comeBack()
    assert.equal(toast(), null)
  })
}
