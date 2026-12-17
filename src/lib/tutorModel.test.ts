import assert from 'node:assert/strict'
import test from 'node:test'
import {
  FORMULAS,
  SIDE_COLLAPSE_WIDTH,
  SIDE_DEFAULT_WIDTH,
  SIDE_MAX_WIDTH,
  SIDE_MIN_WIDTH,
  STUB_IMAGE_REPLY,
  STUB_REPLIES,
  chatBounds,
  clampChatHeight,
  clampSideWidth,
  createInitialTutorState,
  filterFormulas,
  fitLatestChatHeight,
  isTabLocked,
  tutorReducer,
} from './tutorModel.ts'
import type { TutorAction, TutorState } from './tutorModel.ts'

const run = (state: TutorState, ...actions: Array<TutorAction>) => actions.reduce(tutorReducer, state)

await test('createInitialTutorState opens the toolkit at the default width with the seed conversation', () => {
  const state = createInitialTutorState()
  assert.equal(state.tab, 'toolkit')
  assert.equal(state.sideOpen, true)
  assert.equal(state.sideWidth, SIDE_DEFAULT_WIDTH)
  assert.equal(state.lock, 'none')
  assert.equal(state.size, 'normal')
  assert.equal(state.messages.at(-1)?.role, 'tutor')
})

await test('createInitialTutorState restores the stored layout and clamps a stored width', () => {
  const state = createInitialTutorState({ tab: 'articles', sideOpen: false, sideWidth: 5000 })
  assert.equal(state.tab, 'articles')
  assert.equal(state.sideOpen, false)
  assert.equal(state.sideWidth, SIDE_MAX_WIDTH)
})

await test('isTabLocked follows the lock policy', () => {
  assert.equal(isTabLocked('none', 'toolkit'), false)
  assert.equal(isTabLocked('toolkit', 'toolkit'), true)
  assert.equal(isTabLocked('toolkit', 'articles'), false)
  assert.equal(isTabLocked('articles', 'articles'), true)
  assert.equal(isTabLocked('both', 'toolkit'), true)
  assert.equal(isTabLocked('both', 'articles'), true)
})

await test('filterFormulas narrows by group and by a query over name, keywords and note', () => {
  assert.equal(filterFormulas(FORMULAS, 'All', '').length, 8)
  assert.deepEqual(filterFormulas(FORMULAS, 'Kirchhoff', '').map((f) => f.id), ['kcl', 'kvl'])
  assert.deepEqual(filterFormulas(FORMULAS, 'All', 'divider').map((f) => f.id), ['divider'])
  assert.deepEqual(filterFormulas(FORMULAS, 'Basics', '  WATT ').map((f) => f.id), ['power'])
  assert.equal(filterFormulas(FORMULAS, 'Networks', 'watt').length, 0)
})

await test('send appends the learner message with its images and an honest stub reply', () => {
  const state = run(
    createInitialTutorState(),
    { type: 'attach', files: [{ url: 'blob:a', name: 'work.png' }] },
    { type: 'setDraft', draft: '  It is 3 A.  ' },
    { type: 'send' },
  )
  const [learner, reply] = state.messages.slice(-2)
  assert.equal(learner.role, 'learner')
  assert.equal(learner.text, 'It is 3 A.')
  assert.deepEqual(learner.role === 'learner' && learner.images.map((i) => i.url), ['blob:a'])
  assert.deepEqual(reply, { id: reply.id, role: 'tutor', text: STUB_REPLIES[0], stub: true })
  assert.equal(state.draft, '')
  assert.deepEqual(state.pending, [])
})

await test('stub replies cycle, and an image-only message gets the image reply without advancing', () => {
  let state = createInitialTutorState()
  for (let i = 0; i < STUB_REPLIES.length + 1; i++) {
    state = run(state, { type: 'setDraft', draft: `try ${i}` }, { type: 'send' })
  }
  assert.equal(state.messages.at(-1)?.text, STUB_REPLIES[0])
  const before = state.replyIndex
  state = run(state, { type: 'attach', files: [{ url: 'blob:b', name: 'photo' }] }, { type: 'send' })
  assert.equal(state.messages.at(-1)?.text, STUB_IMAGE_REPLY)
  assert.equal(state.replyIndex, before)
  const ids = state.messages.map((m) => m.id)
  assert.equal(new Set(ids).size, ids.length)
})

