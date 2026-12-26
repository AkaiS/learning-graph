import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { JSDOM } from 'jsdom'
import type { Root } from 'react-dom/client'
import type { Domain, GraphNode, Source } from '@/api'

const { window: dom } = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' })
Object.assign(globalThis, {
  window: dom,
  document: dom.document,
  Element: dom.Element,
  HTMLElement: dom.HTMLElement,
  Node: dom.Node,
  NodeFilter: dom.NodeFilter,
  CustomEvent: dom.CustomEvent,
  MutationObserver: dom.MutationObserver,
  DOMRect: dom.DOMRect,
  getComputedStyle: dom.getComputedStyle,
  ResizeObserver: class { observe() {} unobserve() {} disconnect() {} },
  requestAnimationFrame: (fn: () => void) => setTimeout(fn, 0),
  cancelAnimationFrame: clearTimeout,
  IS_REACT_ACT_ENVIRONMENT: true,
})

// React checks for a DOM when it loads, so it loads after the globals above.
const { act, useEffect, useState } = await import('react')
const { createRoot } = await import('react-dom/client')
const { ConceptCatalogContext } = await import('@/hooks/useConceptCatalog')
const { SourceActionsContext } = await import('@/hooks/useSourceActions')
const { emitSourcesChanged } = await import('@/lib/sourcesSignal')
const { SaveButton } = await import('@/components/reader-pane/SaveButton')
const { destinationLabel, savedToText, useSaveSource } = await import('@/components/reader-pane/useSaveSource')

const TITLE = 'Vector field'
const LOADING = 'Loading where this article is saved'
const FAILED = /Could not load where this article is saved/
const concept = (id: string, term: string, articleTitle: string | null = null): GraphNode => ({
  id, term, articleTitle, x: 0, y: 0, createdAt: '', understoodAt: null, lastUnderstandingCheck: null, autoResolveWikipedia: false,
})
const domainOf = (id: string, name: string, memberIds: Array<string>): Domain => ({ id, name, memberIds, centerId: memberIds[0] ?? '', boundary: {} })
const sourceBoundTo = (nodeIds: Array<string>): Source => ({ id: 's1', title: TITLE, addedAt: '', nodeIds, kind: 'wikipedia', wikipediaTitle: TITLE })

const curl = concept('curl', 'Curl', 'Curl (mathematics)')
const flux = concept('flux', 'Magnetic flux', 'Magnetic flux')
const domains = [domainOf('em', 'Electromagnetism', ['flux', 'field']), domainOf('calc', 'Vector calculus', ['curl', 'flux'])]

// What the server holds, and the actions App would send to it.
let stored: Array<Source> = []
let calls: Array<string> = []
let saveFails = false
let listFails = false
let listReady = Promise.resolve()
const noop = () => {}

globalThis.fetch = async () => {
  await listReady
  return listFails ? Response.json({ error: 'list failed' }, { status: 500 }) : Response.json(stored)
}

// Stands in for GET /api/graph: the concepts the page has, and how the load that brings them went.
type GraphStatus = 'loading' | 'loaded' | 'failed'
let graphAnswers: (status: GraphStatus, nodes: Array<GraphNode>) => void = noop

function bind(nodeIds: Array<string>) {
  stored = [sourceBoundTo(nodeIds)]
  emitSourcesChanged()
}

