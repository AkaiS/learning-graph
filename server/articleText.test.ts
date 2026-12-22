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
  REMOVED_SELECTORS,
  SKIPPED_SECTIONS,
} from '../shared/articleText.ts'
import { JSDOM } from 'jsdom'
import { findTextRange } from '../shared/textRange.ts'
import { articleParagraphs, promptText, verbatimQuote } from './articleText.ts'
import type { Paragraph } from './articleText.ts'
import { SKIPPED_BOXES } from './elementText.ts'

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

function readerFinds(html: string, id: string, quote: string): string | null {
  const doc = new JSDOM(`<!doctype html><body>${html}</body>`).window.document
  doc.querySelectorAll(REMOVED_SELECTORS.join(', ')).forEach((el) => el.remove())
  const el = doc.getElementById(id)
  return el ? (findTextRange(el, quote, () => doc.createRange())?.toString() ?? null) : null
}

function assertReaderFindsAll(html: string, paragraphs: Array<Paragraph>) {
  for (const p of paragraphs) { assert.ok(readerFinds(html, p.id, p.text) !== null, `reader cannot find [${p.id}] ${p.text}`) }
}

const shown = (html: string) => articleParagraphs(html).map((p) => `[${p.id}] ${promptText(p)}`)

void describe('definition lists', () => {
  void it('labels each definition with its term, also when the definition does not repeat it', () => {
    const html = `
      <section><h2>Stages</h2>
        <dl id="dl1">
          <dt id="t1">Clinical disease</dt>
          <dd id="d1">One that has clinical consequences; in other words, the stage that produces symptoms.<sup class="mw-ref reference">[20]</sup></dd>
          <dt id="t2">Cure</dt>
          <dd id="d2">A cure is the end of a medical condition.</dd>
          <dd id="d3">Remission is a temporary end to the signs of a disease.</dd>
          <dt id="t3">Pathosis</dt><dt id="t4">Pathology</dt>
          <dd id="d4">Both words are used as a synonym for disease.</dd>
        </dl>
      </section>`
    const paragraphs = articleParagraphs(html)
    assert.deepEqual(shown(html), [
      '[d1] Clinical disease: One that has clinical consequences; in other words, the stage that produces symptoms.',
      '[d2] Cure: A cure is the end of a medical condition.',
      '[d3] Cure: Remission is a temporary end to the signs of a disease.',
      '[d4] Pathosis / Pathology: Both words are used as a synonym for disease.',
    ])
    assert.equal(paragraphs[0].text, 'One that has clinical consequences; in other words, the stage that produces symptoms.')
    assert.equal(paragraphs[0].section, 'Stages')
    assertReaderFindsAll(html, paragraphs)
  })

  void it('leaves a hatnote out of a definition and keeps the text after it findable', () => {
    const html = `<dl><dt id="t">Recovery</dt>
      <dd id="d"><div role="note" class="hatnote">See also: <a>Convalescence</a></div>Recovery can refer to the repairing of physical processes.</dd></dl>`
    const paragraphs = articleParagraphs(html)
    assert.deepEqual(shown(html), ['[d] Recovery: Recovery can refer to the repairing of physical processes.'])
    assert.equal(readerFinds(html, 'd', paragraphs[0].text), 'Recovery can refer to the repairing of physical processes.')
  })

  void it('reads nested paragraphs, lists and definition lists once each, under the outer term', () => {
    const html = `<dl>
      <dt id="t">Predisease</dt>
      <dd id="d">One review proposed three criteria for predisease:
        <ul><li id="l1">a high risk for progression to disease</li><li id="l2">actionability for risk reduction</li></ul>
        These criteria are debated by clinicians.
        <p id="p1">A nested paragraph about the same term.</p>
        <dl><dt id="t2">Prodrome</dt><dd id="d2">An early sign that comes before a disease.</dd></dl>
      </dd></dl>`
    const paragraphs = articleParagraphs(html)
    assert.deepEqual(shown(html), [
      '[d] Predisease: One review proposed three criteria for predisease:',
      '[d] Predisease: These criteria are debated by clinicians.',
      '[l1] Predisease: a high risk for progression to disease',
      '[l2] Predisease: actionability for risk reduction',
      '[p1] Predisease: A nested paragraph about the same term.',
      '[d2] Prodrome: An early sign that comes before a disease.',
    ])
    const all = paragraphs.map((p) => p.text).join(' ')
    for (const p of paragraphs) { assert.equal(all.split(p.text).length, 2, `"${p.text}" is extracted twice`) }
    assertReaderFindsAll(html, paragraphs)
  })

  void it('uses the nearest ancestor id for a template <dd> that has none', () => {
    const html = `<dl id="dl"><dt id="t" about="#mwt1">Source Port<span>:</span> 16 bits</dt><span about="#mwt1">
      </span><dd about="#mwt1">This field identifies the sender's port.</dd>
      <dt id="u">Length</dt><dd>This field specifies the length of the datagram.</dd></dl>`
    const paragraphs = articleParagraphs(html)
    assert.deepEqual(shown(html), [
      "[dl] Source Port: 16 bits: This field identifies the sender's port.",
      '[dl] Length: This field specifies the length of the datagram.',
    ])
    assertReaderFindsAll(html, paragraphs)
  })

  void it('finds the term in the list before, when a hatnote split the definition list', () => {
    const html = `<dl id="a"><dt id="t0">Cure</dt><dd id="d0">A cure is the end of a medical condition.</dd><dt id="t">Flare-up</dt></dl>
      <span class="mw-empty-elt"></span><div class="hatnote">"Flareup" redirects here.</div>
      <dl id="b"><dd id="d">A flare-up can refer to the recurrence of symptoms.</dd></dl>`
    assert.deepEqual(shown(html).slice(1), ['[d] Flare-up: A flare-up can refer to the recurrence of symptoms.'])
  })

  void it('keeps an indented block without a term, with no label', () => {
    const mw = escapeAttr(JSON.stringify({ name: 'math', body: { extsrc: String.raw`\Delta U = Q - W + \mu N` } }))
    const html = `<p id="p">The first law of thermodynamics states that</p><dl id="dl"><dd id="d"><math display="block" data-mw="${mw}">x</math></dd></dl>`
    const paragraphs = articleParagraphs(html)
    assert.deepEqual(paragraphs[1], { id: 'd', section: 'Introduction', text: String.raw`\[\Delta U = Q - W + \mu N\]` })
  })
})

