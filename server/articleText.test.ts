import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { NodeType, parse } from 'node-html-parser'
import type { HTMLElement, Node, TextNode } from 'node-html-parser'
import {
  FOLDED_SECTIONS,
  formatMath,
  isDisplayMathElement,
  normalize,
  parseMathDataLatex,
  parseMathDataMw,
  SKIPPED_SECTIONS,
} from '../shared/articleText.ts'
import { articleParagraphs } from './articleText.ts'

function isText(node: Node): node is TextNode {
  return node.nodeType === NodeType.TEXT_NODE
}

function isElement(node: Node): node is HTMLElement {
  return node.nodeType === NodeType.ELEMENT_NODE
}

function readerSearchText(parsoidHtml: string, paragraphId: string): string {
  const root = parse(parsoidHtml)
  for (const el of root.querySelectorAll('math')) {
    const about = el.getAttribute('about')
    const holder = !el.hasAttribute('data-mw') && about ? root.querySelector(`[about="${about}"][data-mw]`) : el
    const latex = parseMathDataLatex(el.getAttribute('data-latex')) ?? parseMathDataMw(holder?.getAttribute('data-mw'))
    if (!latex) { continue }
    const display = isDisplayMathElement(el)
    const attrs = display
      ? `class="lg-math lg-math-display" data-latex="${escapeAttr(latex)}" data-display="block"`
      : `class="lg-math" data-latex="${escapeAttr(latex)}"`
    el.replaceWith(`<span ${attrs}>rendered-katex</span>`)
  }

  const para = root.querySelector(`[id="${paragraphId}"]`)
  assert.ok(para, `paragraph ${paragraphId} not found`)

  let text = ''
  const push = (ch: string) => {
    const space = /\s/.test(ch)
    if (space && (text.length === 0 || text.endsWith(' '))) { return }
    text += space ? ' ' : ch
  }
  const visit = (node: Node) => {
    if (isText(node)) {
      for (const ch of node.text) { push(ch) }
      return
    }
    if (!isElement(node)) { return }
    if (node.tagName === 'STYLE' || node.tagName === 'SCRIPT') { return }
    if ((node.tagName === 'SUP' && node.classList.contains('reference')) || node.classList.contains('mw-ref')) {
      return
    }
    if (node.classList.contains('lg-math')) {
      const latex = node.getAttribute('data-latex') ?? ''
      const token = formatMath(latex, Boolean(node.getAttribute('data-display')))
      for (const ch of token) { push(ch) }
      return
    }
    for (const child of node.childNodes) { visit(child) }
  }
  visit(para)
  return text.trimEnd()
}

function escapeAttr(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')
}

void describe('shared/articleText', () => {
  void it('normalizes whitespace runs and trims', () => {
    assert.equal(normalize('  foo\n\t  bar   baz \r\n '), 'foo bar baz')
    assert.equal(normalize('   '), '')
  })

  void it('parses Parsoid data-mw math attributes', () => {
    const valid = JSON.stringify({ name: 'math', body: { extsrc: '  E = m c^2 \n ' } })
    assert.equal(parseMathDataMw(valid), 'E = m c^2')
    assert.equal(parseMathDataMw(JSON.stringify({ name: 'ref', body: { extsrc: 'x' } })), null)
    assert.equal(parseMathDataMw(JSON.stringify({ name: 'math', body: { extsrc: '   ' } })), null)
    assert.equal(parseMathDataMw(JSON.stringify({ name: 'math', body: null })), null)
    assert.equal(parseMathDataMw('not-json'), null)
    assert.equal(parseMathDataMw(null), null)
    assert.equal(parseMathDataMw(undefined), null)
  })

  void it('parses data-latex math attributes', () => {
    assert.equal(parseMathDataLatex('  x^2 \n + 1 '), 'x^2 + 1')
    assert.equal(parseMathDataLatex('   '), null)
    assert.equal(parseMathDataLatex(null), null)
    assert.equal(parseMathDataLatex(undefined), null)
  })

  void it('formats inline and display math delimiters', () => {
    assert.equal(formatMath('x^2', false), String.raw`\(x^2\)`)
    assert.equal(formatMath('x^2', true), String.raw` \[x^2\] `)
  })

  void it('keeps SKIPPED_SECTIONS as a superset of FOLDED_SECTIONS', () => {
    for (const section of FOLDED_SECTIONS) {
      assert.ok(SKIPPED_SECTIONS.has(section), `expected SKIPPED_SECTIONS to include "${section}"`)
    }
    assert.ok(SKIPPED_SECTIONS.has('see also'))
    assert.ok(!FOLDED_SECTIONS.has('see also'))
  })
})