function Bar({ initialNodes, initialGraph }: { initialNodes: Array<GraphNode>; initialGraph: GraphStatus }) {
  const [nodes, setNodes] = useState(initialNodes)
  const [graphStatus, setGraphStatus] = useState(initialGraph)
  useEffect(() => {
    graphAnswers = (status, ns) => {
      setGraphStatus(status)
      setNodes(ns)
    }
  }, [])
  const catalog = {
    nodes,
    graphStatus,
    reloadGraph: () => {
      calls.push('reload graph')
      setGraphStatus('loading')
    },
    activeDomainMemberIds: new Set(domains[0].memberIds),
    createConcept: async () => null,
    deleteConcept: async () => {},
  }
  const actions = {
    open: () => {},
    saveArticle: async (title: string) => {
      calls.push(`save ${title}`)
      if (saveFails) { return null }
      if (stored.length === 0) { bind([]) }
      return stored[0]
    },
    setConcepts: async (_: Source, nodeIds: Array<string>) => {
      calls.push(`bind ${nodeIds.join()}`)
      bind(nodeIds)
    },
    newConcept: async (_: Source, domainId?: string | null) => {
      calls.push(`new concept in ${domainId}`)
      const node = concept('new', TITLE, TITLE)
      setNodes((ns) => [...ns, node])
      bind([...stored[0].nodeIds, node.id])
      return node
    },
  }
  return (
    <ConceptCatalogContext value={catalog}>
      <SourceActionsContext value={actions}>
        <Control />
      </SourceActionsContext>
    </ConceptCatalogContext>
  )
}

function Control() {
  const save = useSaveSource(TITLE)
  return <SaveButton save={save} domains={domains} activeDomainId="em" onShowInGraph={(id) => calls.push(`show ${id}`)} />
}

let root: Root
const settle = () => act(async () => { await new Promise((done) => { setTimeout(done, 20) }) })
async function open(nodes: Array<GraphNode>, graph: GraphStatus = 'loaded') {
  await act(async () => root.render(<Bar initialNodes={nodes} initialGraph={graph} />))
  await settle()
}
async function graphAnswer(status: GraphStatus, nodes: Array<GraphNode>) {
  await act(async () => graphAnswers(status, nodes))
  await settle()
}

const buttons = () => [...document.querySelectorAll('button')]
const nameOf = (el: Element) => el.getAttribute('aria-label') ?? el.textContent ?? ''
const barButtons = () => [...document.querySelectorAll('#root button')].map(nameOf)
const barText = () => document.querySelector('#root')?.textContent ?? ''
const panel = () => document.querySelector('[role="dialog"]')
function button(name: string | RegExp): HTMLButtonElement {
  const found = buttons().find((b) => (typeof name === 'string' ? nameOf(b) === name : name.test(nameOf(b))))
  assert.ok(found, `button ${name} among ${buttons().map(nameOf).join(' | ')}`)
  return found
}
async function click(name: string | RegExp) {
  await act(async () => button(name).click())
  await settle()
}

beforeEach(() => {
  stored = []
  calls = []
  saveFails = false
  listFails = false
  listReady = Promise.resolve()
  const container = document.querySelector('#root')
  assert.ok(container)
  root = createRoot(container)
})
afterEach(() => act(async () => root.unmount()))

void test('the label names the place and counts the other concepts', () => {
  const source = sourceBoundTo([])
  assert.equal(destinationLabel({ kind: 'unsaved', target: null }), 'Sources')
  assert.equal(destinationLabel({ kind: 'unsaved', target: curl }), 'Curl')
  assert.equal(destinationLabel({ kind: 'saved', source, concepts: [] }), 'Sources')
  assert.equal(destinationLabel({ kind: 'saved', source, concepts: [curl] }), 'Curl')
  assert.equal(destinationLabel({ kind: 'saved', source, concepts: [curl, flux, flux] }), 'Curl +2')
})

void test('the full text lists each concept with all its domains', () => {
  assert.equal(savedToText([], domains), 'Saved to Sources')
  assert.equal(
    savedToText([curl, flux, concept('x', 'Loose')], domains),
    'Saved to Curl (Vector calculus), Magnetic flux (Electromagnetism, Vector calculus), Loose',
  )
})

void test('with no concept for the article, one click saves it to Sources only', async () => {
  await open([curl])
  assert.deepEqual(barButtons(), ['Save to Sources', 'Choose where to save'])
  await click('Save to Sources')
  assert.deepEqual(calls, ['save Vector field'])
  assert.deepEqual(barButtons(), ['Saved to Sources'])
})

void test('with a concept named after the article, one click saves the article and binds it', async () => {
  await open([curl, concept('field', 'vector field')])
  await click('Save to vector field')
  assert.deepEqual(calls, ['save Vector field', 'bind field'])
  assert.deepEqual(barButtons(), ['Saved to vector field (Electromagnetism)'])
})