const row = (...cells: Array<string>) => `<tr>${cells.join('')}</tr>`
const th = (text: string, attrs = '') => `<th ${attrs}>${text}</th>`
const td = (text: string, attrs = '') => `<td ${attrs}>${text}</td>`

void describe('concept tables', () => {
  void it('reads a table that explains each row, one paragraph per row, cells labelled by column', () => {
    const html = `<section><h2>Layers</h2><table class="wikitable" id="tbl"><caption>OSI model</caption><tbody>
      <tr id="h">${th('Layer', 'colspan="3"')}${th('Protocol data unit')}${th('Function')}</tr>
      <tr id="r7">${th('Host layers', 'rowspan="2"')}${td('7')}${td('<a>Application</a>')}${td('Data', 'rowspan="2"')}${td('High-level protocols such as for resource sharing.<sup class="mw-ref reference">[1]</sup>')}</tr>
      <tr id="r6">${td('6')}${td('<a>Presentation</a>')}${td('Translation of data between a networking service and an application')}</tr>
      <tr id="r4">${th('Media layers')}${td('1')}${td('<a>Physical</a>')}${td('Bit')}${td('Transmission and reception of raw bit streams over a medium')}</tr>
    </tbody></table></section>`
    const paragraphs = articleParagraphs(html)
    assert.deepEqual(shown(html), [
      '[r7] Layer: Host layers | 7 | Application | Protocol data unit: Data | Function: High-level protocols such as for resource sharing.',
      '[r6] Layer: Host layers | 6 | Presentation | Protocol data unit: Data | Function: Translation of data between a networking service and an application',
      '[r4] Layer: Media layers | 1 | Physical | Protocol data unit: Bit | Function: Transmission and reception of raw bit streams over a medium',
    ])
    assert.equal(paragraphs[0].text, 'Host layers 7 Application Data High-level protocols such as for resource sharing.')
    assert.equal(paragraphs[1].text, '6 Presentation Translation of data between a networking service and an application', 'a rowspan cell from the row above is not this row’s text')
    assert.equal(paragraphs[1].section, 'Layers')
    assertReaderFindsAll(html, paragraphs)
  })

  void it('reads a property matrix whose cells repeat a few values', () => {
    const html = `<table class="wikitable sortable" id="tbl">
      ${row(th('Method'), th('RFC'), th('Safe'), th('Idempotent'), th('Cacheable'))}
      <tr id="get">${th('GET', 'scope="row"')}${td('<a>RFC 9110</a>')}${td('Yes')}${td('Yes')}${td('Yes')}</tr>
      <tr id="post">${th('POST', 'scope="row"')}${td('<a>RFC 9110</a>')}${td('No')}${td('No')}${td('Yes')}</tr>
      <tr id="put">${th('PUT', 'scope="row"')}${td('<a>RFC 9110</a>')}${td('No')}${td('Yes')}${td('No')}</tr>
    </table>`
    assert.deepEqual(shown(html), [
      '[get] Method: GET | RFC: RFC 9110 | Safe: Yes | Idempotent: Yes | Cacheable: Yes',
      '[post] Method: POST | RFC: RFC 9110 | Safe: No | Idempotent: No | Cacheable: Yes',
      '[put] Method: PUT | RFC: RFC 9110 | Safe: No | Idempotent: Yes | Cacheable: No',
    ])
    assertReaderFindsAll(html, articleParagraphs(html))
  })

  void it('joins stacked header rows per column and treats a full-width header as a title', () => {
    const html = `<table id="tbl">
      ${row(th('Vitamin losses', 'colspan="3"'))}
      ${row(th('Vitamin', 'rowspan="2"'), th('Is the substance lost?', 'colspan="2"'))}
      ${row(th('In water'), th('In air'))}
      <tr id="a">${td('Vitamin A')}${td('no')}${td('partially')}</tr>
      <tr id="c">${td('Vitamin C')}${td('yes')}${td('yes')}</tr>
      <tr id="d">${td('Vitamin D')}${td('no')}${td('no')}</tr>
      <tr id="k">${td('Vitamin K')}${td('no')}${td('no')}</tr>
    </table>`
    assert.equal(shown(html)[1], '[c] Vitamin: Vitamin C | Is the substance lost? – In water: yes | Is the substance lost? – In air: yes')
  })

  void it('uses the table id for rows that have none, and reads <pre> cells as text', () => {
    const html = `<table id="tbl">${row(th('Type'), th('Description'), th('Syntax'))}
      ${row(td('bool'), td('A value that is either true or false'), td('<pre>True\nFalse</pre>'))}
      ${row(td('str'), td('An immutable sequence of Unicode code points'), td('<pre>\'Wiki\'<span>x</span></pre>'))}</table>`
    const paragraphs = articleParagraphs(html)
    assert.deepEqual(paragraphs.map((p) => [p.id, p.text]), [
      ['tbl', 'bool A value that is either true or false True False'],
      ['tbl', "str An immutable sequence of Unicode code points 'Wiki'x"],
    ])
    assertReaderFindsAll(html, paragraphs)
  })

  const prose = 'A sentence of more than six words that explains the row.'
  const explained = (attrs: string, wrap = (t: string) => t) =>
    wrap(`<table ${attrs}>${row(th('Name'), th('Meaning'))}<tr id="x1">${td('Alpha')}${td(prose)}</tr><tr id="x2">${td('Beta')}${td(prose)}</tr></table>`)

  void it('reads that table when nothing marks it as a box', () => {
    assert.equal(articleParagraphs(explained('class="wikitable"')).length, 2)
  })

  for (const [name, html] of [
    ['an infobox', explained('class="infobox vevent"')],
    ['a navbox', explained('class="navbox"')],
    ['a sidebar', explained('class="sidebar"')],
    ['a maintenance banner', explained('class="box-Citations metadata ambox"')],
    ['a table inside a figure', explained('', (t) => `<figure>${t}</figure>`)],
    ['a table inside a navbox', explained('', (t) => `<div class="navbox">${t}</div>`)],
    ['a presentation table', explained('role="presentation"')],
    ['a table that holds another table', explained('', (t) => `<table>${row(th('A'), th('B'))}${row(td(prose), td(t))}${row(td(prose), td(prose))}</table>`)],
    ['a table in a skipped section', explained('', (t) => `<section><h2>References</h2>${t}</section>`)],
    ['a table without a header row', `<table>${row(td('Alpha'), td(prose))}${row(td('Beta'), td(prose))}</table>`],
    ['a tree chart', `<table class="tree-chart">${row(td(''), td('<a>Behaviorism</a>'), td(''))}${row(td('<a>Classical</a>'), td(''), td('<a>Operant</a>'))}${row(td(''), td(prose), td(''))}</table>`],
    ['a one-row table', `<table>${row(th('Name'), th('Meaning'))}${row(td('Alpha'), td(prose))}</table>`],
    ['a number table', `<table class="wikitable">${row(th('Month'), th('Jan'), th('Feb'), th('Mar'))}
      ${row(th('Record high °F (°C)'), td('72(22)'), td('78(26)'), td('86(30)'))}${row(th('Mean maximum °F (°C)'), td('60.4(15.8)'), td('60.7(15.9)'), td('70.3(21.3)'))}
      ${row(th('Average precipitation inches (mm)'), td('3.64(92)'), td('3.19(81)'), td('4.29(109)'))}</table>`],
    ['a directory of names', `<table class="wikitable sortable">${row(th('Venue'), th('Events'), th('Capacity'), th('Status'))}
      ${row(td('<a>Parc des Princes</a>'), td('Football'), td('48,583'), td('Existing', 'rowspan="3"'))}
      ${row(td('<a>Stade Roland Garros</a>'), td('Tennis'), td('36,000'))}${row(td('<a>Grand Palais</a>'), td('Fencing'), td('8,000'))}
      ${row(td('<a>Les Invalides</a>'), td('Archery'), td('8,000'), td('Temporary'))}</table>`],
    ['a results table', `<table class="wikitable">${row(th('Year', 'rowspan="2"'), th('Host', 'rowspan="2"'), th('Final', 'colspan="3"'))}${row(th('Champions'), th('Score'), th('Runners-up'))}
      ${row(th('<a>1930</a>'), td('<a>Uruguay</a>'), td('<a>Uruguay</a>'), td('<a>4–2</a>'), td('<a>Argentina</a>'))}
      ${row(th('<a>1934</a>'), td('<a>Italy</a>'), td('<a>Italy</a>'), td('<a>2–1</a>'), td('<a>Czechoslovakia</a>'))}
      ${row(th('<a>1938</a>'), td('<a>France</a>'), td('<a>Italy</a>'), td('<a>4–2</a>'), td('<a>Hungary</a>'))}</table>`],
    ['a grid of linked symbols', `<table>${row(th('Group'), th('1'), th('2'), th('18'))}
      ${row(th('Period 1'), td('<a>Hydrogen 1 H</a>'), td(''), td('<a>Helium 2 He</a>'))}${row(th('2'), td('<a>Lithium 3 Li</a>'), td('<a>Beryllium 4 Be</a>'), td('<a>Neon 10 Ne</a>'))}</table>`],
    ['a proper-noun list table', `<table class="wikitable">${row(th('Region'), th('Members'))}
      ${row(td('Europe'), td('France, Germany, Italy, Spain, Poland, Sweden'))}
      ${row(td('Asia'), td('Japan, South Korea, India, Thailand, Vietnam, Indonesia'))}</table>`],
    ['an infobox whose data-mw holds an inner class attribute', `<table class="infobox" data-mw="${escapeAttr(JSON.stringify({ body: { html: '<span class="Z3988"></span>' } }))}">${row(th('Name'), th('Meaning'))}${row(td('Alpha'), td(prose))}${row(td('Beta'), td(prose))}</table>`],
  ] as const) {
    void it(`reads nothing from ${name}`, () => {
      assert.deepEqual(articleParagraphs(html), [])
    })
  }

  void it('keeps a table caption on the first row and collapses repeated column headers', () => {
    const html = `<table id="osi" class="wikitable">
      <caption>OSI model</caption>
      ${row(th('Layer', 'colspan="3"'), th('Function'))}
      <tr id="l7">${td('Host layers', 'rowspan="2"')}${td('7')}${td('Application')}${td('High-level protocols such as for resource sharing or remote file access.')}</tr>
      <tr id="l6">${td('6')}${td('Presentation')}${td('Translation of data between a networking service and an application.')}</tr>
    </table>`
    const rows = articleParagraphs(html)
    assert.equal(rows.length, 2)
    assert.equal(rows[0].caption, 'OSI model')
    assert.equal(rows[1].caption, undefined)
    assert.equal(promptText(rows[0]), 'Layer: Host layers | 7 | Application | Function: High-level protocols such as for resource sharing or remote file access.')
    assert.equal(promptText(rows[1]), 'Layer: Host layers | 6 | Presentation | Function: Translation of data between a networking service and an application.')
    assert.equal(verbatimQuote(rows[1], promptText(rows[1]))?.quote, rows[1].text)
  })
})

