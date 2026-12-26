import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { JSDOM } from 'jsdom'
import type { Root } from 'react-dom/client'
import type { Domain, GraphNode, Source } from '@/api'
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
const { usePhoneReaderOverlays } = await import('@/hooks/usePhoneReaderOverlays')
const { emitSourcesChanged } = await import('@/lib/sourcesSignal')
const { ReaderPane } = await import('@/components/ReaderPane')

const noop = () => {}

const concept = (id: string, term: string, articleTitle: string | null = null): GraphNode => ({
  id, term, articleTitle, x: 0, y: 0, createdAt: '', understoodAt: null, lastUnderstandingCheck: null, autoResolveWikipedia: false,
})
const domainOf = (id: string, name: string, memberIds: Array<string>): Domain => ({ id, name, memberIds, centerId: memberIds[0] ?? '', boundary: {} })
const EM = domainOf('em', 'Electromagnetism', ['flux'])
const CALC = domainOf('calc', 'Vector calculus', ['gradient', 'flux'])
const CONCEPTS = [concept('gradient', 'Gradient'), concept('flux', 'Magnetic flux'), concept('zeta', 'Zeta function')]

// What the server holds, and what the page asked it to do.
let stored: Array<Source> = []
let calls: Array<string> = []
let listReady = Promise.resolve()
let listFails = false
let creationFails = false
let bindFails = false

globalThis.fetch = async (input) => {
  const path = decodeURIComponent(String(input))
  if (path.endsWith('/sources')) {
    await listReady
    return listFails ? Response.json({ error: 'list failed' }, { status: 500 }) : Response.json(stored)
  }
  const title = /\/articles\/(.+)$/.exec(path)?.[1]
  if (!title) { return Response.json([]) }
  return Response.json({ title, html: `<p>${title} text</p>`, canonicalUrl: `https://en.wikipedia.org/wiki/${title}`, revision: 1, fetchedAt: '2026-01-01T00:00:00Z' })
}

function store(title: string, nodeIds: Array<string>) {
  const source: Source = { id: title, title, addedAt: '', nodeIds, kind: 'wikipedia', wikipediaTitle: title }
  stored = [...stored.filter((s) => s.id !== title), source]
  emitSourcesChanged()
  return source
}

interface Shown {
  title: string
  // False while the phone shows another screen, or a challenge hides the reader.
  active: boolean
  graphStatus: LoadStatus
  nodes: Array<GraphNode>
}
let show: (next: Partial<Shown>) => void = noop

