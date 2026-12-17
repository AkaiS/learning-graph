import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import { parse } from 'node-html-parser'
import { articleParagraphs } from './articleText.ts'
import { extractWebArticle, NoArticleError } from './webCapture.ts'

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
