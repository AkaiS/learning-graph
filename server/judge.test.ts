import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import type { Source } from './judge.ts'

process.env.LG_DB_PATH = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'lg-judge-')), 'test.db')
const { JUDGE_MODEL, SYSTEM_PROMPT, judgePrompt, locatePassage } = await import('./judge.ts')

// Prompt or model changes are eval-gated (evals/source-claims/EVAL.md). These snapshots fail when
// the Wikipedia judge prompt drifts by a byte, so a refactor cannot change it by accident.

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