function Phone({ initial }: { initial: Partial<Shown> }) {
  const [shown, setShown] = useState<Shown>({ title: 'Curl', active: true, graphStatus: 'loaded', nodes: CONCEPTS, ...initial })
  const [drawer, setDrawer] = useState<HTMLElement | null>(null)
  const [graphError, setGraphError] = useState<string | null>(null)
  const { composerOpen, setComposerOpen, conceptField, setConceptField } = usePhoneReaderOverlays({
    screen: 'reader', readerShown: shown.active, article: shown.title,
  })
  useEffect(() => { show = (next) => setShown((prev) => ({ ...prev, ...next })) }, [])

  function create(term: string, domainId: string | null | undefined, articleTitle: string | null) {
    calls.push(`create ${term} in ${domainId}`)
    if (creationFails) {
      setGraphError('Could not create the concept')
      return null
    }
    const node = concept(`new ${term}`, term, articleTitle)
    setShown((prev) => ({ ...prev, nodes: [...prev.nodes, node] }))
    return node
  }

  const catalog = {
    nodes: shown.nodes,
    graphStatus: shown.graphStatus,
    reloadGraph: () => show({ graphStatus: 'loading' }),
    activeDomainMemberIds: new Set(EM.memberIds),
    createConcept: async (term: string, domainId?: string | null) => create(term, domainId, null),
    deleteConcept: async (id: string) => {
      calls.push(`delete ${id}`)
      setShown((prev) => ({ ...prev, nodes: prev.nodes.filter((n) => n.id !== id) }))
      stored = stored.map((s) => ({ ...s, nodeIds: s.nodeIds.filter((n) => n !== id) }))
      emitSourcesChanged()
    },
  }
  const actions = {
    open: noop,
    saveArticle: async (title: string) => {
      calls.push(`save ${title}`)
      return store(title, [])
    },
    setConcepts: async (source: Source, nodeIds: Array<string>) => {
      calls.push(`bind ${nodeIds.join()}`)
      if (bindFails) { return }
      store(source.title, nodeIds)
    },
    newConcept: async (source: Source, domainId?: string | null) => {
      const node = create(source.title, domainId, source.title)
      if (node) { store(source.title, [...source.nodeIds, node.id]) }
      return node
    },
  }
  return (
    <ConceptCatalogContext value={catalog}>
      <SourceActionsContext value={actions}>
        <ReaderPane
          source={{ kind: 'wikipedia', title: shown.title }}
          navKind="push"
          scrollTarget={null}
          activeDomainId="em"
          domains={[EM, CALC]}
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
            conceptField,
            onConceptFieldChange: setConceptField,
            selectedNode: null,
            onSelectDomain: (id) => calls.push(`switch the active Domain to ${id}`),
            onNotesChanged: noop,
            onViewNodePanel: (id) => calls.push(`show ${id}`),
            onCreateNodeForNote: async (title) => create(title, 'em', title),
            graphError,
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
// Longer than the time in which a second tap counts as a double tap.
const nextTap = () => act(async () => { await new Promise((done) => { setTimeout(done, 360) }) })
const nameOf = (el: Element) => el.getAttribute('aria-label') ?? el.textContent ?? ''
const buttons = () => [...document.querySelectorAll('button')]
const named = (name: string) => () => buttons().find((b) => nameOf(b) === name)
async function click(find: () => HTMLElement | null | undefined) {
  const found = find()
  assert.ok(found, `button among ${buttons().map(nameOf).join(' | ')}`)
  await act(async () => found.click())
  await settle()
}
// The bookmark is the button before Sources, whatever its name is.
const bookmark = () => buttons()[buttons().findIndex((b) => nameOf(b) === 'Sources') - 1]
// The line under the title, or null while the field is open.
const line = () => document.querySelector('article button')
const field = () => document.querySelector<HTMLInputElement>('[aria-label="Type a concept"]')
const fieldFocused = () => document.activeElement !== null && document.activeElement === field()
const rows = () => [...document.querySelectorAll('ul[aria-label="Concepts"] li')].map((li) => {
  const row = li.querySelector('button')
  return `${row?.getAttribute('aria-pressed') === 'true' ? '✓ ' : ''}${row?.textContent}`
})
const row = (term: string) => () => [...document.querySelectorAll<HTMLButtonElement>('ul[aria-label="Concepts"] li button')].find((b) => b.textContent?.startsWith(term))
const domainBar = () => buttons().find((b) => /(Change|Close)$/.test(nameOf(b)))
const domainRow = (name: string) => () => [...document.querySelectorAll<HTMLButtonElement>('ul[aria-label="New concepts go in"] button')].find((b) => nameOf(b) === name)
async function type(text: string) {
  const input = field()
  assert.ok(input)
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.HTMLInputElement.prototype, 'value')?.set?.call(input, text)
    input.dispatchEvent(new dom.Event('input', { bubbles: true }))
  })
}
async function press(key: string) {
  await act(async () => { field()?.dispatchEvent(new dom.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })) })
  await settle()
}
async function change(next: Partial<Shown>) {
  await act(async () => show(next))
  await settle()
}
async function openPhone(initial: Partial<Shown> = {}) {
  await act(async () => root.render(<Phone initial={initial} />))
  await settle()
}
async function openField(initial: Partial<Shown> = {}) {
  await openPhone(initial)
  await click(() => document.querySelector<HTMLButtonElement>('article button'))
  assert.ok(field())
}

beforeEach(() => {
  stored = []
  calls = []
  listReady = Promise.resolve()
  listFails = false
  creationFails = false
  bindFails = false
  localStorage.clear()
  const container = document.querySelector('#root')
  assert.ok(container)
  root = createRoot(container)
})
afterEach(() => act(async () => root.unmount()))

