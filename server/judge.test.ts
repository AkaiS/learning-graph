import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { Source } from './judge.ts'

process.env.LG_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lg-judge-')), 'test.db')
const { JUDGE_MODEL, SYSTEM_PROMPT, judgeAgainst, judgePrompt, loadSources, locatePassage } = await import('./judge.ts')
const { db } = await import('./db.ts')
const { articles, webSources } = await import('./schema.ts')
const { articleParagraphs } = await import('./articleText.ts')
const { parseArticleMetadata } = await import('./sourceClaims.ts')
const { loadWebSource } = await import('./webSources.ts')
const { toSafeWebUrl } = await import('../shared/webUrl.ts')

const raft: Source = {
  title: 'Raft (algorithm)',
  revision: 42,
  paragraphs: [
    { id: 'mwAQ', section: 'Introduction', text: 'Raft is a consensus algorithm.' },
    { id: 'mwAg', section: 'Introduction', text: 'It is designed to be understandable.' },
    { id: 'mwBw', section: 'Leader election', text: 'A server becomes leader after a majority vote.' },
  ],
}
const paxos: Source = { title: 'Paxos (computer science)', revision: 7, paragraphs: [{ id: 'mwCA', section: 'Introduction', text: 'Paxos is a family of protocols.' }] }

await test('the judge system prompt is unchanged', () => {
  assert.equal(crypto.createHash('sha256').update(SYSTEM_PROMPT).digest('hex'), 'e0eb8b0027ad611f3ec4a1cc599c6def4fc0aa18288b79d6d0f478c0e69a51d7')
  assert.equal(JUDGE_MODEL, 'claude-opus-5-5')
})

await test('the Wikipedia judge prompt is byte-identical to the pre-Web-Source template', () => {
  const context = 'The statement is the learner\'s note about the concept "Raft".'
  assert.equal(
    judgePrompt('Raft elects one leader.', context, [raft, paxos]),
    `The statement is the learner's note about the concept "Raft".

<statement>
Raft elects one leader.
</statement>

<article title="Raft (algorithm)">
## Introduction
[mwAQ] Raft is a consensus algorithm.
[mwAg] It is designed to be understandable.

## Leader election
[mwBw] A server becomes leader after a majority vote.
</article>

<article title="Paxos (computer science)">
## Introduction
[mwCA] Paxos is a family of protocols.
</article>`,
  )
})

await test('a Wikipedia Source Passage keeps its four keys; a Web Source passage adds webSourceId', () => {
  assert.deepEqual(locatePassage('mwBw', 'A server becomes leader after a majority vote.', [raft]), {
    articleTitle: 'Raft (algorithm)',
    sectionTitle: 'Leader election',
    paragraphId: 'mwBw',
    quote: 'A server becomes leader after a majority vote.',
  })
  const web: Source = { title: 'Raft explained', revision: null, webSourceId: 'ws-1', contentHash: 'h', paragraphs: [{ id: 'lgp-1', section: 'Introduction', text: 'Raft has terms.' }] }
  assert.equal(locatePassage('lgp-1', 'Raft has terms.', [raft, web])?.webSourceId, 'ws-1')
})

const http: Source = {
  title: 'HTTP',
  revision: 9,
  paragraphs: [
    { id: 'mwP', section: 'Method', text: 'HTTP defines methods to indicate the desired action.' },
    { id: 'mwDl', section: 'Method', text: 'The request is for a representation of a resource.', labelled: [{ label: 'GET: ', text: 'The request is for a representation of a resource.' }] },
    { id: 'mwDl', section: 'Method', text: 'The request is like a GET except that no body is returned.', labelled: [{ label: 'HEAD: ', text: 'The request is like a GET except that no body is returned.' }] },
    {
      id: 'mwGet',
      section: 'Method',
      caption: 'Properties of request methods',
      text: 'GET Yes Yes',
      labelled: [{ label: 'Method: ', text: 'GET' }, { label: 'RFC: RFC 9110', text: '' }, { label: 'Safe: ', text: 'Yes' }, { label: 'Idempotent: ', text: 'Yes' }],
    },
  ],
}

