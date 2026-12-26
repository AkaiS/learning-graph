import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { CoursePlace, WebSourceSummary } from '../../shared/types.ts'
import { placeOf } from './coursePlaceFields.ts'
import { isOpenPage, NO_PAGES, pageKey, pageToRead, panelReducer, sessionTitle, shownSession } from './pageSessions.ts'
import type { PanelAction, PanelState, PanelTab, ReadPage } from './pageSessions.ts'

const PAGE_3 = 'https://portal.test/s/2/p/3'
const PAGE_4 = 'https://portal.test/s/2/p/4'

const tab = (url: string, access: PanelTab['access'] = 'site'): PanelAction => ({ type: 'tab', tab: { url, title: 'Course', access } })
const place = (page: number, pageTitle: string): CoursePlace =>
  ({ course: 'Course', chapter: { number: 1, title: 'Bodies' }, lesson: { number: 4, title: 'Injury' }, page, pageTitle })

function readPage(url: string, coursePlace: CoursePlace | null): ReadPage {
  return {
    captured: { url, title: 'Course', html: '<p>Text</p>' },
    preview: { previewId: `preview of ${url}`, url, title: 'Own title', siteName: null, byline: null, html: '<p>Text</p>', fetchedAt: '2026-01-01', coursePlace },
  }
}

const source: WebSourceSummary = {
  id: 'saved', url: PAGE_3, title: 'Lesson 4, page 3: Shoulders', siteName: null, byline: null, captureMethod: 'browser_dom', capturedAt: '2026-01-01',
  noteCount: 0, unlinkedNoteCount: 0, linkedNodeIds: [], coursePlace: place(3, 'Shoulders'),
}

const run = (state: PanelState, ...actions: Array<PanelAction>) => actions.reduce(panelReducer, state)

function lookedUp(key: string, found: WebSourceSummary | null = null): Array<PanelAction> {
  return [{ type: 'lookup', key, requestId: `lookup ${key}` }, { type: 'found', key, requestId: `lookup ${key}`, source: found }]
}

function readAs(key: string, page: ReadPage, requestId = `read ${key}`): Array<PanelAction> {
  return [{ type: 'reading', key, requestId }, { type: 'read', key, requestId, page }]
}

function shown(state: PanelState) {
  const session = shownSession(state)
  assert.ok(session)
  return session
}

const onPage3 = run(NO_PAGES, tab(PAGE_3), ...lookedUp(PAGE_3), ...readAs(PAGE_3, readPage(PAGE_3, place(3, 'Shoulders'))))

await test('an unsaved page the extension may read is read once, without a click', () => {
  const looking = run(NO_PAGES, tab(PAGE_3))
  assert.equal(pageToRead(looking), null)
  const ready = run(looking, ...lookedUp(PAGE_3))
  assert.equal(pageToRead(ready), PAGE_3)
  assert.equal(pageToRead(run(ready, { type: 'reading', key: PAGE_3, requestId: 'r' })), null)
  assert.equal(pageToRead(onPage3), null)
})

await test('a page without access, a saved page, and a failed read are not read by themselves', () => {
  assert.equal(pageToRead(run(NO_PAGES, tab(PAGE_3, 'none'), ...lookedUp(PAGE_3))), null)
  assert.equal(pageToRead(run(NO_PAGES, tab(PAGE_3), ...lookedUp(PAGE_3, source))), null)
  const failed = run(NO_PAGES, tab(PAGE_3), ...lookedUp(PAGE_3), { type: 'reading', key: PAGE_3, requestId: 'r' }, { type: 'read-failed', key: PAGE_3, requestId: 'r', message: 'No article' })
  assert.equal(pageToRead(failed), null)
  assert.equal(pageToRead(run(failed, tab(PAGE_3))), null)
})

await test('access given after a click starts the read', () => {
  const blocked = run(NO_PAGES, tab(PAGE_3, 'none'), ...lookedUp(PAGE_3))
  assert.equal(pageToRead(run(blocked, tab(PAGE_3, 'site'))), PAGE_3)
})

await test('without a draft the panel follows the tab', () => {
  const moved = run(onPage3, tab(PAGE_4))
  assert.equal(moved.shownKey, PAGE_4)
  assert.deepEqual(Object.keys(moved.sessions), [PAGE_4])
  assert.equal(run(moved, tab('')).shownKey, null)
})

await test('a draft keeps the panel on the page it was started on', () => {
  const moved = run(onPage3, { type: 'draft', key: PAGE_3, draft: 'Shoulders move' }, tab(PAGE_4))
  assert.equal(moved.shownKey, PAGE_3)
  assert.equal(shown(moved).page?.captured.url, PAGE_3)
  assert.ok(!isOpenPage(moved, PAGE_3))
  assert.equal(pageToRead(moved), null)

  const onPage4 = run(moved, { type: 'show', key: PAGE_4 })
  assert.equal(shown(onPage4).draft, '')
  assert.equal(run(onPage4, tab('')).sessions[PAGE_3].draft, 'Shoulders move')
  assert.equal(run(onPage4, tab('https://elsewhere.test/'), tab(PAGE_3)).shownKey, PAGE_3)
  assert.equal(shown(run(onPage4, tab(PAGE_3))).draft, 'Shoulders move')
})