void describe('verbatimQuote', () => {
  const [definition] = articleParagraphs('<dl><dt id="t">Clinical disease</dt><dd id="d">One that has clinical consequences for the patient.</dd></dl>')
  const html = `<table id="tbl">${row(th('Name'), th('Best'), th('Notes'))}
    <tr id="m">${td('Merge sort')}${td('n log n')}${td('Highly parallelizable and stable in most implementations.')}</tr>
    <tr id="q">${td('Quicksort')}${td('n log n')}${td('Usually done in place with a small stack.')}</tr></table>`
  const [merge] = articleParagraphs(html)

  void it('returns a quote of the text unchanged', () => {
    assert.equal(verbatimQuote(definition, 'One that has clinical consequences')?.quote, 'One that has clinical consequences')
    assert.equal(verbatimQuote(merge, 'Merge sort n log n')?.quote, 'Merge sort n log n')
  })

  void it('drops a label and cell separators that were copied from the prompt', () => {
    assert.equal(verbatimQuote(definition, 'Clinical disease: One that has clinical consequences for the patient.')?.quote, 'One that has clinical consequences for the patient.')
    assert.equal(verbatimQuote(merge, 'Notes: Highly parallelizable and stable')?.quote, 'Highly parallelizable and stable')
    assert.equal(verbatimQuote(merge, promptText(merge))?.quote, merge.text)
    const acrossCells = verbatimQuote(merge, 'Name: Merge sort | Best: n log n')?.quote
    assert.equal(acrossCells, 'Merge sort n log n')
    assert.equal(readerFinds(html, 'm', acrossCells ?? ''), 'Merge sortn log n', 'the reader finds it across cells with no whitespace between them')
  })

  void it('returns null for text the paragraph does not hold, and for a label alone', () => {
    assert.equal(verbatimQuote(definition, 'One that has no consequences'), null)
    assert.equal(verbatimQuote(definition, 'Clinical disease'), null)
    assert.equal(verbatimQuote(merge, 'Usually done in place'), null)
  })
})

