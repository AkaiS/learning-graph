import assert from 'node:assert/strict'
import test from 'node:test'
import { extractWikipediaTitle, normalizeUrl, toSafeWebUrl } from '../shared/webUrl.ts'

await test('normalizeUrl gives one key per article URL', () => {
  const cases: Array<[string, string]> = [
    ['HTTPS://Blog.Example.COM/Posts/Raft/', 'https://blog.example.com/Posts/Raft'],
    ['https://blog.example.com/posts/raft#leader-election', 'https://blog.example.com/posts/raft'],
    ['https://blog.example.com/p?utm_source=x&b=2&a=1&fbclid=z&gclid=y&ref=hn&UTM_Medium=m', 'https://blog.example.com/p?a=1&b=2'],
    ['https://blog.example.com/', 'https://blog.example.com/'],
    ['https://blog.example.com', 'https://blog.example.com/'],
    ['http://example.com:80/a', 'http://example.com/a'],
    ['https://user:pw@example.com/a', 'https://example.com/a'],
    ['  https://example.com/a  ', 'https://example.com/a'],
  ]
  for (const [raw, key] of cases) { assert.equal(normalizeUrl(raw), key, raw) }
})

await test('normalizeUrl rejects anything but http and https', () => {
  for (const raw of ['javascript:alert(1)', 'file:///etc/passwd', 'ftp://example.com/a', 'data:text/html,hi', 'not a url', '']) {
    assert.throws(() => normalizeUrl(raw), raw)
  }
})

await test('extractWikipediaTitle finds English Wikipedia article titles', () => {
  const cases: Array<[string, string | null]> = [
    ['https://en.wikipedia.org/wiki/Raft_(algorithm)', 'Raft (algorithm)'],
    ['https://en.m.wikipedia.org/wiki/Paxos_(computer_science)#History', 'Paxos (computer science)'],
    ['https://en.wikipedia.org/wiki/Schr%C3%B6dinger_equation', 'Schrödinger equation'],
    ['https://en.wikipedia.org/w/index.php?title=Entropy&oldid=1', 'Entropy'],
    ['https://en.wikipedia.org/wiki/Special:Search?q=x', null],
    ['https://en.wikipedia.org/wiki/Talk:Entropy', null],
    ['https://en.wikipedia.org/wiki/', null],
    ['https://fr.wikipedia.org/wiki/Entropie', null],
    ['https://blog.example.com/wiki/Entropy', null],
    ['not a url', null],
  ]
  for (const [raw, title] of cases) { assert.equal(extractWikipediaTitle(raw), title, raw) }
})

await test('toSafeWebUrl removes credentials and keeps the rest of the URL', () => {
  assert.equal(toSafeWebUrl('https://user:pw@Example.com/a?b=1#c'), 'https://example.com/a?b=1#c')
  assert.equal(toSafeWebUrl('https://user@example.com/a'), 'https://example.com/a')
  assert.equal(toSafeWebUrl('  http://example.com/  '), 'http://example.com/')
})

await test('toSafeWebUrl rejects anything but http and https', () => {
  for (const raw of ['javascript:alert(1)', 'file:///etc/passwd', 'not a url']) { assert.throws(() => toSafeWebUrl(raw), raw) }
})