await test('send with no text and no images changes nothing', () => {
  const state = run(createInitialTutorState(), { type: 'setDraft', draft: '   ' })
  assert.equal(tutorReducer(state, { type: 'send' }), state)
})

await test('removeAttachment drops only that attachment', () => {
  const state = run(createInitialTutorState(), {
    type: 'attach',
    files: [{ url: 'blob:1', name: 'one' }, { url: 'blob:2', name: 'two' }],
  })
  const [first, second] = state.pending
  const next = tutorReducer(state, { type: 'removeAttachment', id: first.id })
  assert.deepEqual(next.pending, [second])
})

await test('switching tabs or opening an article keeps one sidebar width and reopens the sidebar', () => {
  const resized = run(
    createInitialTutorState(),
    { type: 'resizeSide', width: 500, workspaceWidth: 1400 },
    { type: 'setSideOpen', open: false },
  )
  const onArticles = tutorReducer(resized, { type: 'selectTab', tab: 'articles' })
  assert.equal(onArticles.sideOpen, true)
  assert.equal(onArticles.sideWidth, 500)
  const onGraphArticle = tutorReducer(
    { ...resized, tab: 'toolkit' },
    { type: 'openArticle', article: { kind: 'wikipedia', title: 'Voltage' } },
  )
  assert.equal(onGraphArticle.tab, 'articles')
  assert.equal(onGraphArticle.sideOpen, true)
  assert.equal(onGraphArticle.sideWidth, 500)
})

await test('clampSideWidth keeps the sidebar within 280..680 and leaves the left column 360px', () => {
  assert.equal(clampSideWidth(100, null), SIDE_MIN_WIDTH)
  assert.equal(clampSideWidth(900, null), SIDE_MAX_WIDTH)
  assert.equal(clampSideWidth(600, 900), 540)
  assert.equal(clampSideWidth(600, 500), SIDE_MIN_WIDTH)
})

await test('chat height fits the latest tutor message and never squeezes the composer or experiment', () => {
  const bounds = chatBounds(800, 60)
  assert.deepEqual(bounds, { min: 120, max: 800 - 60 - 11 - 96 })
  assert.equal(fitLatestChatHeight(100, 800, 60), 100 + 54)
  assert.equal(fitLatestChatHeight(600, 800, 60), 400)
  assert.equal(fitLatestChatHeight(null, 800, 60), 174)
})

await test('chatBounds shrinks the chat on a short column so the composer stays inside it', () => {
  // 340px window: 292px column, a tall composer (multiline draft + attachments).
  const bounds = chatBounds(292, 230)
  assert.deepEqual(bounds, { min: 0, max: 0 })
  assert.ok(clampChatHeight(500, bounds) + 230 + 11 <= 292)
  // Room for less than CHAT_MIN_HEIGHT: the chat takes exactly what is left.
  assert.deepEqual(chatBounds(200, 60), { min: 33, max: 33 })
  assert.ok(fitLatestChatHeight(400, 200, 60) + 60 + 11 + 96 <= 200)
  for (const [column, composer] of [[292, 120], [452, 180], [800, 60], [100, 300]]) {
    const b = chatBounds(column, composer)
    assert.ok(b.min <= b.max && b.min >= 0, `${column}/${composer}`)
    assert.ok(b.max + composer + 11 <= Math.max(column, composer + 11), `${column}/${composer}`)
  }
})

await test('the Power card writes its three forms as one chain of equalities', () => {
  const power = FORMULAS.find((f) => f.id === 'power')
  assert.equal(power?.equation, String.raw`$P = VI = I^2 R = \dfrac{V^2}{R}$`)
  assert.equal(power?.alternate, null)
  assert.ok(!FORMULAS.some((f) => `${f.equation}${f.alternate ?? ''}`.includes(String.raw`\cdot\;`)))
})

await test('clampSideWidth matches the CSS cap at every desktop width, so drags start from the rendered width', () => {
  // Desktop starts at 768px; the aside is capped at calc(100% - 360px).
  for (const workspaceWidth of [768, 800, 1024, 1280]) {
    const rendered = clampSideWidth(SIDE_MAX_WIDTH, workspaceWidth)
    assert.equal(rendered, Math.min(SIDE_MAX_WIDTH, workspaceWidth - 360))
  }
  // At 800px a stored 680 renders at 440: a 241px drag right takes it under the collapse width.
  assert.ok(clampSideWidth(680, 800) - 241 < SIDE_COLLAPSE_WIDTH)
})
