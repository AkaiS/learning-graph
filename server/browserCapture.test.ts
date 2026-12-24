import assert from 'node:assert/strict'
import test from 'node:test'
import { DefuddleClass } from 'defuddle/node'
import { JSDOM } from 'jsdom'
import { parse } from 'node-html-parser'
import { articleParagraphs } from './articleText.ts'
import { extractBrowserPage } from './browserCapture.ts'
import { NoArticleError } from './webCapture.ts'

const URL_ = 'https://pages-delivery.nasm.org/s/2/o/2/a/8/p/3'
const COURSE = 'Certified Personal Trainer, 7th Edition'
const CHAPTER = 'The Modern State of Health and Fitness'
const LESSON = 'Evidence of Muscular Dysfunction and Increased Injury'
const TERM = 'Shoulder pinch pattern'
const DEFINITION = 'An invented label for a shoulder that complains when the arm travels overhead.'

const LESSON_TEXT = `<h3>SHOULDER DYSFUNCTION</h3>
<p>In this invented lesson the shoulder is a busy joint that trades steadiness for reach. A <strong>shoulder pinch pattern</strong> can follow long hours at a desk.</p>
<h3>RELATED MUSCLES</h3>
<p>The made-up survey for this lesson counted many desk workers with stiff shoulders and tired necks.</p>
<ul><li>Upper back</li><li>Rear shoulder</li></ul>`
const CARD = `<div><div>${TERM}</div><button aria-label="Show definition">+</button><div>${DEFINITION}</div></div>`
const BAR = `<div><div><span>CHAPTER 1</span><span>|</span><span>${CHAPTER}</span></div><div><span>LESSON 4</span><span>|</span><span>${LESSON}</span></div></div>`
const SELECTOR = '<div><a href="1">1</a><a href="2">2</a><a href="3" aria-current="page">3</a></div>'

function page({ bar = BAR, lesson = LESSON_TEXT, card = `<aside>${CARD}</aside>`, selector = SELECTOR, title = COURSE } = {}) {
  return `<!doctype html><html><head><title>${title}</title></head><body><div id="root">${bar}<div><div>${lesson}</div>${card}</div>${selector}</div></body></html>`
}

const read = (parts: Parameters<typeof page>[0], url = URL_) => {
  const { article, coursePlace } = extractBrowserPage(page(parts), url)
  return { article, place: coursePlace, text: parse(article.html).text.replaceAll(/\s+/g, ' ').trim() }
}

const PLACE = {
  course: COURSE,
  chapter: { number: 1, title: CHAPTER },
  lesson: { number: 4, title: LESSON },
  page: 3,
  pageTitle: 'Shoulder Dysfunction',
}

const variants = {
  'label, separator and name in separate elements': {},
  'label and name in one text': { bar: `<header><div>CHAPTER 1 | ${CHAPTER}</div><div>LESSON 4 | ${LESSON}</div></header>` },
  'a flat bar whose separator is drawn by CSS': { bar: `<div><b>CHAPTER 1</b><span>${CHAPTER}</span><b>LESSON 4</b><span>${LESSON}</span></div>` },
  'the unit number in its own element': { bar: `<div><p>Chapter <b>1</b></p><p>${CHAPTER}</p></div><div><p>Lesson <b>4</b></p><p>${LESSON}</p></div>` },
  'a table of contents that lists other lessons': {
    bar: `<nav><ul><li>Chapter 1 | ${CHAPTER}</li><li>Lesson 3 | Another Invented Lesson</li><li>Lesson 4 | ${LESSON}</li><li>Lesson 5 | One More</li></ul></nav>${BAR}`,
  },
  'a selector of buttons in a nav': {
    selector: '<nav aria-label="Pages"><button>‹</button><button>1</button><button>2</button><button aria-current="true">3</button><button>Next</button></nav>',
  },
  'a selector whose current page is not a link': { selector: '<footer><a href="1">1</a> <a href="2">2</a> <span>3</span></footer>' },
  'a selector of plain elements that marks no page': { selector: '<div><div>1</div><div>2</div><div>3</div></div>' },
  'a selector with hidden labels': {
    selector: '<div><a href="1"><span>Page</span> 1</a><a href="2"><span>Page</span> 2</a><a href="3" aria-current="page"><span>Page</span> <i>3</i></a></div>',
  },
  'a card of paragraphs': { card: `<div><p><strong>${TERM}</strong></p><p>${DEFINITION}</p></div>` },
  'a card in one element': { card: `<div><strong>${TERM}</strong> <span aria-hidden="true">add</span> <span>${DEFINITION}</span></div>` },
  'a definition list with a heading': { card: `<div><h4>Glossary</h4><dl><dt>${TERM}</dt><dd>${DEFINITION}</dd></dl></div>` },
  'a definition hidden until the card opens': { card: `<aside><button>${TERM} <span>+</span></button><div hidden>${DEFINITION}</div></aside>` },
} satisfies Record<string, Parameters<typeof page>[0]>

