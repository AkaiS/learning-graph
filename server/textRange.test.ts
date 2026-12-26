import assert from 'node:assert/strict'
import test from 'node:test'
import { registerHooks } from 'node:module'
import { JSDOM } from 'jsdom'
import { findTextRange } from '../shared/textRange.ts'

function setup(body: string) {
  const { window } = new JSDOM(`<!doctype html><body>${body}</body>`)
  const doc = window.document
  return { doc, find: (quote: string, scope: Element = doc.body) => findTextRange(scope, quote, () => doc.createRange()) }
}

await test('findTextRange finds a quote across inline elements and collapsed whitespace', () => {
  const { doc, find } = setup('<p id="lgp-1">Raft is a <b>consensus</b>\n   algorithm that is easy.</p>')
  const range = find('is a consensus algorithm')
  assert.ok(range)
  assert.equal(range.toString(), 'is a consensus\n   algorithm')
  assert.equal(range.startContainer.parentElement, doc.getElementById('lgp-1'))
})

await test('findTextRange finds the shown text, not the same words in script data', () => {
  const { doc, find } = setup('<script>const text = "Knees bend first."</script><p>Knees bend first.</p>')
  assert.equal(find('Knees bend first.')?.startContainer.parentElement, doc.querySelector('p'))
})

await test('findTextRange skips citation markers', () => {
  const { find } = setup('<p>Current flows<sup class="reference">[1]</sup> through the wire.</p>')
  assert.equal(find('Current flows through the wire.')?.toString(), 'Current flows[1] through the wire.')
})

await test('findTextRange matches a rendered formula by its LaTeX token', () => {
  const { doc, find } = setup('<p>So <span class="lg-math" data-latex="V = IR">V=IR</span> holds.</p>')
  const range = find(String.raw`So \(V = IR\) holds.`)
  assert.ok(range)
  assert.equal(range.startContainer.nodeType, doc.TEXT_NODE)
  assert.equal(range.toString(), 'So V=IR holds.')
})

await test('findTextRange searches only inside the given scope and returns null when absent', () => {
  const { doc, find } = setup('<p id="a">first paragraph</p><p id="b">second paragraph</p>')
  const scope = doc.getElementById('b')
  assert.ok(scope)
  assert.equal(find('first paragraph', scope), null)
  assert.equal(find('second paragraph', scope)?.toString(), 'second paragraph')
  assert.equal(find('   '), null)
})

await test('findTextRange reads the start of a table cell, a list item and a <br> as whitespace', () => {
  const { doc, find } = setup('<table><tr id="r"><th>GET</th><td>Yes</td><td>No</td></tr></table><p id="p">one<br>two</p><ul id="u"><li>red</li><li>blue</li></ul>')
  assert.equal(find('GET Yes No', doc.getElementById('r') ?? undefined)?.toString(), 'GETYesNo')
  assert.equal(find('GETYes'), null)
  assert.equal(find('one two')?.toString(), 'onetwo')
  assert.equal(find('red blue')?.toString(), 'redblue')
})

await test('findTextRange skips hidden elements, such as a table\'s sort key', () => {
  const { find } = setup('<p>Open <span style="display:none">Y</span>system <span style="color: red; display: none;">N</span>here</p>')
  assert.equal(find('Open system here')?.toString(), 'Open Ysystem Nhere')
  assert.equal(find('Y'), null)
  assert.equal(find('N'), null)
})

await test('findTextRange reads an image in a table cell as its alt text, and no other image', () => {
  const { doc, find } = setup('<table><tr id="r"><td>Open</td><td><img alt="Green tick"><span style="display:none">Y</span></td></tr></table><p id="p"><img alt="Coast redwood">Coast redwood trees</p>')
  const range = find('Open Green tick')
  assert.ok(range)
  assert.equal(range.endContainer, doc.querySelector('td + td'), 'the range ends after the image')
  assert.equal(find('Coast redwood Coast redwood'), null)
  assert.equal(find('Coast redwood trees')?.toString(), 'Coast redwood trees')
})

await test('findTextRange reads the start of a <div> as whitespace', () => {
  const { find } = setup('<table><tr><th><div>Donor</div><div>Recipient</div></th></tr></table>')
  assert.equal(find('Donor Recipient')?.toString(), 'DonorRecipient')
  assert.equal(find('DonorRecipient'), null)
})

registerHooks({
  resolve(specifier, context, next) {
    if (specifier.startsWith('@/')) { return next(new URL(`../src/${specifier.slice(2)}.ts`, import.meta.url).href, context) }
    if (specifier.startsWith('.') && context.parentURL?.includes('/src/') && !/\.[cm]?[jt]sx?$/.test(specifier)) { return next(`${specifier}.ts`, context) }
    return next(specifier, context)
  },
})

interface HighlightModule {
  setVerifiedHighlights: (root: HTMLElement, passages: Array<{ quote: string; paragraphId?: string }>) => number
}

function isHighlightModule(m: unknown): m is HighlightModule {
  return typeof m === 'object' && m !== null && 'setVerifiedHighlights' in m && typeof m.setVerifiedHighlights === 'function'
}

await test('setVerifiedHighlights marks a definition in a section, and a row in a table, not the whole container', async () => {
  const { window } = new JSDOM(`<!doctype html><body><section id="sec1"><h2>Definitions</h2>
      <dl><dt>Latency</dt><dd>The time delay between the cause and the effect of some physical change.</dd></dl>
      <p id="other">This paragraph was not verified.</p></section>
    <div id="wrap"><p>Text in a wrapper with an id of its own.</p></div>
    <table id="osi"><tbody><tr><th>Layer</th><th>Name</th><th>Function</th></tr>
      <tr id="l7"><td>7</td><td>Application</td><td>High-level protocols such as for resource sharing.</td></tr>
      <tr id="l6"><td>6</td><td>Presentation</td><td>Translation of data between a networking service and an application.</td></tr></tbody></table></body>`)
  Object.assign(globalThis, { document: window.document, Node: window.Node, CSS: { escape: (s: string) => s } })
  const highlight: unknown = await import(new URL('../src/components/reader-pane/passageHighlight.ts', import.meta.url).href)
  assert.ok(isHighlightModule(highlight))
  const { setVerifiedHighlights } = highlight
  const found = setVerifiedHighlights(window.document.body, [
    { paragraphId: 'sec1', quote: 'The time delay between the cause and the effect' },
    { paragraphId: 'wrap', quote: 'Text in a wrapper' },
    { paragraphId: 'osi', quote: '6 Presentation Translation of data' },
  ])
  assert.equal(found, 3)
  const marked = [...window.document.querySelectorAll('[data-lg-verified]')].map((el) => el.id || el.tagName)
  assert.deepEqual(marked, ['DD', 'P', 'l6'])
})
