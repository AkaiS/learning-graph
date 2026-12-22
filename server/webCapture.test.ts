import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { parse } from 'node-html-parser'
import { articleParagraphs } from './articleText.ts'
import { extractWebArticle, NoArticleError, sanitizeAndStructureHtml } from './webCapture.ts'

const long = (s: string) => `${s} `.repeat(6).trim()
const URL_ = 'https://blog.example.com/posts/raft'

const PAGE = `<!doctype html><html><head><title>Raft explained | Example Blog</title>
<meta property="og:site_name" content="Example Blog"></head><body>
<nav><a href="/">Home</a> <a href="/about">About</a></nav>
<script>window.stolen = document.cookie</script>
<article>
  <h1>Raft explained</h1>
  <p class="byline">By Ada Lovelace</p>
  <div>
    <p id="intro" onclick="evil()" style="color:red">${long('Raft is a consensus algorithm that is designed to be easy to understand.')}
      <a href="/terms">terms</a> <a href="javascript:alert(1)">bad link</a> <a href="mailto:a@b.c">mail</a></p>
    <img src="/diagram.png" onerror="alert(1)" srcset="/big.png 2x">
    <iframe src="https://evil.example/frame"></iframe>
    <style>p { display: none }</style>
    <h2>Leader election</h2>
    <p>${long('A server starts an election when it hears nothing from a leader for an election timeout.')}</p>
    <ul>
      <li>${long('Followers respond to requests from leaders and candidates.')}</li>
      <li><p>${long('Candidates ask every other server for a vote in the new term.')}</p></li>
      <li>${long('Leaders send heartbeats to keep their authority.')}<ul><li>${long('A heartbeat is an empty AppendEntries call.')}</li></ul></li>
    </ul>
    <h3>Terms</h3>
    <div>${long('Terms act as a logical clock in Raft and are numbered with consecutive integers.')}</div>
    <form action="/steal"><input name="password"><button>Go</button></form>
    <svg><script>alert(1)</script></svg>
  </div>
</article>
<footer>${long('Copyright Example Blog. All rights reserved by the authors of this blog.')}</footer>
</body></html>`

const article = extractWebArticle(PAGE, URL_)

await test('extractWebArticle strips scripts, handlers, frames, styles, forms, and unsafe URLs', () => {
  for (const banned of ['<script', 'onclick', 'onerror', '<iframe', '<style', '<form', '<input', '<svg', 'javascript:', 'mailto:', 'srcset', 'style=', 'stolen', 'class=']) {
    assert.ok(!article.html.toLowerCase().includes(banned), `${banned} survived`)
  }
  const root = parse(article.html)
  assert.equal(root.querySelector('a[href="https://blog.example.com/terms"]')?.text, 'terms')
  assert.equal(root.querySelector('img')?.getAttribute('src'), 'https://blog.example.com/diagram.png')
  assert.ok(!root.querySelector('#intro'), 'the page’s own ids are dropped')
})

await test('extractWebArticle keeps the article metadata', () => {
  assert.equal(article.siteName, 'Example Blog')
  assert.equal(article.byline, 'By Ada Lovelace')
  assert.match(article.title, /Raft explained/)
  assert.equal(article.contentHash, createHash('sha256').update(article.html).digest('hex'))
  assert.deepEqual(extractWebArticle(PAGE, URL_), article, 'the same page gives the same html and hash')
})

await test('each heading opens a <section>, the lead stays outside, and h1 becomes h2', () => {
  const root = parse(article.html)
  assert.ok(!root.querySelector('h1'))
  const sections = root.querySelectorAll('section')
  assert.deepEqual(
    sections.map((s) => s.childNodes.find((n) => 'tagName' in n)?.toString().slice(0, 4)),
    ['<h2>', '<h3>'],
  )
  assert.equal(root.childNodes.find((n) => 'tagName' in n && n.tagName === 'P')?.toString().slice(0, 2), '<p')
})

await test('every p and leaf li has a unique lgp-<n> id', () => {
  const ids = parse(article.html).querySelectorAll('[id]').map((el) => el.getAttribute('id') ?? '')
  assert.ok(ids.length >= 6)
  assert.ok(ids.every((id) => /^lgp-\d+$/.test(id)), ids.join(','))
  assert.equal(new Set(ids).size, ids.length)
  const root = parse(article.html)
  for (const el of root.querySelectorAll('p')) { assert.match(el.getAttribute('id') ?? '', /^lgp-\d+$/) }
  for (const li of root.querySelectorAll('li')) {
    const leaf = !li.querySelector('ul, ol, p')
    assert.equal(li.hasAttribute('id'), leaf, li.toString().slice(0, 60))
  }
})