void test('until the sources list has loaded, neither the bookmark nor the line can save', async () => {
  let finishList = noop
  listReady = new Promise((done) => { finishList = done })
  await openPhone()
  assert.equal(bookmark()?.disabled, true)
  assert.equal(line()?.textContent?.trim(), 'Loading…')
  await click(() => document.querySelector<HTMLButtonElement>('article button'))
  assert.ok(!field())
  finishList()
  await settle()
  await click(named('Save to Sources'))
  assert.deepEqual(calls, ['save Curl'])
})

void test('a note makes no concept for the article until the graph has loaded', async () => {
  await openPhone({ graphStatus: 'loading' })
  await click(named('Add note'))
  const text = document.querySelector('textarea')
  assert.ok(text)
  await act(async () => {
    Object.getOwnPropertyDescriptor(dom.HTMLTextAreaElement.prototype, 'value')?.set?.call(text, 'My note')
    text.dispatchEvent(new dom.Event('input', { bubbles: true }))
  })
  assert.equal(named('Save note')()?.disabled, true)
  await change({ graphStatus: 'failed' })
  assert.equal(named('Save note')()?.disabled, true)
  await click(() => buttons().findLast((b) => nameOf(b) === 'Retry'))
  await change({ graphStatus: 'loaded' })
  await click(named('Create node and save note'))
  assert.deepEqual(calls, ['create Curl in em'])
})

void test('the bookmark saves in one tap without a message, then opens the field', async () => {
  await openPhone()
  assert.equal(line()?.textContent, 'Add to a concept…')
  await click(bookmark)
  assert.deepEqual(calls, ['save Curl'])
  assert.equal(nameOf(bookmark()), 'Saved to Sources')
  assert.equal(line()?.textContent, 'SavedAdd a concept…')
  assert.equal(document.querySelector('[role="status"]'), null)
  await click(bookmark)
  assert.ok(fieldFocused())
  assert.deepEqual(calls, ['save Curl'])
})

void test('with a concept named after the article, the line names it and the bookmark binds it', async () => {
  await openPhone({ title: 'Gradient' })
  assert.equal(line()?.textContent, 'Saves to Gradient')
  await click(bookmark)
  assert.deepEqual(calls, ['save Gradient', 'bind gradient'])
  assert.equal(line()?.textContent, 'Gradient')
  assert.equal(line()?.getAttribute('aria-label'), 'Saved to Gradient (Vector calculus)')
})

void test('when the graph failed, the line and the bookmark only retry', async () => {
  await openPhone({ graphStatus: 'failed' })
  assert.match(document.querySelector('article')?.textContent ?? '', /Could not load where this article is savedRetry/)
  await click(bookmark)
  assert.deepEqual([calls, stored], [[], []])
  assert.equal(bookmark().disabled, true)
  await change({ graphStatus: 'failed' })
  await click(named('Retry'))
  assert.equal(bookmark().disabled, true)
  await change({ graphStatus: 'loaded' })
  assert.equal(nameOf(bookmark()), 'Save to Sources')
})

void test('an open field offers no concept once the sources list fails, and Retry brings them back', async () => {
  await openField()
  await type('Zeta')
  assert.deepEqual(rows(), ['Zeta function', 'New “Zeta”'])
  listFails = true
  await act(async () => emitSourcesChanged())
  await settle()
  assert.deepEqual(rows(), [])
  assert.equal(domainBar(), undefined)
  await press('Enter')
  assert.deepEqual(calls, [])
  listFails = false
  await click(named('Retry'))
  assert.deepEqual(rows(), ['Zeta function', 'New “Zeta”'])
})

void test('picking a concept saves the article and binds it, and the field stays open, focused and empty', async () => {
  await openField()
  assert.deepEqual(rows(), [
    'New “Curl”', 'Magnetic fluxElectromagnetism, Vector calculus', 'GradientVector calculus', 'Zeta function',
  ])
  await type('grad')
  await click(row('Gradient'))
  assert.deepEqual(calls, ['save Curl', 'bind gradient'])
  assert.equal(field()?.value, '')
  assert.ok(fieldFocused())
  await nextTap()
  await click(row('Zeta'))
  assert.deepEqual(calls.slice(2), ['bind gradient,zeta'])
  await click(named('Done'))
  assert.equal(line()?.textContent, 'Gradient, Zeta function')
  assert.equal(line()?.getAttribute('aria-label'), 'Saved to Gradient (Vector calculus), Zeta function')
})

