import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { JSDOM } from 'jsdom'
import type { Root } from 'react-dom/client'
import type { NavKind } from '@/lib/router'
import type { ReaderScrollTarget } from '@/components/ReaderPane'

const { window: dom } = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' })
Object.assign(globalThis, {
  window: dom,
  document: dom.document,
  localStorage: dom.localStorage,
  Element: dom.Element,
  HTMLElement: dom.HTMLElement,
  Node: dom.Node,
  NodeFilter: dom.NodeFilter,
  DOMParser: dom.DOMParser,
  CSS: {},
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  IS_REACT_ACT_ENVIRONMENT: true,
})

let scrolledTo: Array<string | number> = []
dom.Element.prototype.scrollIntoView = function scrollIntoView(this: Element) { scrolledTo.push(this.id) }
dom.Element.prototype.scrollTo = function scrollTo(...args: Array<unknown>) { scrolledTo.push(Number(args[1])) }

// React checks for a DOM when it loads, so it loads after the globals above.
const { act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { saveArticleScroll } = await import('@/lib/persistence')
const { useReaderArticle } = await import('@/components/reader-pane/useReaderArticle')

interface PendingRequest {
  url: string
  respond: (title: string) => Promise<void>
}

let requests: Array<PendingRequest> = []
globalThis.fetch = (input) =>
  new Promise((resolve) => {
    const respond = (title: string) =>
      act(async () => {
        resolve(Response.json({
          title,
          html: `<p>${title} text</p><h2 id="history">History</h2>`,
          canonicalUrl: `https://en.wikipedia.org/wiki/${title}`,
          revision: 1,
          fetchedAt: '2026-01-01T00:00:00Z',
        }))
        await new Promise((done) => { setTimeout(done, 10) })
      })
    requests.push({ url: String(input), respond })
  })

interface ReaderProps {
  title: string
  navKind?: NavKind
  scrollTarget?: ReaderScrollTarget | null
}

function Reader({ title, navKind = 'push', scrollTarget = null }: ReaderProps) {
  const reader = useReaderArticle({
    source: { kind: 'wikipedia', title },
    navKind,
    scrollTarget,
    // New functions on every render, as a parent that does not memoize them passes.
    onNavigateArticle: () => {},
    onCanonicalArticle: () => {},
    onOpenWebSource: () => {},
    phone: false,
  })
  return (
    <div ref={reader.scrollRef}>
      <button type="button" onClick={() => void reader.refresh()}>Refresh</button>
      {reader.loadingTitle && <p>Loading {reader.loadingTitle}</p>}
      <p>{reader.refreshNote}</p>
      {reader.article && <div ref={reader.contentRef} dangerouslySetInnerHTML={{ __html: reader.html }} />}
    </div>
  )
}

let root: Root
const render = (props: ReaderProps) => act(async () => root.render(<Reader {...props} />))
const shownText = () => document.querySelector('#root')?.textContent ?? ''
const clickRefresh = () => act(async () => document.querySelector('button')?.click())

beforeEach(() => {
  requests = []
  scrolledTo = []
  localStorage.clear()
  const container = document.querySelector('#root')
  assert.ok(container)
  root = createRoot(container)
})
afterEach(() => act(async () => root.unmount()))

void test('a re-render while an article loads keeps the one request and its scroll target', async () => {
  const scrollTarget = { nonce: 1, title: 'Ohm', fragment: 'history' }
  await render({ title: 'Ohm', scrollTarget })
  await render({ title: 'Ohm', scrollTarget })
  await render({ title: 'Ohm', scrollTarget })
  assert.equal(requests.length, 1)

  await requests[0].respond('Ohm')
  assert.match(shownText(), /Ohm text/)
  assert.deepEqual(scrolledTo, ['history'])
})

void test('another navigation while an article loads after Back keeps the saved scroll position', async () => {
  saveArticleScroll('Ohm', 420)
  await render({ title: 'Ohm', navKind: 'pop' })
  await render({ title: 'Ohm', navKind: 'replace' })
  assert.equal(requests.length, 1)

  await requests[0].respond('Ohm')
  assert.deepEqual(scrolledTo, [420])
})

void test('a refresh that ends after the reader moved to another article is ignored', async () => {
  await render({ title: 'Ohm' })
  await requests[0].respond('Ohm')
  await clickRefresh()
  await render({ title: 'Volt' })
  await requests[2].respond('Volt')
  await requests[1].respond('Ohm')

  assert.match(shownText(), /Volt text/)
  assert.doesNotMatch(shownText(), /Loading|latest revision/)
})

void test('a refresh of the shown article replaces its text and reports the revision', async () => {
  await render({ title: 'Ohm' })
  await requests[0].respond('Ohm')
  await clickRefresh()
  assert.match(requests[1].url, /refresh=1/)
  await requests[1].respond('Ohm')

  assert.match(shownText(), /Already the latest revision/)
  assert.match(shownText(), /Ohm text/)
})