void describe('text the reader and the server must read alike', () => {
  void it('skips a citation whose data-mw holds a class attribute of its own', () => {
    const mw = escapeAttr(JSON.stringify({ name: 'ref', body: { html: '<span class="Z3988"></span>' } }))
    const html = `<p id="p">A decision that was reaffirmed in 2021.<sup class="mw-ref reference" data-mw="${mw}"><a>[24]</a></sup> Variation can still be found.</p>`
    const [p] = articleParagraphs(html)
    assert.equal(p.text, 'A decision that was reaffirmed in 2021. Variation can still be found.')
    assert.ok(readerFinds(html, 'p', p.text))
  })

  void it('reads a <br> as whitespace', () => {
    const html = '<p id="p">Request has<br>payload body, and the response has one too.</p>'
    const [p] = articleParagraphs(html)
    assert.equal(p.text, 'Request has payload body, and the response has one too.')
    assert.equal(readerFinds(html, 'p', p.text), 'Request haspayload body, and the response has one too.')
  })
})

void describe('text the reader removes or hides', () => {
  void it('reads no text from furniture the reader removes, also inside a cell or a definition', () => {
    const html = `<section><h2>Systems</h2>
      <table class="wikitable" id="t1">
        <tr><th>System</th><th>Description</th></tr>
        <tr id="r1"><td>Alpha</td><td><div role="navigation">v · t · e</div>Alpha systems exchange both matter and energy with surroundings.</td></tr>
        <tr id="r2"><td>Beta</td><td><span class="metadata">hidden meta</span>Beta systems exchange <span class="mw-empty-elt">unrendered</span>only energy with surroundings.</td></tr>
      </table>
      <div role="navigation"><table class="wikitable" id="t2">
        <tr><th>Topic</th><th>Summary</th></tr>
        <tr id="r3"><td>Nav A</td><td>This navigation summary explains a related topic in prose words.</td></tr>
        <tr id="r4"><td>Nav B</td><td>This second navigation summary also explains a topic in prose words.</td></tr>
      </table>
      <dl><dt>Navigation</dt><dd id="navdd">Read further examples in other articles.</dd></dl></div>
      <p id="p">A paragraph <span class="noprint portal">Portal: Physics</span>keeps its own text only.</p>
    </section>`
    const paragraphs = articleParagraphs(html)
    assert.deepEqual(paragraphs.map((p) => [p.id, p.text]), [
      ['r1', 'Alpha Alpha systems exchange both matter and energy with surroundings.'],
      ['r2', 'Beta Beta systems exchange only energy with surroundings.'],
      ['p', 'A paragraph keeps its own text only.'],
    ])
    assertReaderFindsAll(html, paragraphs)
  })

  void it('skips every element the reader removes, as a box no paragraph is read from', () => {
    for (const selector of REMOVED_SELECTORS) { assert.ok(SKIPPED_BOXES.split(', ').includes(selector), selector) }
  })

  void it('skips a hidden sort key and reads a check mark in a cell as its alt text', () => {
    const tick = '<img alt="Green tick" src="tick.png"><span style="display:none">Y</span>'
    const cross = '<img alt="Red X" src="x.png"><span style="display: none;">N</span>'
    const html = `<table class="wikitable" id="tbl"><caption>Interactions of thermodynamic systems</caption>
      ${row(th('Type of system'), th('Mass flow'), th('Work'), th('Heat'))}
      <tr id="open">${td('Open')}${td(tick)}${td(tick)}${td(tick)}</tr>
      <tr id="closed">${td('Closed')}${td(cross)}${td(tick)}${td(tick)}</tr>
      <tr id="isolated">${td('Isolated')}${td(cross)}${td(cross)}${td(cross)}</tr></table>`
    const paragraphs = articleParagraphs(html)
    assert.deepEqual(paragraphs.map(promptText), [
      'Type of system: Open | Mass flow: Green tick | Work: Green tick | Heat: Green tick',
      'Type of system: Closed | Mass flow: Red X | Work: Green tick | Heat: Green tick',
      'Type of system: Isolated | Mass flow: Red X | Work: Red X | Heat: Red X',
    ])
    assertReaderFindsAll(html, paragraphs)
    assert.notEqual(readerFinds(html, 'closed', 'Red X Green tick'), null)
    assert.equal(readerFinds(html, 'closed', 'N'), null, 'the hidden sort key is not read')
  })

  void it('reads no alt text from an image outside a table cell, whose caption says the same', () => {
    const html = '<ul><li id="g"><img alt="Coast redwood" src="r.jpg"><div>Coast redwood trees grow along the Pacific coast.</div></li></ul>'
    assert.deepEqual(articleParagraphs(html).map((p) => p.text), ['Coast redwood trees grow along the Pacific coast.'])
  })
})

