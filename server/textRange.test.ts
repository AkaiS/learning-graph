import assert from 'node:assert/strict'
import test from 'node:test'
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