void test('no row moves while bound concepts are toggled', async () => {
  store('Curl', ['zeta'])
  await openField()
  const names = ['New “Curl”', 'Zeta function', 'Magnetic fluxElectromagnetism, Vector calculus', 'GradientVector calculus']
  assert.deepEqual(rows(), names.with(1, '✓ Zeta function'))
  await click(row('Zeta'))
  assert.deepEqual(rows(), names)
  await nextTap()
  await click(row('Gradient'))
  assert.deepEqual(rows(), names.with(3, '✓ GradientVector calculus'))
  assert.deepEqual(calls, ['bind ', 'bind gradient'])
})

void test('a new typed concept goes to the chosen Domain, keeps its own name, and leaves the active Domain alone', async () => {
  await openField()
  await type('  Rotation ')
  assert.match(nameOf(domainBar() ?? document.body), /^New concepts go inElectromagnetism/)
  await click(domainBar)
  assert.ok(!fieldFocused())
  await click(domainRow('Vector calculus'))
  assert.ok(fieldFocused())
  assert.equal(field()?.value, '  Rotation ')
  await click(row('New “Rotation”'))
  assert.deepEqual(calls, ['save Curl', 'create Rotation in calc', 'bind new Rotation'])
  assert.deepEqual(rows().slice(0, 2), ['New “Curl”', '✓ Rotation'])
  await click(named('Done'))
  assert.equal(line()?.textContent, 'Rotation')
})

void test('a new concept with the name of the article is made from the article, also in no Domain', async () => {
  await openField()
  await click(domainBar)
  await click(domainRow('No domain'))
  await type('curl')
  await click(row('New “curl”'))
  assert.deepEqual(calls, ['save Curl', 'create Curl in null'])
  assert.deepEqual(stored.map((s) => s.nodeIds), [['new Curl']])
})

void test('taking off a concept made in the open field deletes it; the article stays saved', async () => {
  await openField()
  await type('Rotation')
  await click(row('New “Rotation”'))
  await nextTap()
  await click(row('Rotation'))
  assert.deepEqual(calls, ['save Curl', 'create Rotation in em', 'bind new Rotation', 'delete new Rotation'])
  assert.equal(row('Rotation')(), undefined)
  assert.deepEqual(stored.map((s) => s.nodeIds), [[]])
})

void test('when binding a new concept fails, tapping it again binds it and does not delete it', async () => {
  bindFails = true
  await openField()
  await type('Rotation')
  await click(row('New “Rotation”'))
  assert.ok(!rows().includes('✓ Rotation'))
  bindFails = false
  await nextTap()
  await click(row('Rotation'))
  assert.deepEqual(calls, ['save Curl', 'create Rotation in em', 'bind new Rotation', 'bind new Rotation'])
  assert.ok(rows().includes('✓ Rotation'))
})

void test('once the field was closed, taking off a concept keeps it', async () => {
  await openField()
  await type('Rotation')
  await click(row('New “Rotation”'))
  await click(named('Done'))
  await click(() => document.querySelector<HTMLButtonElement>('article button'))
  await click(row('Rotation'))
  assert.equal(calls.at(-1), 'bind ')
  assert.ok(row('Rotation')())
})

void test('a name that exists in any case offers no new concept, and the Domain bar stays', async () => {
  await openField()
  await type(' MAGNETIC flux ')
  assert.deepEqual(rows(), ['Magnetic fluxElectromagnetism, Vector calculus'])
  assert.ok(domainBar())
  await type('magnetic')
  assert.deepEqual(rows(), ['Magnetic fluxElectromagnetism, Vector calculus', 'New “magnetic”'])
  assert.ok(domainBar())
})