void describe('definition terms', () => {
  void it('does not give a term from a completed definition list to a standalone definition after it', () => {
    const html = `<section><h2>Laws</h2>
      <dl id="dl1"><dt id="t1">First law</dt><dd id="d1">Energy is conserved in an isolated thermodynamic system.</dd></dl>
      <div class="hatnote">See also: Second law</div>
      <dl id="dl2"><dd id="d2">This is an unrelated indented quotation or standalone remark.</dd></dl></section>`
    assert.deepEqual(shown(html), [
      '[d1] First law: Energy is conserved in an isolated thermodynamic system.',
      '[d2] This is an unrelated indented quotation or standalone remark.',
    ])
  })

  void it('reads a term written inside a paragraph, and does not take the term before it', () => {
    const html = `<dl id="dl1"><dt id="t1">Wrong term</dt><dd id="d1">First definition that is long enough to extract.</dd>
      <dt id="t2"><p>Real term</p></dt><dd id="d2">Second definition that belongs to Real term.</dd></dl>`
    assert.deepEqual(shown(html), [
      '[d1] Wrong term: First definition that is long enough to extract.',
      '[d2] Real term: Second definition that belongs to Real term.',
    ])
  })

  void it('reads the paragraphs and list items of a template <dd> by the nearest ancestor id', () => {
    const html = `<section><h2>Fields</h2><dl id="dl1"><dt>Checksum</dt>
      <dd><p>The checksum field is used for error-checking of the header and data.</p>
        <ul><li>If no checksum is generated by the transmitter, the field uses the value all-zeros.</li></ul></dd></dl></section>`
    const paragraphs = articleParagraphs(html)
    assert.deepEqual(shown(html), [
      '[dl1] Checksum: The checksum field is used for error-checking of the header and data.',
      '[dl1] Checksum: If no checksum is generated by the transmitter, the field uses the value all-zeros.',
    ])
    assertReaderFindsAll(html, paragraphs)
  })
})