void describe('server and reader article text parity', () => {
  void it('produces identical normalized text for inline, display, template math, and citations', () => {
    const inlineMw = escapeAttr(JSON.stringify({ name: 'math', body: { extsrc: ' V = I  R ' } }))
    const displayMw = escapeAttr(JSON.stringify({ name: 'math', body: { extsrc: 'E =\n  mc^2' } }))
    const templateMw = escapeAttr(
      JSON.stringify({ name: 'math', body: { extsrc: String.raw`\nabla \cdot \mathbf{E} = \frac{\rho}{\varepsilon_0}` } }),
    )

    const parsoidHtml = `
      <section>
        <h2>Laws</h2>
        <p id="mwInline">
          Ohm's law   states that
          <math data-mw="${inlineMw}">V = IR</math><sup class="reference">[1]</sup>
          for ohmic conductors.<span class="mw-ref">[2]</span>
        </p>
        <p id="mwDisplay">
          Mass–energy equivalence is written as
          <math display="block" data-mw="${displayMw}">E = mc^2</math>
          in special relativity.
        </p>
        <p id="mwTemplate">
          <span about="#mwt9" data-mw="${templateMw}"></span>
          Gauss's law in differential form:
          <math about="#mwt9" class="mwe-math-element-block">div E</math>
        </p>
      </section>
      <section>
        <h2>References</h2>
        <p id="mwRef">This reference paragraph is long enough to be extracted if not skipped.</p>
      </section>
      <section>
        <h2>See also</h2>
        <p id="mwSeeAlso">This see-also paragraph is also long enough to be extracted if not skipped.</p>
      </section>
    `

    const paragraphs = articleParagraphs(parsoidHtml)
    assert.deepEqual(
      paragraphs.map((p) => p.id),
      ['mwInline', 'mwDisplay', 'mwTemplate'],
    )

    assert.equal(paragraphs[0].text, String.raw`Ohm's law states that \(V = I R\) for ohmic conductors.`)
    assert.equal(paragraphs[1].text, String.raw`Mass–energy equivalence is written as \[E = mc^2\] in special relativity.`)
    assert.equal(
      paragraphs[2].text,
      String.raw`Gauss's law in differential form: \[\nabla \cdot \mathbf{E} = \frac{\rho}{\varepsilon_0}\]`,
    )

    for (const para of paragraphs) {
      const readerText = readerSearchText(parsoidHtml, para.id)
      assert.equal(readerText, para.text, `parity mismatch for ${para.id}`)
      assert.ok(readerText.includes(normalize(para.text)))
    }
  })

  void it('reads data-latex before data-mw, as parsed PDFs write it', () => {
    const mw = escapeAttr(JSON.stringify({ name: 'math', body: { extsrc: 'wrong' } }))
    const html = `
      <section>
        <h2>Results</h2>
        <p id="lgp-1">The energy is <math data-latex="E = m c^2">E</math> for a body at rest.</p>
        <p id="lgp-2">The integral <math display="block" data-latex=" \\int_0^1 x\\,dx " data-mw="${mw}">x</math> is one half.</p>
        <p id="lgp-3">An empty <math data-latex="  " data-mw="${mw}">fallback</math> attribute falls back to data-mw.</p>
      </section>
    `
    const paragraphs = articleParagraphs(html)
    assert.deepEqual(paragraphs.map((p) => p.text), [
      String.raw`The energy is \(E = m c^2\) for a body at rest.`,
      String.raw`The integral \[\int_0^1 x\,dx\] is one half.`,
      String.raw`An empty \(wrong\) attribute falls back to data-mw.`,
    ])
    for (const para of paragraphs) { assert.equal(readerSearchText(html, para.id), para.text, `parity mismatch for ${para.id}`) }
  })

  void it('strips inline <style> and <script> elements from paragraph text', () => {
    const html = `
      <section>
        <p id="mwOsm">
          <b>Osmosis</b> (<style>.mw-parser-output .IPA-label-small{font-size:85%}</style>from Greek) is the spontaneous net movement of solvent molecules.<script>ignored()</script>
        </p>
      </section>
    `
    const paragraphs = articleParagraphs(html)
    assert.equal(paragraphs.length, 1)
    assert.equal(paragraphs[0].text, 'Osmosis (from Greek) is the spontaneous net movement of solvent molecules.')
    assert.equal(readerSearchText(html, 'mwOsm'), paragraphs[0].text)
  })
})