await test('a definition and a table row are printed with their labels, a paragraph as before', () => {
  assert.equal(
    judgePrompt('GET is safe.', 'Context.', [http]),
    `Context.

<statement>
GET is safe.
</statement>

<article title="HTTP">
## Method
[mwP] HTTP defines methods to indicate the desired action.
[mwDl] GET: The request is for a representation of a resource.
[mwDl] HEAD: The request is like a GET except that no body is returned.
Table: Properties of request methods
[mwGet] Method: GET | RFC: RFC 9110 | Safe: Yes | Idempotent: Yes
</article>`,
  )
})

await test('locatePassage stores only article text for a quote that carries prompt labels', () => {
  assert.equal(locatePassage('mwDl', 'GET: The request is for a representation of a resource.', [http])?.quote, 'The request is for a representation of a resource.')
  assert.deepEqual(locatePassage('mwGet', 'Method: GET | RFC: RFC 9110 | Safe: Yes', [http]), {
    articleTitle: 'HTTP',
    sectionTitle: 'Method',
    paragraphId: 'mwGet',
    quote: 'GET Yes',
  })
  assert.equal(locatePassage('mwGet', 'Safe: Yes | Idempotent: Yes', [http])?.quote, 'Yes Yes')
  assert.equal(locatePassage('mwGet', 'RFC: RFC 9110', [http]), null, 'a cell carried down from another row is not this row’s text')
})

await test('locatePassage checks every paragraph that shares the named id, then any paragraph', () => {
  assert.equal(locatePassage('mwDl', 'no body is returned', [raft, http])?.paragraphId, 'mwDl')
  assert.equal(locatePassage('mwP', 'HEAD: The request is like a GET', [http])?.paragraphId, 'mwDl')
  assert.equal(locatePassage('mwDl', 'The request is for a cup of tea.', [http]), null)
})

await test('locatePassage names the cell a one-cell quote lies in, so the reader highlights that cell', () => {
  const html = `<section><h2>Method</h2><table class="wikitable" id="tbl">
    <tr><th>Method</th><th>Request has payload body</th><th>Response has payload body</th><th>Cacheable</th></tr>
    <tr id="post"><th scope="row" id="post-m">POST</th><td id="post-req">Yes</td><td id="post-res">Yes</td><td id="post-cache">Yes</td></tr>
    <tr id="put"><th scope="row" id="put-m">PUT</th><td id="put-req">Yes</td><td id="put-res">Yes</td><td id="put-cache">No</td></tr></table></section>`
  const source: Source = { title: 'HTTP', revision: 9, paragraphs: articleParagraphs(html) }
  assert.deepEqual(locatePassage('post', 'Cacheable: Yes', [source]), { articleTitle: 'HTTP', sectionTitle: 'Method', paragraphId: 'post-cache', quote: 'Yes' })
  assert.equal(locatePassage('post', 'Response has payload body: Yes | Cacheable: Yes', [source])?.paragraphId, 'post', 'a quote across cells names the row')
})

await test('parseArticleMetadata reads the links of definitions and table rows that use their list\'s or table\'s id', () => {
  const html = `<section><h2>Structure</h2>
    <dl id="dl"><dt>Source port</dt><dd>Identifies the sender's <a rel="mw:WikiLink" href="./Port_(computer_networking)">port</a>.</dd></dl>
    <table id="tbl"><tr><th>Layer</th><th>Function</th></tr>
      <tr><td><a rel="mw:WikiLink" href="./Transport_layer">Transport</a></td><td>Reliable transmission of data segments between points on a network.</td></tr></table></section>`
  const { paragraphLinks } = parseArticleMetadata(html, 'User Datagram Protocol')
  assert.deepEqual(paragraphLinks.get('dl'), ['Port (computer networking)'])
  assert.deepEqual(paragraphLinks.get('tbl'), ['Transport layer'])
})