const math = (latex: string) => `<math data-mw="${escapeAttr(JSON.stringify({ name: 'math', body: { extsrc: latex } }))}">x</math>`

void describe('short-cell concept tables', () => {
  void it('reads a table of formulas', () => {
    const html = `<section><h2>Potentials</h2><table class="wikitable" id="potentials">${row(th('Name'), th('Symbol'), th('Formula'), th('Natural variables'))}
      ${row(td('<a>Internal energy</a>'), td(math('U')), td(math(String.raw`\int T\,dS - p\,dV`)), td(math('S, V')))}
      ${row(td('<a>Enthalpy</a>'), td(math('H')), td(math('U + pV')), td(math('S, p')))}
      ${row(td('<a>Gibbs free energy</a>'), td(math('G')), td(math('U + pV - TS')), td(math('T, p')))}</table></section>`
    assert.deepEqual(articleParagraphs(html).map(promptText), [
      String.raw`Name: Internal energy | Symbol: \(U\) | Formula: \(\int T\,dS - p\,dV\) | Natural variables: \(S, V\)`,
      String.raw`Name: Enthalpy | Symbol: \(H\) | Formula: \(U + pV\) | Natural variables: \(S, p\)`,
      String.raw`Name: Gibbs free energy | Symbol: \(G\) | Formula: \(U + pV - TS\) | Natural variables: \(T, p\)`,
    ])
  })

  void it('reads a table whose cells give lowercase meanings and glosses', () => {
    const html = `<table class="wikitable" id="hu">${row(th('Case'), th('Meaning'), th('Suffix'), th('Example'), th('Meaning of the example'))}
      <tr id="nom">${td('<a>Nominative case</a>')}${td('subject')}${td('∅')}${td('<i>ház</i>')}${td('house (as a subject)')}</tr>
      <tr id="acc">${td('<a>Accusative case</a>')}${td('direct object')}${td('-ot/-et/-t')}${td('<i>házat</i>')}${td('house (as an object)')}</tr>
      <tr id="dat">${td('<a>Dative case</a>')}${td('indirect object')}${td('-nak/-nek')}${td('<i>háznak</i>')}${td('to the house')}</tr></table>`
    assert.equal(shown(html)[0], '[nom] Case: Nominative case | Meaning: subject | Suffix: ∅ | Example: ház | Meaning of the example: house (as a subject)')
    assert.equal(articleParagraphs(html).length, 3)
  })

  void it('reads a naming table whose rowspan cells leave rows of two lowercase names', () => {
    const html = `<table class="wikitable" id="acid">${row(th('Anion prefix'), th('Anion suffix'), th('Acid prefix'), th('Acid suffix'), th('Anion'), th('Acid'))}
      <tr id="per">${td('per')}${td('ate', 'rowspan="2"')}${td('per')}${td('ic acid', 'rowspan="2"')}${td('<a>perchlorate</a> (ClO4−)')}${td('<a>perchloric acid</a> (HClO4)')}</tr>
      <tr id="ate">${td('')}${td('')}${td('<a>chlorate</a> (ClO3−)')}${td('<a>chloric acid</a> (HClO3)')}</tr>
      <tr id="hypo">${td('hypo')}${td('ite')}${td('hypo')}${td('ous acid')}${td('<a>hypochlorite</a> (ClO−)')}${td('<a>hypochlorous acid</a> (HClO)')}</tr></table>`
    assert.deepEqual(shown(html), [
      '[per] Anion prefix: per | Anion suffix: ate | Acid prefix: per | Acid suffix: ic acid | Anion: perchlorate (ClO4−) | Acid: perchloric acid (HClO4)',
      '[ate] Anion suffix: ate | Acid suffix: ic acid | Anion: chlorate (ClO3−) | Acid: chloric acid (HClO3)',
      '[hypo] Anion prefix: hypo | Anion suffix: ite | Acid prefix: hypo | Acid suffix: ous acid | Anion: hypochlorite (ClO−) | Acid: hypochlorous acid (HClO)',
    ])
  })

  void it('reads nothing from a directory whose repeated values stay in one column', () => {
    const html = `<table class="wikitable sortable" id="venues"><caption>Venue directory</caption>
      <thead><tr><th>Venue</th><th>City</th><th>Event</th><th>Status</th><th>Capacity</th></tr></thead>
      <tbody><tr id="a"><th scope="row">North Hall</th><td>London</td><td>Fencing</td><td>Existing</td><td>3,500</td></tr>
      <tr id="b"><th scope="row">South Hall</th><td>London</td><td>Judo</td><td>Existing</td><td>4,500</td></tr>
      <tr id="c"><th scope="row">West Hall</th><td>London</td><td>Boxing</td><td>Existing</td><td>5,500</td></tr></tbody></table>`
    assert.deepEqual(articleParagraphs(html), [])
  })
})

