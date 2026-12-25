import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { JSDOM } from 'jsdom'
import { composedHtml, snapshotPage } from './pageSnapshot.ts'

function open(body: string, url = 'https://portal.test/s/2/p/3') {
  const { window } = new JSDOM(`<!doctype html><title>Course</title><body>${body}</body>`, { url })
  Object.assign(globalThis, { document: window.document, Node: window.Node, getComputedStyle: window.getComputedStyle.bind(window) })
  return window
}

const compact = (html: string) => html.replaceAll(/\s+/g, ' ')

function element(doc: Document, selector: string): Element {
  const found = doc.querySelector(selector)
  assert.ok(found, selector)
  return found
}

beforeEach(() => { Reflect.deleteProperty(globalThis, 'chrome') })

await test('shadow DOM content is read in place, with its slots filled and fallbacks kept', () => {
  const { document } = open('<x-card><b slot="term">Plank hold</b> definition</x-card>')
  element(document, 'x-card').attachShadow({ mode: 'open' }).innerHTML =
    '<style>b { color: red }</style><h3><slot name="term"></slot></h3><p><slot></slot></p><p><slot name="none">No picture</slot></p>'
  const before = document.documentElement.outerHTML
  assert.match(compact(composedHtml(document)), /<x-card><h3><b slot="term">Plank hold<\/b><\/h3><p> definition<\/p><p>No picture<\/p><\/x-card>/)
  assert.equal(document.documentElement.outerHTML, before)
})

await test('a closed shadow root is read through chrome.dom', () => {
  const { document } = open('<x-lesson></x-lesson>')
  const host = element(document, 'x-lesson')
  const closed = host.attachShadow({ mode: 'closed' })
  closed.innerHTML = '<p>Closed lesson text</p>'
  assert.doesNotMatch(composedHtml(document), /Closed lesson text/)
  Object.assign(globalThis, { chrome: { dom: { openOrClosedShadowRoot: (el: Element) => (el === host ? closed : null) } } })
  assert.match(composedHtml(document), /<x-lesson><p>Closed lesson text<\/p><\/x-lesson>/)
})

await test('text that is not on the screen is marked hidden, and what the learner typed is left out', () => {
  const { document } = open('<style>.menu { display: none }</style><div class="menu">Menu</div><div hidden style="display: block">Shown</div><textarea>private</textarea><script>track()</script>')
  const html = composedHtml(document)
  assert.match(html, /<div class="menu" hidden="">Menu<\/div>/)
  assert.match(html, /<div style="display: block">Shown<\/div>/)
  assert.doesNotMatch(html, /private|track/)
})

await test('the snapshot waits until the content stops changing', async () => {
  const { document } = open('<main>Loading</main>')
  setTimeout(() => { element(document, 'main').textContent = 'Lesson text' }, 300)
  const snapshot = await snapshotPage(document)
  assert.equal(snapshot?.title, 'Course')
  assert.match(snapshot?.html ?? '', /<main>Lesson text<\/main>/)
})

await test('after the address changes, content of the page before it is not taken for the new page', async () => {
  const { document, history } = open('<main>Page three</main>')
  await snapshotPage(document)
  history.pushState(null, '', '/s/2/p/4')
  setTimeout(() => { element(document, 'main').textContent = 'Page four' }, 1200)
  const snapshot = await snapshotPage(document)
  assert.equal(snapshot?.url, 'https://portal.test/s/2/p/4')
  assert.match(snapshot?.html ?? '', /Page four/)
})

await test('no snapshot when the address changes during the read', async () => {
  const { document, history } = open('<main>Page three, second visit</main>')
  setTimeout(() => history.pushState(null, '', '/s/2/p/4'), 200)
  assert.equal(await snapshotPage(document), null)
})