void test('a concept with another name, bound to the article, does not take the place of the namesake', async () => {
  // Binding gave "Rotation" the article, as the server does for a concept that has none.
  await open([concept('rotation', 'Rotation', TITLE), concept('field', TITLE)])
  await click('Save to Vector field')
  assert.deepEqual(calls, ['save Vector field', 'bind field'])
})

void test('a concept for the article can be skipped with Sources only', async () => {
  await open([concept('field', TITLE)])
  await click('Choose where to save')
  assert.ok(!panel()?.textContent?.includes('New concept'))
  await click(/^Sources only/)
  assert.deepEqual(calls, ['save Vector field'])
  assert.deepEqual(barButtons(), ['Saved to Sources'])
})

void test('a new concept goes to the chosen domain, not the active one', async () => {
  await open([curl])
  await click('Choose where to save')
  const select = document.querySelector('select')
  assert.ok(select)
  assert.equal(select.value, 'em')
  assert.deepEqual([...select.options].map((o) => o.text), ['Electromagnetism', 'Vector calculus', 'No domain'])
  await act(async () => {
    select.value = 'calc'
    select.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  await click(/^New concept/)
  assert.deepEqual(calls, ['save Vector field', 'new concept in calc'])
  assert.equal(panel(), null)
  assert.match(barButtons().join(), /^Saved to Vector field/)
})

void test('a new concept can join no domain', async () => {
  await open([curl])
  await click('Choose where to save')
  const select = document.querySelector('select')
  assert.ok(select)
  await act(async () => {
    select.value = ''
    select.dispatchEvent(new dom.Event('change', { bubbles: true }))
  })
  await click(/^New concept/)
  assert.deepEqual(calls, ['save Vector field', 'new concept in null'])
})

void test('a failed save shows no success and binds nothing', async () => {
  saveFails = true
  await open([concept('field', TITLE)])
  await click('Save to Vector field')
  assert.deepEqual(calls, ['save Vector field'])
  assert.deepEqual(barButtons(), ['Save to Vector field', 'Choose where to save'])
  assert.equal(button('Save to Vector field').disabled, false)
})

void test('two clicks before the save ends save once', async () => {
  await open([curl])
  await act(async () => {
    button('Save to Sources').click()
    button('Save to Sources').click()
  })
  await settle()
  assert.deepEqual(calls, ['save Vector field'])
})

void test('nothing can be saved until the sources list has loaded', async () => {
  stored = [sourceBoundTo(['curl'])]
  let finishList = noop
  listReady = new Promise((done) => { finishList = done })
  await open([curl])
  assert.deepEqual(barButtons(), [LOADING])
  assert.equal(button(LOADING).disabled, true)
  finishList()
  await settle()
  assert.deepEqual(barButtons(), ['Saved to Curl (Vector calculus)'])
})

void test('until the graph has loaded, a saved article is not called "Saved to Sources"', async () => {
  stored = [sourceBoundTo(['curl'])]
  await open([], 'loading')
  assert.deepEqual(barButtons(), [LOADING])
  assert.equal(button(LOADING).disabled, true)
  await graphAnswer('loaded', [curl])
  assert.deepEqual(barButtons(), ['Saved to Curl (Vector calculus)'])
})

void test('when the graph does not load, nothing can be saved, and Retry loads only the graph', async () => {
  await open([], 'loading')
  await graphAnswer('failed', [])
  assert.deepEqual(barButtons(), ['Retry'])
  assert.match(barText(), FAILED)
  let listRequests = 0
  const serve = globalThis.fetch
  globalThis.fetch = (...args) => {
    listRequests++
    return serve(...args)
  }
  await click('Retry')
  globalThis.fetch = serve
  assert.deepEqual(calls, ['reload graph'])
  assert.equal(listRequests, 0)
  assert.deepEqual(barButtons(), [LOADING])
  await graphAnswer('loaded', [concept('field', TITLE)])
  assert.deepEqual(barButtons(), ['Save to Vector field', 'Choose where to save'])
})

void test('when the sources list does not load, a saved article is not offered for saving, and Retry loads the list', async () => {
  stored = [sourceBoundTo(['curl'])]
  listFails = true
  await open([curl])
  assert.deepEqual(barButtons(), ['Retry'])
  assert.match(barText(), FAILED)
  await click('Retry')
  assert.deepEqual(barButtons(), ['Retry'])
  listFails = false
  await click('Retry')
  assert.deepEqual(barButtons(), ['Saved to Curl (Vector calculus)'])
  assert.deepEqual(calls, [])
})

void test('a stored save whose list reload fails says that the place is not known', async () => {
  await open([curl])
  listFails = true
  await click('Save to Sources')
  assert.deepEqual(calls, ['save Vector field'])
  assert.deepEqual(barButtons(), ['Retry'])
  assert.match(barText(), FAILED)
  listFails = false
  await click('Retry')
  assert.deepEqual(barButtons(), ['Saved to Sources'])
})

void test('an unbind whose list reload fails leaves no concept shown as current, and nothing to bind', async () => {
  stored = [sourceBoundTo(['curl'])]
  await open([curl, flux])
  await click(/^Saved to Curl/)
  listFails = true
  await click(/^CurlVector/)
  assert.deepEqual(calls, ['bind '])
  assert.equal(document.querySelectorAll('[aria-pressed="true"]').length, 0)
  assert.deepEqual([...new Set(buttons().map(nameOf))], ['Retry'])
  listFails = false
  await click('Retry')
  assert.deepEqual(barButtons(), ['Saved to Sources'])
})

void test('while the list reloads after a bind, the control keeps naming the last known place', async () => {
  stored = [sourceBoundTo(['curl'])]
  await open([curl, flux])
  let finishList = noop
  listReady = new Promise((done) => { finishList = done })
  await act(async () => bind(['curl', 'flux']))
  await settle()
  assert.deepEqual(barButtons(), ['Saved to Curl (Vector calculus)'])
  finishList()
  await settle()
  assert.equal(document.querySelector('#root button')?.textContent, 'Curl +1')
})

void test('while the list reloads after a save, the article cannot be saved again', async () => {
  await open([curl])
  let finishList = noop
  listReady = new Promise((done) => { finishList = done })
  await click('Save to Sources')
  assert.equal(button('Save to Sources').disabled, true)
  finishList()
  await settle()
  assert.deepEqual(barButtons(), ['Saved to Sources'])
})

void test('until the list has a change, a second click does not send the same change again', async () => {
  stored = [sourceBoundTo([])]
  await open([curl])
  await click('Saved to Sources')
  let finishList = noop
  listReady = new Promise((done) => { finishList = done })
  await click(/^CurlVector/)
  await click(/^CurlVector/)
  assert.deepEqual(calls, ['bind curl'])
  assert.equal(button(/^CurlVector/).disabled, false)
  finishList()
  await settle()
  await click(/^CurlVector/)
  assert.deepEqual(calls, ['bind curl', 'bind '])
})

void test('when saved, the panel binds and unbinds without closing and puts the namesake first in the label', async () => {
  const field = concept('field', TITLE)
  stored = [sourceBoundTo(['curl'])]
  await open([curl, flux, field])
  await click(/^Saved to Curl/)
  assert.equal(button(/^CurlVector/).getAttribute('aria-pressed'), 'true')
  assert.equal(button(/^Vector field/).getAttribute('aria-pressed'), 'false')

  await click(/^Vector field/)
  assert.deepEqual(calls, ['bind curl,field'])
  assert.ok(panel())
  assert.equal(button(/^Vector field/).getAttribute('aria-pressed'), 'true')
  assert.equal(document.querySelector('#root button')?.textContent, 'Vector field +1')

  await click(/^CurlVector/)
  await click('Show in graph: Vector field')
  assert.deepEqual(calls, ['bind curl,field', 'bind field', 'show field'])
  assert.equal(panel(), null)
})