void describe('table grid', () => {
  void it('keeps a rowspan inside its row group', () => {
    const html = `<table id="tbl"><thead><tr><th>Concept</th><th>Explanation</th></tr></thead>
      <tbody><tr id="a"><th rowspan="2" scope="row">Invariant</th><td>A property that stays true throughout execution.</td></tr></tbody>
      <tbody><tr id="b"><th scope="row">Variant</th><td>A value that decreases on every iteration.</td></tr></tbody></table>`
    assert.deepEqual(shown(html), [
      '[a] Concept: Invariant | Explanation: A property that stays true throughout execution.',
      '[b] Concept: Variant | Explanation: A value that decreases on every iteration.',
    ])
  })

  void it('reads rowspan="0" as reaching the end of the row group', () => {
    const html = `<table id="tbl"><thead><tr><th>Concept</th><th>Explanation</th></tr></thead>
      <tbody><tr id="a"><th rowspan="0" scope="row">Invariant</th><td>A property that stays true throughout execution.</td></tr>
      <tr id="b"><td>For example, the loop keeps the processed items sorted.</td></tr></tbody></table>`
    assert.deepEqual(shown(html), [
      '[a] Concept: Invariant | Explanation: A property that stays true throughout execution.',
      '[b] Concept: Invariant | Explanation: For example, the loop keeps the processed items sorted.',
    ])
  })

  void it('labels a cell that spans columns with each of their headers, and a full-width cell with none', () => {
    const html = `<table class="wikitable" id="t1">${row(th('Algorithm'), th('Best'), th('Average'), th('Worst'), th('Notes'))}
      <tr id="r1">${td('Merge sort')}${td('O(n log n)', 'colspan="3"')}${td('Stable divide-and-conquer comparison sort algorithm.')}</tr>
      <tr id="r2">${td('Quicksort')}${td('O(n log n)', 'colspan="2"')}${td('O(n^2)')}${td('Usually done in place with a small auxiliary stack.')}</tr>
      <tr id="r3">${td('↑ If an excessive number of comparisons is made, the sort falls back to heapsort.', 'colspan="5"')}</tr></table>`
    assert.deepEqual(shown(html), [
      '[r1] Algorithm: Merge sort | Best / Average / Worst: O(n log n) | Notes: Stable divide-and-conquer comparison sort algorithm.',
      '[r2] Algorithm: Quicksort | Best / Average: O(n log n) | Worst: O(n^2) | Notes: Usually done in place with a small auxiliary stack.',
      '[r3] ↑ If an excessive number of comparisons is made, the sort falls back to heapsort.',
    ])
  })

  void it('reads a header row with an empty corner cell', () => {
    const html = `<table class="wikitable" id="t1"><tr id="h1"><td></td>${th('Safe')}${th('Idempotent')}${th('Cacheable')}</tr>
      <tr id="get">${th('GET')}${td('Yes')}${td('Yes')}${td('Yes')}</tr>
      <tr id="post">${th('POST')}${td('No')}${td('No')}${td('Yes')}</tr>
      <tr id="put">${th('PUT')}${td('No')}${td('Yes')}${td('No')}</tr></table>`
    assert.deepEqual(shown(html), [
      '[get] GET | Safe: Yes | Idempotent: Yes | Cacheable: Yes',
      '[post] POST | Safe: No | Idempotent: No | Cacheable: Yes',
      '[put] PUT | Safe: No | Idempotent: Yes | Cacheable: No',
    ])
  })

  void it('reads <div> lines in a cell apart, as the reader does', () => {
    const html = `<table class="wikitable" id="t1">${row(th('<div>Donor</div><div>Recipient</div>'), th('O'), th('A'))}
      <tr id="o">${th('O')}${td('Yes')}${td('Yes')}</tr><tr id="a">${th('A')}${td('No')}${td('Yes')}</tr></table>`
    const paragraphs = articleParagraphs(html)
    assert.equal(promptText(paragraphs[0]), 'Donor Recipient: O | O: Yes | A: Yes')
    assert.equal(readerFinds(html, 't1', 'Donor Recipient'), 'DonorRecipient')
  })
})