const at = '2026-01-01T00:00:00.000Z'
const sectionHtml = (title: string, paragraphs: Array<[string, string]>) =>
  `<section><h2>${title}</h2>${paragraphs.map(([id, text]) => `<p id="${id}">${text}</p>`).join('')}</section>`
const chars = (s: Source) => s.paragraphs.reduce((n, p) => n + p.text.length, 0)

await test('a Web Source at or under 60,000 chars renders the same judge prompt with or without a query', () => {
  db.insert(webSources)
    .values({
      id: 'ws-short',
      urlKey: 'key-ws-short',
      url: toSafeWebUrl('https://example.com/raft'),
      title: 'Raft explained',
      html: sectionHtml('Overview', [['lgp-1', 'Raft elects one leader per term.'], ['lgp-2', 'The leader replicates its log to followers.']]),
      contentHash: 'hash-short',
      captureMethod: 'server_fetch',
      capturedAt: at,
    })
    .run()
  const expected = `The statement is the learner's note written while reading the web article "Raft explained".

<statement>
Raft has one leader.
</statement>

<article title="Raft explained">
## Overview
[lgp-1] Raft elects one leader per term.
[lgp-2] The leader replicates its log to followers.
</article>`
  const context = 'The statement is the learner\'s note written while reading the web article "Raft explained".'
  for (const queries of [[], ['Raft has one leader.']]) {
    const source = loadWebSource('ws-short', queries)
    assert.ok(source)
    assert.deepEqual(source, { title: 'Raft explained', revision: null, webSourceId: 'ws-short', contentHash: 'hash-short', paragraphs: source.paragraphs })
    assert.equal(judgePrompt('Raft has one leader.', context, [source]), expected)
  }
})

// A Wikipedia article of about 100,000 chars whose only Meissner-effect paragraph starts past char 80,000.
const filler = (i: number) => `Paragraph ${i} covers routine background material about units and notation. `.repeat(14).trim()
const FACT = 'The Meissner effect expels magnetic flux from a superconductor cooled below its critical temperature.'
const longHtml = [
  sectionHtml('Overview', [['mwLead', 'Superconductors carry current with zero resistance below a critical temperature.']]),
  ...Array.from({ length: 30 }, (_, s) =>
    sectionHtml(`Part ${s}`, Array.from({ length: 3 }, (_, j): [string, string] => {
      const i = s * 3 + j
      return [`mwP${i}`, i === 80 ? `${FACT} ${filler(i)}` : filler(i)]
    })),
  ),
].join('')

await test('a Wikipedia article over 60,000 chars is judged on its lead plus the blocks the statement matches', async () => {
  db.insert(articles).values({ title: 'Superconductivity', html: longHtml, canonicalUrl: 'u', fetchedAt: at, revision: 9 }).run()
  const all = articleParagraphs(longHtml)
  const factAt = all.slice(0, all.findIndex((p) => p.id === 'mwP80')).reduce((n, p) => n + p.text.length, 0)
  assert.ok(factAt > 80_000)

  const [head] = await loadSources(['Superconductivity'])
  let total = 0
  assert.deepEqual(head, { title: 'Superconductivity', revision: 9, paragraphs: all.filter((p) => (total += p.text.length) <= 60_000) })
  assert.ok(!head.paragraphs.some((p) => p.id === 'mwP80'))

  const statement = 'Superconductors expel magnetic flux, which is called the Meissner effect.'
  const [window] = await loadSources(['Superconductivity'], [statement])
  const ids = window.paragraphs.map((p) => p.id)
  assert.deepEqual([window.title, window.revision, window.window, ids[0]], ['Superconductivity', 9, 'section', 'mwLead'])
  assert.ok(['mwP79', 'mwP80', 'mwP81'].every((id) => ids.includes(id)))
  assert.ok(chars(window) <= 60_000)
  assert.ok(judgePrompt(statement, 'ctx', [window]).includes(FACT))
  for (const p of window.paragraphs) {
    assert.deepEqual(p, all.find((q) => q.id === p.id))
    assert.equal(locatePassage(p.id, p.text, [window])?.paragraphId, p.id)
  }

  const result = await judgeAgainst(statement, 'ctx', [window], async (_system, schema) => schema.parse({ verdict: 'correct', passages: [{ paragraphId: 'mwP80', quote: FACT }] }))
  assert.deepEqual(result.sourcePassages, [{ articleTitle: 'Superconductivity', sectionTitle: 'Part 26', paragraphId: 'mwP80', quote: FACT }])
  assert.deepEqual(result.sources, [{ title: 'Superconductivity', revision: 9, window: 'section' }])
})

