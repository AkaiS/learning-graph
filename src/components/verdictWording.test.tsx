import assert from 'node:assert/strict'
import { afterEach, beforeEach, test } from 'node:test'
import { JSDOM } from 'jsdom'
import type { ReactNode } from 'react'
import type { Root } from 'react-dom/client'
import type { Challenge, GraphEdge, GraphNode, Judgment, NodeEntry, Verdict } from '@/api'

const { window: dom } = new JSDOM('<!doctype html><div id="root"></div>', { url: 'http://localhost/' })
Object.assign(globalThis, {
  window: dom,
  document: dom.document,
  localStorage: dom.localStorage,
  IS_REACT_ACT_ENVIRONMENT: true,
})
dom.Element.prototype.scrollTo = () => {}
Object.assign(dom, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) })

// React checks for a DOM when it loads, so it loads after the globals above.
const { act } = await import('react')
const { createRoot } = await import('react-dom/client')
const { EdgePanel } = await import('@/components/EdgePanel')
const { EntryList } = await import('@/components/EntryList')
const { MatchingArticles } = await import('@/components/MatchingArticles')
const { PracticePanel } = await import('@/components/Practice')
const { VerifiedToggle } = await import('@/components/VerifiedToggle')
const { EntryPager } = await import('@/components/concept-sheet/EntryPager')
const { useNodeEntries } = await import('@/hooks/useNodeEntries')

const at = '2026-01-01T00:00:00Z'
const none = () => {}
const VERDICTS: Array<Verdict> = ['correct', 'partially_correct', 'incorrect', 'not_addressed']
const ON_A_NOTE = ['Substantiated', 'Partially substantiated', 'Unsubstantiated', 'Not referenced in the source']
const ON_AN_ANSWER = ['Correct', 'Partially correct', 'Incorrect', 'Source doesn’t cover this']
const OLD_WORDS = /correct|cover this/i

const judged = (verdict: Verdict): Judgment => ({ id: `j-${verdict}`, verdict, sourcePassages: [], claim: 'text', createdAt: at })
const notes = VERDICTS.map((verdict): NodeEntry => ({
  id: `n-${verdict}`, nodeId: 'a', nodeIds: ['a'], text: 'text', webSource: null, judgment: judged(verdict), answer: null, createdAt: at,
}))
const node = (id: string): GraphNode => ({
  id, term: id, articleTitle: null, x: 0, y: 0, createdAt: at, understoodAt: null, lastUnderstandingCheck: null, autoResolveWikipedia: false,
})
const edge = (verdict: Verdict): GraphEdge => ({
  id: 'ab', sourceId: 'a', targetId: 'b', origin: 'user', evidenceArticle: null, evidenceQuote: null, description: 'text',
  createdAt: at, judgment: judged(verdict),
})

let graded: Challenge
globalThis.fetch = (input) => {
  const path = String(input).replace(/^.*\/api/, '')
  const body = path.startsWith('/challenges') ? graded
    : path.startsWith('/nodes/a/notes') ? notes
    : path.startsWith('/nodes/a/articles') ? [{ kind: 'wikipedia', title: 'A', webSourceId: null, siteName: null, noteCount: 1, verifiedNoteCount: 1, firstVerifiedPassage: null }]
    : []
  return Promise.resolve(Response.json(body))
}

let root: Root
beforeEach(() => {
  const container = document.querySelector('#root')
  assert.ok(container)
  root = createRoot(container)
})
afterEach(() => act(async () => root.unmount()))

/** Renders `ui` and returns every word a person can get from it: its text, tooltips and accessibility labels. */
async function render(ui: ReactNode): Promise<string> {
  await act(async () => {
    root.render(ui)
    await new Promise((done) => { setTimeout(done, 10) })
  })
  const named = [...document.querySelectorAll('#root [title], #root [aria-label]')]
  return [
    document.querySelector('#root')?.textContent,
    ...named.flatMap((el) => [el.getAttribute('title'), el.getAttribute('aria-label')]),
  ].join('\n')
}

/** The text of each `span` that holds only text, in page order. */
const labels = () => [...document.querySelectorAll('#root span')].flatMap((el) => (el.children.length === 0 ? [el.textContent] : []))

function Pager() {
  const nodeEntries = useNodeEntries({ nodeId: 'a', activeDomainId: null, onNotesChanged: none })
  return <EntryPager node={node('a')} kind="notes" entryId={null} onPlaceChange={none} onBack={none} onOpenPassage={none} nodeEntries={nodeEntries} />
}

void test('the desktop Note list shows the four Note Judgment labels', async () => {
  const words = await render(
    <EntryList ref={null} kind="notes" items={notes} empty="" hidden={false} busy={new Set()} errors={{}} onOpenPassage={none} onCheck={none} onAnswer={none} onRemove={none} />,
  )
  assert.deepEqual(labels().filter((l) => ON_A_NOTE.includes(l)), ON_A_NOTE)
  assert.doesNotMatch(words, OLD_WORDS)
})

void test('the phone Note pager shows the four Note Judgment labels', async () => {
  const words = await render(<Pager />)
  assert.deepEqual(labels().filter((l) => ON_A_NOTE.includes(l)), ON_A_NOTE)
  assert.doesNotMatch(words, OLD_WORDS)
})

void test('a Concept Edge shows the four Note Judgment labels', async () => {
  for (const [i, verdict] of VERDICTS.entries()) {
    const words = await render(
      <EdgePanel edge={edge(verdict)} source={node('a')} target={node('b')} onDefine={async () => null} onReverse={none} onDelete={none} onOpenPassage={none} onJudged={none} onSelectNode={none} />,
    )
    assert.ok(labels().includes(ON_A_NOTE[i]), `${verdict} shows ${ON_A_NOTE[i]}`)
    assert.doesNotMatch(words, OLD_WORDS)
  }
})

void test('the tooltips that count substantiated Notes use the new word', async () => {
  const verified = { count: 1, on: false, scoped: false, toggle: none }
  const words = await render(
    <>
      <VerifiedToggle verified={verified} phone={false} />
      <VerifiedToggle verified={{ ...verified, on: true }} phone={false} />
      <MatchingArticles nodeId="a" onOpen={none} />
    </>,
  )
  assert.match(words, /Substantiated notes on this article/)
  assert.match(words, /Show the sections your substantiated notes cite/)
  assert.match(words, /Hide the sections your substantiated notes cite/)
  assert.doesNotMatch(words, OLD_WORDS)
})

void test('a Challenge answer is still correct or incorrect', async () => {
  for (const [i, verdict] of VERDICTS.entries()) {
    graded = {
      id: `c-${verdict}`, targetKind: 'node', targetId: verdict, mode: 'recall', prompt: 'p', bannedWords: [], createdAt: at,
      result: {
        answer: 'text', verdict, sourcePassages: [], usedBannedWords: [], passed: verdict === 'correct', sourcePassage: null,
        stageBefore: 'untested', stageAfter: 'untested', dueAt: null,
      },
    }
    const words = await render(
      <PracticePanel
        practice={null} kinds={['ready']} activeChallenge={{ targetKind: 'node', targetId: verdict, title: 'a' }}
        onOpenChallenge={none} onCloseChallenge={none} onChallengeGraded={none} onRefresh={none} onSelectNode={none}
        onSelectEdge={none} onOpenPassage={none} onChallengeOpen={none}
      />,
    )
    assert.ok(labels().includes(ON_AN_ANSWER[i]), `${verdict} shows ${ON_AN_ANSWER[i]}`)
    assert.doesNotMatch(words, /substantiated|not referenced/i)
  }
})