void test('a double tap makes one concept', async () => {
  await openField()
  await type('Rotation')
  const target = row('New “Rotation”')()
  assert.ok(target)
  await act(async () => { target.click(); target.click() })
  await settle()
  await act(async () => { row('New “Curl”')()?.click() })
  await settle()
  assert.deepEqual(calls, ['save Curl', 'create Rotation in em', 'bind new Rotation'])
})

void test('a double tap on a concept of a saved article does not undo itself', async () => {
  store('Curl', [])
  await openField()
  await click(row('Gradient'))
  await click(row('Gradient'))
  assert.deepEqual(calls, ['bind gradient'])
  await nextTap()
  await click(row('Gradient'))
  assert.deepEqual(calls, ['bind gradient', 'bind '])
})

void test('when the concept cannot be made, the article is bound to nothing and the error shows', async () => {
  creationFails = true
  await openField()
  await type('Rotation')
  await click(row('New “Rotation”'))
  assert.deepEqual(calls, ['save Curl', 'create Rotation in em'])
  assert.deepEqual(stored.map((s) => s.nodeIds), [[]])
  assert.match(document.body.textContent ?? '', /Could not create the concept/)
  assert.equal(field()?.value, 'Rotation')
})

void test('Enter picks the exact name, else the first row, and never unbinds', async () => {
  const nodes = [...CONCEPTS, concept('field', 'Field'), concept('efield', 'Electric field')]
  await openField({ nodes })
  await press('Enter')
  assert.deepEqual(calls, [])
  await type('field')
  await press('Enter')
  assert.deepEqual(calls, ['save Curl', 'bind field'])
  await nextTap()
  await type('field')
  await press('Enter')
  assert.equal(calls.length, 2)
  assert.equal(field()?.value, '')
  await nextTap()
  await type('elec')
  await press('Enter')
  assert.deepEqual(calls.slice(2), ['bind field,efield'])
  await nextTap()
  await type('Rotation')
  await press('Enter')
  assert.deepEqual(calls.slice(3), ['create Rotation in em', 'bind field,efield,new Rotation'])
})

const waysToClose: Array<{ way: string; close: () => Promise<void> }> = [
  { way: 'Done', close: () => click(named('Done')) },
  { way: 'Escape', close: () => press('Escape') },
  { way: 'a tap outside', close: () => click(() => document.querySelector<HTMLElement>('[data-concept-field-backdrop]')) },
]
for (const { way, close } of waysToClose) {
  void test(`${way} closes the field, which forgets its text and its Domain`, async () => {
    await openField()
    await type('Rotation')
    await click(domainBar)
    await click(domainRow('Vector calculus'))
    assert.match(nameOf(domainBar() ?? document.body), /Vector calculus/)
    await close()
    assert.ok(!field())
    assert.equal(domainBar(), undefined)
    await click(() => document.querySelector<HTMLButtonElement>('article button'))
    assert.equal(field()?.value, '')
    assert.match(nameOf(domainBar() ?? document.body), /Electromagnetism/)
  })
}

const waysToHide: Array<{ way: string; hide: () => Promise<void>; comeBack: () => Promise<void> }> = [
  { way: 'another article', hide: () => change({ title: 'Gradient' }), comeBack: () => change({ title: 'Curl' }) },
  { way: 'another phone screen or a challenge', hide: () => change({ active: false }), comeBack: () => change({ active: true }) },
]
for (const { way, hide, comeBack } of waysToHide) {
  void test(`${way} closes the field, and it stays closed on the way back`, async () => {
    await openField()
    await type('Rotation')
    await hide()
    assert.ok(!field())
    await comeBack()
    assert.ok(!field())
    assert.equal(line()?.textContent, 'Add to a concept…')
  })
}

void test('the Note pill opens the composer on an article that is not saved', async () => {
  await openPhone()
  await click(named('Add note'))
  assert.equal(document.querySelectorAll('textarea').length, 1)
  assert.deepEqual(stored, [])
})

void test('Show in graph on a bound concept closes the field and shows the concept', async () => {
  store('Curl', ['zeta'])
  await openField()
  await click(named('Show in graph: Zeta function'))
  assert.ok(!field())
  assert.deepEqual(calls, ['show zeta'])
})