for (const [name, parts] of Object.entries(variants)) {
  await test(`a NASM page with ${name} gives its place, its lesson text and its key term`, () => {
    const { article, place, text } = read(parts)
    assert.deepEqual(place, PLACE)
    assert.equal(article.title, 'Lesson 4, page 3: Shoulder Dysfunction')
    assert.match(text, /trades steadiness for reach/)
    assert.match(text, /Upper back Rear shoulder|Upper backRear shoulder/, 'a short list is lesson text')
    assert.match(text, /RELATED MUSCLES/)
    assert.doesNotMatch(text, /CHAPTER 1|LESSON 4/i)
    const paragraphs = parse(article.html).querySelectorAll('p')
    assert.ok(paragraphs.every((p) => !/^[\d\s‹›|]*(next)?$/i.test(p.text)), `leftover page selector in ${article.html}`)
    assert.match(article.html, new RegExp(`<h2>Key terms</h2><p id="lgp-\\d+"><strong>${TERM}</strong>: ${DEFINITION}</p>`))
    assert.equal(text.split(DEFINITION).length, 2, 'the definition is there once')
  })
}

await test('the page number comes from the selector before the URL, and from the URL without a selector', () => {
  const marked2 = '<div><a href="1">1</a><a href="2" aria-current="page">2</a><a href="3">3</a></div>'
  assert.equal(read({ selector: marked2 }).place?.page, 2)
  assert.equal(read({ selector: '' }).place?.page, 3)
  assert.equal(read({ selector: '' }, 'https://pages-delivery.nasm.org/lesson').place?.page, null)
})

await test('a NASM page that shows no parts gives an empty place, never a guess', () => {
  const lesson = '<p>Chapter 1 covers invented material and lesson 9 returns to it with more invented detail for the reader.</p>'
  assert.deepEqual(read({ bar: '', selector: '', card: '', lesson, title: '' }, 'https://learn.nasm.org/start').place, {
    course: '', chapter: null, lesson: null, page: null, pageTitle: '',
  })
  const bareLesson = `<div><span>CHAPTER 1</span><span>|</span><span>${CHAPTER}</span></div><div><span>LESSON 4</span></div>`
  assert.deepEqual(read({ bar: bareLesson }).place?.lesson, { number: 4, title: '' }, 'the first heading is not the lesson name')
})

await test('a lesson table keeps its numbers', () => {
  const lesson = `${LESSON_TEXT}<table><tr><td>1</td><td>2</td><td>3</td></tr></table>`
  assert.match(read({ lesson, selector: '' }).article.html, /<td>1<\/td> <td>2<\/td> <td>3<\/td>/)
})

await test('without a glossary card the lesson has no Key terms section', () => {
  const { article } = read({ card: '' })
  assert.doesNotMatch(article.html, /Key terms/)
  assert.match(article.html, /A <strong>shoulder pinch pattern<\/strong> can follow/)
})

await test('two cards in one list each keep their own definition', () => {
  const second = 'An invented habit of letting the shoulder blades drift forward during a long day.'
  const lesson = `${LESSON_TEXT}<p>People who type all day may also show a <em>forward drift</em> in this story.</p>`
  const card = `<dl><dt>${TERM}</dt><dd>${DEFINITION}</dd><dt>Forward drift</dt><dd>${second}</dd></dl>`
  const terms = parse(read({ lesson, card }).article.html).querySelectorAll('section').at(-1)?.querySelectorAll('p').map((p) => p.text)
  assert.deepEqual(terms, [`${TERM}: ${DEFINITION}`, `Forward drift: ${second}`])
})

await test('every paragraph of a capture can be cited', () => {
  const paragraphs = articleParagraphs(read({}).article.html)
  assert.ok(paragraphs.some((p) => p.text === `${TERM}: ${DEFINITION}`))
  assert.ok(paragraphs.every((p) => /^lgp-\d+$/.test(p.id)))
})

await test('a page on another host has no place and Defuddle takes its article', () => {
  const html = `<html><head><title>Clocks | Blog</title><meta property="og:site_name" content="Blog"></head><body><nav><a href="/">Home</a></nav><article><h1>Clocks</h1>${'<p>Invented prose about clocks that drift apart, and the messages that bring them together again.</p>'.repeat(4)}</article></body></html>`
  const { article, coursePlace } = extractBrowserPage(html, 'https://nasm.org.example.com/p/3')
  assert.equal(coursePlace, null)
  assert.equal(article.siteName, 'Blog')
  assert.match(article.title, /^Clocks/)
  assert.doesNotMatch(article.html, /Home/)
})

await test('a page with no text is refused', () => {
  assert.throws(() => extractBrowserPage('<html><head><title>T</title></head><body><div><button></button></div></body></html>', 'https://blog.test/x'), NoArticleError)
})

await test('extraction makes no network request, also on a host whose Defuddle extractor would fetch', async (t) => {
  const requests: Array<unknown> = []
  t.mock.method(globalThis, 'fetch', (...args: Array<unknown>) => {
    requests.push(args[0])
    return Promise.reject(new Error('refused'))
  })
  const html = '<html><head><title>Video</title></head><body><p>An invented page about a video of a moving shoulder.</p></body></html>'
  const video = 'https://www.youtube.com/watch?v=abcdefghijk'
  for (const url of [video, 'https://x.com/someone/status/1234567890', 'https://www.reddit.com/r/test/comments/abc123/title/', URL_]) {
    try { extractBrowserPage(html, url) }
    catch (error) { assert.ok(error instanceof NoArticleError) }
  }
  assert.deepEqual(requests, [])
  await new DefuddleClass(new JSDOM(html).window.document, { url: video }).parseAsync()
  assert.notEqual(requests.length, 0, 'the same page does fetch through Defuddle’s asynchronous path')
})