await test('a Wikipedia article over 60,000 chars keeps every definition of a list and its table labels', async () => {
  const html = `${longHtml}<section><h2>Terminology</h2>
    <dl id="mwDl"><dt>Incubation period</dt><dd>The time between infection and the first symptoms.</dd><dt>Latent period</dt><dd>The time between infection and becoming able to spread it.</dd></dl>
    <table id="mwT"><caption>Stages of disease</caption><tr><th>Stage</th><th>Meaning</th></tr>
      <tr id="mwR1"><td>Prodromal</td><td>Early symptoms appear before the full illness.</td></tr>
      <tr id="mwR2"><td>Convalescent</td><td>The patient recovers and strength returns.</td></tr></table></section>`
  db.insert(articles).values({ title: 'Morbidity', html, canonicalUrl: 'u', fetchedAt: at, revision: 12 }).run()
  const statement = 'The latent period differs from the incubation period, and the convalescent stage is recovery.'
  const [window] = await loadSources(['Morbidity'], [statement])
  assert.deepEqual([window.window, window.revision], ['section', 12])
  const terminology = articleParagraphs(html).filter((p) => p.section === 'Terminology')
  assert.equal(terminology.length, 4)
  assert.deepEqual(window.paragraphs.filter((p) => p.section === 'Terminology'), terminology)
  const prompt = judgePrompt(statement, 'ctx', [window])
  assert.ok(prompt.includes('[mwDl] Incubation period: The time between infection and the first symptoms.'))
  assert.ok(prompt.includes('[mwDl] Latent period: The time between infection and becoming able to spread it.'))
  assert.ok(prompt.includes('Table: Stages of disease\n[mwR1] Stage: Prodromal | Meaning: Early symptoms'))
  assert.equal(locatePassage('mwDl', 'Latent period: The time between infection and becoming able to spread it.', [window])?.quote, 'The time between infection and becoming able to spread it.')
})

await test('a headingless Web Source over 60,000 chars keeps a late paragraph the statement matches', () => {
  const fact = 'Tardigrades survive the vacuum of space in a dried tun state.'
  const html = Array.from({ length: 90 }, (_, i) => `<p id="lgp-${i}">${i === 85 ? `${fact} ${filler(i)}` : filler(i)}</p>`).join('')
  db.insert(webSources)
    .values({ id: 'ws-flat', urlKey: 'key-ws-flat', url: toSafeWebUrl('https://example.com/flat'), title: 'Flat', html, contentHash: 'hash-flat', captureMethod: 'server_fetch', capturedAt: at })
    .run()
  const all = articleParagraphs(html)
  assert.equal(new Set(all.map((p) => p.section)).size, 1)
  assert.ok(all.slice(0, 85).reduce((n, p) => n + p.text.length, 0) > 80_000)

  const window = loadWebSource('ws-flat', ['Can tardigrades survive the vacuum of space?'])
  assert.ok(window)
  const ids = window.paragraphs.map((p) => p.id)
  assert.equal(ids[0], 'lgp-0')
  assert.ok(['lgp-84', 'lgp-85', 'lgp-86'].every((id) => ids.includes(id)))
  assert.ok(chars(window) <= 60_000)
})