await test('articleParagraphs reads a Web Source the way it reads a Wikipedia article', () => {
  const paragraphs = articleParagraphs(article.html)
  assert.deepEqual(
    paragraphs.map((p) => [p.section, p.text.split('.')[0]]),
    [
      ['Introduction', 'Raft is a consensus algorithm that is designed to be easy to understand'],
      ['Leader election', 'A server starts an election when it hears nothing from a leader for an election timeout'],
      ['Leader election', 'Followers respond to requests from leaders and candidates'],
      ['Leader election', 'Candidates ask every other server for a vote in the new term'],
      ['Leader election', 'A heartbeat is an empty AppendEntries call'],
      ['Terms', 'Terms act as a logical clock in Raft and are numbered with consecutive integers'],
    ],
  )
  assert.ok(paragraphs.every((p) => /^lgp-\d+$/.test(p.id)))
})

await test('a page with no readable article is refused', () => {
  assert.throws(() => extractWebArticle('<html><body></body></html>', URL_), NoArticleError)
})

const MATH_INPUT = `<p>Energy is <math data-latex="E = mc^2" data-foo="x" onerror="alert(1)" display="inline">E</math> here.
<span data-latex="not math" display="block">span</span></p>
<p><math display="block" data-latex="a &lt; b"><mi>a</mi><script>alert(1)</script><mo>&lt;</mo></math></p>`

await test('sanitizeAndStructureHtml keeps <math display data-latex> only when allowMath is set', () => {
  const root = parse(sanitizeAndStructureHtml(MATH_INPUT, { allowMath: true }))
  const [inline, block] = root.querySelectorAll('math')
  assert.deepEqual(inline.attributes, { 'data-latex': 'E = mc^2', display: 'inline' })
  assert.equal(inline.text, 'E')
  assert.deepEqual(block.attributes, { display: 'block', 'data-latex': 'a < b' })
  assert.equal(block.innerHTML, '', 'MathML children and scripts are dropped')
  assert.deepEqual(root.querySelector('span')?.attributes, {}, 'data-latex and display stay on <math> only')
  assert.ok(!root.toString().includes('alert'))

  const plain = parse(sanitizeAndStructureHtml(MATH_INPUT))
  assert.equal(plain.querySelector('math'), null)
  assert.ok(!plain.toString().includes('data-latex'))
})

await test('sanitizeAndStructureHtml numbers from firstParagraphNumber and drops relative URLs without a base', () => {
  const html = sanitizeAndStructureHtml('<h1>Top</h1><p id="x"><a href="/rel">rel</a> <a href="https://a.example/abs">abs</a></p><ul><li>item</li></ul>', {
    firstParagraphNumber: 7,
  })
  const root = parse(html)
  assert.deepEqual(root.querySelectorAll('[id]').map((el) => el.id), ['lgp-7', 'lgp-8'])
  assert.equal(root.querySelector('section > h2')?.text, 'Top')
  assert.equal(root.querySelector('a:not([href])')?.text, 'rel')
  assert.equal(root.querySelector('a[href]')?.getAttribute('href'), 'https://a.example/abs')
  assert.equal(sanitizeAndStructureHtml('<p><a href="/rel">rel</a></p>', { baseUrl: URL_ }), '<p id="lgp-1"><a href="https://blog.example.com/rel">rel</a></p>')
})

await test('sanitizeAndStructureHtml keeps LaTeX with a colon in data-latex and still strips unsafe attributes', () => {
  const html = sanitizeAndStructureHtml(
    String.raw`<p>Map <math data-latex="f: A \to B">f</math>, ratio <math data-latex="a:b">a</math>, and <math data-latex="x := y">x</math>.
<a href="javascript:alert(1)" data-foo="bar">link</a></p><p data-latex="x" display="block">plain</p>`,
    { allowMath: true },
  )
  const root = parse(html)
  assert.deepEqual(root.querySelectorAll('math').map((m) => m.getAttribute('data-latex')), [String.raw`f: A \to B`, 'a:b', 'x := y'])
  assert.deepEqual(root.querySelector('a')?.attributes, {})
  assert.deepEqual(root.querySelectorAll('p').map((p) => Object.keys(p.attributes)), [['id'], ['id']])
})

await test('sanitizeAndStructureHtml keeps a block formula whose only content is its data-latex', () => {
  for (const input of [
    '<math display="block" data-latex="E = mc^2"></math>',
    '<div><p>First.</p><math display="block" data-latex="E = mc^2"><mi>E</mi></math><p>Second.</p></div>',
  ]) {
    const math = parse(sanitizeAndStructureHtml(input, { allowMath: true })).querySelector('p[id^="lgp-"] > math')
    assert.equal(math?.getAttribute('data-latex'), 'E = mc^2', input)
    assert.equal(math?.getAttribute('display'), 'block', input)
  }
})