void describe('verbatimQuote and table cells', () => {
  const html = `<table class="wikitable" id="tbl">${row(th('Method'), th('Request has payload body'), th('Safe'), th('Idempotent'))}
    <tr id="get">${th('GET', 'scope="row" id="get-m"')}${td('Optional', 'id="get-body"')}${td('Yes', 'id="get-safe"')}${td('Yes', 'id="get-idem"')}</tr>
    <tr id="post">${th('POST', 'scope="row" id="post-m"')}${td('Yes', 'id="post-body"')}${td('No', 'id="post-safe"')}${td('No', 'id="post-idem"')}</tr></table>`
  const [get] = articleParagraphs(html)

  void it('carries each cell element\'s own id', () => {
    assert.deepEqual(get.labelled?.map((part) => part.id), ['get-m', 'get-body', 'get-safe', 'get-idem'])
  })

  void it('names the cell a quote of one cell lies in, and the row for a quote across cells', () => {
    assert.deepEqual(verbatimQuote(get, 'Idempotent: Yes'), { quote: 'Yes', id: 'get-idem' })
    assert.equal(readerFinds(html, 'get-idem', 'Yes'), 'Yes')
    assert.deepEqual(verbatimQuote(get, 'Safe: Yes | Idempotent: Yes'), { quote: 'Yes Yes', id: 'get' })
    assert.deepEqual(verbatimQuote(get, 'Yes'), { quote: 'Yes', id: 'get' }, 'a quote of the row text names the row')
  })

  void it('finds a quote in the row\'s own cell when a carried cell shows the same text first', () => {
    const p: Paragraph = {
      id: 'r2',
      section: 'Test',
      text: 'Yes Some explanation of the row.',
      labelled: [
        { label: 'Status: Yes', text: '' },
        { label: 'Status: ', text: 'Yes', id: 'r2-status' },
        { label: 'Notes: ', text: 'Some explanation of the row.' },
      ],
    }
    assert.deepEqual(verbatimQuote(p, 'Status: Yes'), { quote: 'Yes', id: 'r2-status' })
    assert.equal(verbatimQuote(p, 'Status: Yes | Status: '), null)
  })
})