await test('a new report of the same tab does not take the learner off the page they chose', () => {
  const chose = run(onPage3, { type: 'draft', key: PAGE_3, draft: 'Shoulders move' }, tab(PAGE_4), { type: 'show', key: PAGE_4 }, { type: 'show', key: PAGE_3 })
  assert.equal(run(chose, tab(PAGE_4)).shownKey, PAGE_3)
})

await test('late replies for an earlier page or an earlier read are ignored', () => {
  const page4 = run(onPage3, { type: 'reading', key: PAGE_3, requestId: 'slow' }, tab(PAGE_4), ...lookedUp(PAGE_4), { type: 'reading', key: PAGE_4, requestId: 'four' })
  assert.deepEqual(run(page4, { type: 'read', key: PAGE_3, requestId: 'slow', page: readPage(PAGE_3, null) }), page4)

  const twice = run(onPage3, { type: 'reading', key: PAGE_3, requestId: 'first' }, { type: 'reading', key: PAGE_3, requestId: 'second' })
  const stale: PanelAction = { type: 'read', key: PAGE_3, requestId: 'first', page: readPage(PAGE_3, place(9, 'Old')) }
  assert.equal(shown(run(twice, stale)).fields?.page, '3')
})

await test('a lookup that started before the page was saved does not unsave it', () => {
  const state = run(
    onPage3,
    { type: 'lookup', key: PAGE_3, requestId: 'before' },
    { type: 'saving', key: PAGE_3 },
    { type: 'saved', key: PAGE_3, source, note: null },
    { type: 'found', key: PAGE_3, requestId: 'before', source: null },
  )
  assert.equal(shown(state).source, source)
})

await test('corrected fields give the title and survive another read, which updates the rest', () => {
  const corrected = run(onPage3, { type: 'edit-place', key: PAGE_3, field: 'lessonNumber', text: 'no. 5' })
  assert.equal(sessionTitle(shown(corrected)), 'Lesson 5, page 3: Shoulders')
  const again = shown(run(corrected, ...readAs(PAGE_3, readPage(PAGE_3, place(3, 'Shoulder Pain')), 'again')))
  assert.equal(sessionTitle(again), 'Lesson 5, page 3: Shoulder Pain')
  assert.ok(again.fields)
  assert.equal(placeOf(again.fields).lesson?.number, 5)
  assert.equal(shown(run(corrected, tab(PAGE_4), tab(PAGE_3))).fields?.lessonNumber, '5')
})

await test('a page that is not a course page keeps its own title', () => {
  const state = run(NO_PAGES, tab(PAGE_3), ...lookedUp(PAGE_3), ...readAs(PAGE_3, readPage(PAGE_3, null)))
  assert.equal(shown(state).fields, null)
  assert.equal(sessionTitle(shown(state)), 'Own title')
})

await test('saving a Note clears that Note, and keeps text typed while it was saved', () => {
  const saving = run(onPage3, { type: 'draft', key: PAGE_3, draft: 'First note ' }, { type: 'link', key: PAGE_3, nodeIds: ['n1'] }, { type: 'saving', key: PAGE_3 })
  const saved: PanelAction = { type: 'saved', key: PAGE_3, source, note: 'First note' }
  assert.deepEqual([shown(run(saving, saved)).draft, shown(run(saving, saved)).nodeIds], ['', []])
  const typedOn = run(saving, { type: 'draft', key: PAGE_3, draft: 'First note and more' }, saved)
  assert.deepEqual([shown(typedOn).draft, shown(typedOn).nodeIds], ['First note and more', ['n1']])
  assert.equal(shown(run(onPage3, { type: 'draft', key: PAGE_3, draft: 'Draft' }, { type: 'saving', key: PAGE_3 }, { ...saved, note: null })).draft, 'Draft')
})

await test('only web pages other than Wikipedia articles get Notes in the panel', () => {
  assert.equal(pageKey('https://portal.test/s/2/p/3/#top'), PAGE_3)
  for (const url of ['', 'chrome://extensions/', 'https://en.wikipedia.org/wiki/Shoulder']) { assert.equal(pageKey(url), null) }
})

await test('a corrected place shows at once, and a lookup sent before it does not bring the old one back', () => {
  const corrected = { ...source, title: 'Lesson 4, page 3: Necks', coursePlace: place(3, 'Necks') }
  const saved = run(NO_PAGES, tab(PAGE_3), ...lookedUp(PAGE_3, source), { type: 'draft', key: PAGE_3, draft: 'Half a Note' })
  const after = run(
    saved,
    { type: 'lookup', key: PAGE_3, requestId: 'early' },
    { type: 'place-corrected', key: PAGE_3, source: corrected },
    { type: 'found', key: PAGE_3, requestId: 'early', source },
  )
  assert.deepEqual([sessionTitle(shown(after)), shown(after).draft], ['Lesson 4, page 3: Necks', 'Half a Note'])
})
