import assert from 'node:assert/strict'
import test from 'node:test'
import { parseArticleLink } from './articleLinks.ts'

await test('parseArticleLink decodes ./ article links and keeps the fragment', () => {
  assert.deepEqual(parseArticleLink("./Ohm's_law#History"), { kind: 'article', title: "Ohm's law", fragment: 'History' })
  assert.deepEqual(parseArticleLink('./Caf%C3%A9_au_lait'), { kind: 'article', title: 'Café au lait', fragment: undefined })
})

await test('parseArticleLink reads # links as in-page anchors', () => {
  assert.deepEqual(parseArticleLink('#cite_note-1'), { kind: 'anchor', id: 'cite_note-1' })
})

await test('parseArticleLink opens other links externally, adding https: to protocol-relative ones', () => {
  assert.deepEqual(parseArticleLink('//example.org/x'), { kind: 'external', url: 'https://example.org/x' })
  assert.deepEqual(parseArticleLink('https://archive.org/a'), { kind: 'external', url: 'https://archive.org/a' })
})

await test('parseArticleLink opens image links on Wikipedia', () => {
  assert.deepEqual(parseArticleLink("./File:Newton's_Cradle.jpg"), {
    kind: 'external',
    url: "https://en.wikipedia.org/wiki/File:Newton's_Cradle.jpg",
  })
  assert.deepEqual(parseArticleLink('./File:Caf%C3%A9.jpg'), {
    kind: 'external',
    url: 'https://en.wikipedia.org/wiki/File:Caf%C3%A9.jpg',
  })
})

await test('parseArticleLink ignores an empty href', () => {
  assert.equal(parseArticleLink(''), null)
})
