import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { Source } from './judge.ts'

process.env.LG_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lg-judge-')), 'test.db')
const { JUDGE_MODEL, SYSTEM_PROMPT, judgePrompt, locatePassage } = await import('./judge.ts')
const { articleParagraphs } = await import('./articleText.ts')
const { parseArticleMetadata } = await import('./sourceClaims.ts')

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
