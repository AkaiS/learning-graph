import assert from 'node:assert/strict'
import test from 'node:test'
import {
  decideHistoryMode,
  forLayout,
  formatRouteUrl,
  mergeRoute,
  parseRoute,
  readerSourceOf,
  resolvePopstate,
  showSavedPreview,
} from './router.ts'
import type { ChallengeRef, RouteState } from './router.ts'

const emptyRoute: RouteState = {
  mode: 'workspace',
  screen: 'reader',
  article: null,
  webSource: null,
  preview: null,
  sourceNotes: false,
  verified: null,
  sourcesList: false,
  selectedId: null,
  selectedEdgeId: null,
  bottomTab: 'selection',
  graphView: 'edges',
  challenge: null,
  writing: null,
  entryId: null,
}

await test('parseRoute parses defaults from empty URL', () => {
  assert.deepEqual(parseRoute('', ''), emptyRoute)
})

await test('formatRouteUrl and parseRoute round-trip full mobile route state', () => {
  const state: RouteState = {
    mode: 'workspace',
    screen: 'panel',
    article: "Ohm's law",
    webSource: null,
    preview: null,
    sourceNotes: false,
    verified: null,
  sourcesList: false,
    selectedId: 'n1',
    selectedEdgeId: 'e1',
    bottomTab: 'practice',
    graphView: 'prerequisites',
    challenge: { targetKind: 'node', targetId: 'n1' },
    writing: 'questions',
    entryId: 'q1',
  }
  const url = formatRouteUrl(state, true)
  assert.ok(url.endsWith('#panel'))
  const parsedUrl = new URL(url, 'http://localhost')
  assert.deepEqual(parseRoute(parsedUrl.search, parsedUrl.hash), state)
})

await test('formatRouteUrl omits screen hash on desktop URLs', () => {
  const url = formatRouteUrl({ ...emptyRoute, screen: 'graph', article: 'Voltage', selectedId: 'n2' }, false)
  assert.equal(url, '/?article=Voltage&node=n2')
})

await test('parseRoute forces bottomTab to practice when challenge param is present', () => {
  const parsed = parseRoute('?challenge=edge:e9', '#panel')
  assert.equal(parsed.bottomTab, 'practice')
  assert.deepEqual(parsed.challenge, { targetKind: 'edge', targetId: 'e9' })
})

await test('mergeRoute clears challenge when leaving practice tab', () => {
  const withChallenge: RouteState = {
    ...emptyRoute,
    bottomTab: 'practice',
    challenge: { targetKind: 'node', targetId: 'n1' },
    writing: null,
    entryId: null,
  }
  const next = mergeRoute(withChallenge, { bottomTab: 'todo' })
  assert.equal(next.challenge, null)
})

await test('desktop policy replaces when loading the first article from empty', () => {
  const next = mergeRoute(emptyRoute, { article: "Ohm's law" })
  assert.equal(decideHistoryMode(emptyRoute, next, false), 'replace')
})

await test('desktop policy pushes when switching from one article to another', () => {
  const prev = mergeRoute(emptyRoute, { article: "Ohm's law" })
  const next = mergeRoute(prev, { article: 'Electric current' })
  assert.equal(decideHistoryMode(prev, next, false), 'push')
})

await test('desktop policy replaces for selection, tab, graphView, and challenge changes', () => {
  const base = mergeRoute(emptyRoute, { article: "Ohm's law" })
  assert.equal(decideHistoryMode(base, mergeRoute(base, { selectedId: 'n1' }), false), 'replace')
  assert.equal(decideHistoryMode(base, mergeRoute(base, { bottomTab: 'todo' }), false), 'replace')
  assert.equal(decideHistoryMode(base, mergeRoute(base, { graphView: 'prerequisites' }), false), 'replace')
  assert.equal(
    decideHistoryMode(
      base,
      mergeRoute(base, { bottomTab: 'practice', challenge: { targetKind: 'node', targetId: 'n1' } }),
      false,
    ),
    'replace',
  )
})

await test('mobile policy replaces parallel view transitions and pushes article switches and challenge open', () => {
  const onReader = mergeRoute(emptyRoute, { screen: 'reader', article: "Ohm's law" })
  const onGraph = mergeRoute(onReader, { screen: 'graph' })
  const onPanel = mergeRoute(onGraph, { screen: 'panel', selectedId: 'n1', bottomTab: 'selection' })
  const onTodo = mergeRoute(onPanel, { bottomTab: 'todo' })
  const onPractice = mergeRoute(onTodo, { bottomTab: 'practice' })
  const onChallenge = mergeRoute(onPractice, { challenge: { targetKind: 'node', targetId: 'n1' } })

  assert.equal(decideHistoryMode(onReader, onGraph, true), 'replace')
  assert.equal(decideHistoryMode(onGraph, onPanel, true), 'replace')
  assert.equal(decideHistoryMode(onPanel, onTodo, true), 'replace')
  assert.equal(decideHistoryMode(onTodo, onPractice, true), 'replace')
  assert.equal(decideHistoryMode(onPractice, onChallenge, true), 'push')
  assert.equal(decideHistoryMode(onChallenge, onPractice, true), 'replace')
  assert.equal(decideHistoryMode(onReader, mergeRoute(onReader, { article: 'Voltage' }), true), 'push')
})

await test('mobile policy replaces when switching selected nodes or edges on Graph or Selection panel', () => {
  const onGraph = mergeRoute(emptyRoute, { screen: 'graph', article: "Ohm's law" })
  const nodeSelected = mergeRoute(onGraph, { selectedId: 'n1' })
  const edgeSelected = mergeRoute(nodeSelected, { selectedEdgeId: 'e1' })
  assert.equal(decideHistoryMode(onGraph, nodeSelected, true), 'replace')
  assert.equal(decideHistoryMode(nodeSelected, edgeSelected, true), 'replace')

  const nodeA = mergeRoute(emptyRoute, { screen: 'panel', bottomTab: 'selection', selectedId: 'n1' })
  const nodeB = mergeRoute(nodeA, { selectedId: 'n2' })
  assert.equal(decideHistoryMode(nodeA, nodeB, true), 'replace')
})

await test('desktop popstate restores only the popped article and keeps side-panel state', () => {
  const current: RouteState = {
    mode: 'workspace',
    screen: 'reader',
    article: 'Electric current',
    webSource: null,
    preview: null,
    sourceNotes: false,
    verified: null,
  sourcesList: false,
    selectedId: 'n2',
    selectedEdgeId: null,
    bottomTab: 'todo',
    graphView: 'prerequisites',
    challenge: null,
    writing: null,
    entryId: null,
  }
  const popped: RouteState = {
    mode: 'workspace',
    screen: 'reader',
    article: "Ohm's law",
    webSource: null,
    preview: null,
    sourceNotes: false,
    verified: null,
  sourcesList: false,
    selectedId: 'n1',
    selectedEdgeId: null,
    bottomTab: 'selection',
    graphView: 'edges',
    challenge: null,
    writing: null,
    entryId: null,
  }
  const resolved = resolvePopstate(current, popped, false)
  assert.equal(resolved.route.article, "Ohm's law")
  assert.equal(resolved.route.selectedId, 'n2')
  assert.equal(resolved.route.bottomTab, 'todo')
  assert.equal(resolved.route.graphView, 'prerequisites')
  assert.equal(resolved.needsUrlSync, true)
})

await test('mobile popstate restores popped article, reveals reader, and preserves parallel view state', () => {
  const current: RouteState = {
    mode: 'workspace',
    screen: 'graph',
    article: 'Electric current',
    webSource: null,
    preview: null,
    sourceNotes: false,
    verified: null,
  sourcesList: false,
    selectedId: 'n2',
    selectedEdgeId: null,
    bottomTab: 'todo',
    graphView: 'prerequisites',
    challenge: null,
    writing: null,
    entryId: null,
  }
  const popped: RouteState = {
    mode: 'workspace',
    screen: 'graph',
    article: "Ohm's law",
    webSource: null,
    preview: null,
    sourceNotes: false,
    verified: null,
  sourcesList: false,
    selectedId: 'n1',
    selectedEdgeId: null,
    bottomTab: 'selection',
    graphView: 'edges',
    challenge: null,
    writing: null,
    entryId: null,
  }
  const resolved = resolvePopstate(current, popped, true)
  assert.equal(resolved.route.article, "Ohm's law")
  assert.equal(resolved.route.screen, 'reader')
  assert.equal(resolved.route.selectedId, 'n2')
  assert.equal(resolved.route.bottomTab, 'todo')
  assert.equal(resolved.route.graphView, 'prerequisites')
  assert.equal(resolved.needsUrlSync, true)
})

await test('mobile popstate closes an open challenge without changing screen or article', () => {
  const current: RouteState = {
    mode: 'workspace',
    screen: 'panel',
    article: "Ohm's law",
    webSource: null,
    preview: null,
    sourceNotes: false,
    verified: null,
  sourcesList: false,
    selectedId: 'n1',
    selectedEdgeId: null,
    bottomTab: 'practice',
    graphView: 'edges',
    challenge: { targetKind: 'node', targetId: 'n1' },
    writing: null,
    entryId: null,
  }
  const popped: RouteState = {
    ...current,
    challenge: null,
    writing: null,
    entryId: null,
  }
  const resolved = resolvePopstate(current, popped, true)
  assert.equal(resolved.route.challenge, null)
  assert.equal(resolved.route.screen, 'panel')
  assert.equal(resolved.route.bottomTab, 'practice')
  assert.equal(resolved.needsUrlSync, false)
})

await test('mobile popstate stepping forward into a challenge reveals the practice panel', () => {
  const current: RouteState = {
    mode: 'workspace',
    screen: 'graph',
    article: "Ohm's law",
    webSource: null,
    preview: null,
    sourceNotes: false,
    verified: null,
  sourcesList: false,
    selectedId: 'n1',
    selectedEdgeId: null,
    bottomTab: 'todo',
    graphView: 'edges',
    challenge: null,
    writing: null,
    entryId: null,
  }
  const popped: RouteState = {
    mode: 'workspace',
    screen: 'panel',
    article: "Ohm's law",
    webSource: null,
    preview: null,
    sourceNotes: false,
    verified: null,
  sourcesList: false,
    selectedId: 'n1',
    selectedEdgeId: null,
    bottomTab: 'practice',
    graphView: 'edges',
    challenge: { targetKind: 'node', targetId: 'n1' },
    writing: null,
    entryId: null,
  }
  const resolved = resolvePopstate(current, popped, true)
  assert.deepEqual(resolved.route.challenge, { targetKind: 'node', targetId: 'n1' })
  assert.equal(resolved.route.screen, 'panel')
  assert.equal(resolved.route.bottomTab, 'practice')
  assert.equal(resolved.needsUrlSync, false)
})

await test('mergeRoute clears writing when the selected concept changes', () => {
  const writing = mergeRoute(emptyRoute, { selectedId: 'n1', writing: 'notes' })
  assert.equal(writing.writing, 'notes')
  assert.equal(mergeRoute(writing, { selectedId: 'n2' }).writing, null)
  assert.equal(mergeRoute(writing, { graphView: 'prerequisites' }).writing, 'notes')
})

await test('parseRoute ignores write without a selected concept or with an unknown kind', () => {
  assert.equal(parseRoute('?write=notes', '#graph').writing, null)
  assert.equal(parseRoute('?node=n1&write=chat', '#graph').writing, null)
  assert.equal(parseRoute('?node=n1&write=notes', '#graph').writing, 'notes')
})

await test('parseRoute reads entry only while write is set', () => {
  assert.equal(parseRoute('?node=n1&write=notes&entry=x1', '#graph').entryId, 'x1')
  assert.equal(parseRoute('?node=n1&entry=x1', '#graph').entryId, null)
})

await test('mergeRoute clears entryId when the pager closes or the concept changes', () => {
  const open = mergeRoute(emptyRoute, { selectedId: 'n1', writing: 'notes', entryId: 'x1' })
  assert.equal(mergeRoute(open, { writing: null }).entryId, null)
  assert.equal(mergeRoute(open, { selectedId: 'n2' }).entryId, null)
  assert.equal(mergeRoute(open, { graphView: 'prerequisites' }).entryId, 'x1')
})

await test('formatRouteUrl and parseRoute round-trip Web Source, notes and verified params', () => {
  const state: RouteState = {
    ...emptyRoute,
    screen: 'reader',
    webSource: 'ws1',
    sourceNotes: true,
    verified: 'n1',
  }
  const url = formatRouteUrl(state, true)
  assert.equal(url, '/?src=ws1&notes=1&verified=n1#read')
  const parsed = new URL(url, 'http://localhost')
  assert.deepEqual(parseRoute(parsed.search, parsed.hash), state)
})

await test('formatRouteUrl and parseRoute round-trip preview URLs', () => {
  const preview: RouteState = { ...emptyRoute, preview: 'https://blog.example.com/a?b=1&c=2', sourceNotes: true }
  const previewUrl = new URL(formatRouteUrl(preview, false), 'http://localhost')
  assert.deepEqual(parseRoute(previewUrl.search, previewUrl.hash), preview)
})

await test('formatRouteUrl and parseRoute round-trip the saved-articles list (sources=1)', () => {
  const listing: RouteState = { ...emptyRoute, screen: 'reader', article: 'Voltage', sourcesList: true }
  const url = formatRouteUrl(listing, true)
  assert.equal(url, '/?article=Voltage&sources=1#read')
  const parsed = new URL(url, 'http://localhost')
  assert.deepEqual(parseRoute(parsed.search, parsed.hash), listing)
  assert.equal(parseRoute('?sources=0', '').sourcesList, false)
  assert.equal(decideHistoryMode(emptyRoute, mergeRoute(emptyRoute, { sourcesList: true }), false), 'push')
  assert.equal(mergeRoute(listing, { webSource: 'ws1' }).sourcesList, false)
})

await test('parseRoute keeps only one reader source: preview, then src, then article', () => {
  const all = parseRoute('?article=Voltage&src=ws1&preview=https://a.example/x', '')
  assert.equal(all.preview, 'https://a.example/x')
  assert.equal(all.webSource, null)
  assert.equal(all.article, null)

  const srcAndArticle = parseRoute('?article=Voltage&src=ws1', '')
  assert.equal(srcAndArticle.webSource, 'ws1')
  assert.equal(srcAndArticle.article, null)
})

await test('parseRoute drops notes without a Web Source or preview, and verified without a reader source', () => {
  assert.equal(parseRoute('?article=Voltage&notes=1', '').sourceNotes, false)
  assert.equal(parseRoute('?src=ws1&notes=1', '').sourceNotes, true)
  assert.equal(parseRoute('?preview=https://a.example/x&notes=1', '').sourceNotes, true)
  assert.equal(parseRoute('?verified=all', '').verified, null)
  assert.equal(parseRoute('?article=Voltage&verified=all', '').verified, 'all')
})

await test('mergeRoute opening one reader source closes the others', () => {
  const onArticle = mergeRoute(emptyRoute, { article: 'Voltage' })
  const onSource = mergeRoute(onArticle, { webSource: 'ws1' })
  assert.equal(onSource.webSource, 'ws1')
  assert.equal(onSource.article, null)

  const onPreview = mergeRoute(onSource, { preview: 'https://a.example/x' })
  assert.equal(onPreview.preview, 'https://a.example/x')
  assert.equal(onPreview.webSource, null)

  const back = mergeRoute(onPreview, { article: 'Ohm\'s law' })
  assert.deepEqual([back.preview, back.webSource, back.article], [null, null, 'Ohm\'s law'])
})

await test('mergeRoute saving a preview replaces it with the Web Source and keeps notes open', () => {
  const previewing = mergeRoute(emptyRoute, { preview: 'https://a.example/x', sourceNotes: true })
  const saved = mergeRoute(previewing, { webSource: 'ws1', sourceNotes: true })
  assert.equal(saved.preview, null)
  assert.equal(saved.webSource, 'ws1')
  assert.equal(saved.sourceNotes, true)
})

await test('mergeRoute closes source notes when the reader leaves Web Sources or a concept is selected', () => {
  const open = mergeRoute(emptyRoute, { webSource: 'ws1', sourceNotes: true })
  assert.equal(mergeRoute(open, { article: 'Voltage' }).sourceNotes, false)
  assert.equal(mergeRoute(open, { selectedId: 'n1' }).sourceNotes, false)
  assert.equal(mergeRoute(open, { selectedEdgeId: 'e1' }).sourceNotes, false)
  assert.equal(mergeRoute(open, { graphView: 'prerequisites' }).sourceNotes, true)
  assert.equal(mergeRoute(open, { selectedId: 'n1', sourceNotes: true }).sourceNotes, true)
})

await test('mergeRoute clears verified when the reader source changes unless the patch sets it', () => {
  const scoped = mergeRoute(emptyRoute, { article: 'Voltage', verified: 'n1' })
  assert.equal(scoped.verified, 'n1')
  assert.equal(mergeRoute(scoped, { selectedId: 'n2' }).verified, 'n1')
  assert.equal(mergeRoute(scoped, { article: 'Current' }).verified, null)
  assert.equal(mergeRoute(scoped, { webSource: 'ws1', verified: 'n1' }).verified, 'n1')
})

await test('history pushes switching between any two reader sources and replaces the first load', () => {
  const article = mergeRoute(emptyRoute, { article: 'Voltage' })
  const source = mergeRoute(article, { webSource: 'ws1' })
  const preview = mergeRoute(source, { preview: 'https://a.example/x' })
  assert.equal(decideHistoryMode(emptyRoute, mergeRoute(emptyRoute, { webSource: 'ws1' }), false), 'replace')
  assert.equal(decideHistoryMode(article, source, false), 'push')
  assert.equal(decideHistoryMode(source, preview, true), 'push')
  assert.equal(decideHistoryMode(source, mergeRoute(source, { verified: 'all' }), false), 'replace')
})

await test('history pushes opening source notes on phone only', () => {
  const reading = mergeRoute(emptyRoute, { webSource: 'ws1' })
  const notes = mergeRoute(reading, { sourceNotes: true })
  assert.equal(decideHistoryMode(reading, notes, true), 'push')
  assert.equal(decideHistoryMode(reading, notes, false), 'replace')
  assert.equal(decideHistoryMode(notes, reading, true), 'replace')
})

await test('phone popstate closes source notes and reopens them on the reader screen', () => {
  const reading = mergeRoute(emptyRoute, { screen: 'reader', webSource: 'ws1' })
  const notes = mergeRoute(reading, { sourceNotes: true })
  const back = resolvePopstate(notes, reading, true)
  assert.equal(back.route.sourceNotes, false)
  assert.equal(back.route.webSource, 'ws1')
  assert.equal(back.needsUrlSync, false)

  const forward = resolvePopstate({ ...reading, screen: 'graph' }, notes, true)
  assert.equal(forward.route.sourceNotes, true)
  assert.equal(forward.route.screen, 'reader')
})

await test('desktop popstate restores the popped Web Source and verified scope but keeps panel state', () => {
  const current: RouteState = { ...emptyRoute, article: 'Voltage', selectedId: 'n2', bottomTab: 'todo' }
  const popped: RouteState = { ...emptyRoute, webSource: 'ws1', verified: 'n1', selectedId: 'n1' }
  const resolved = resolvePopstate(current, popped, false)
  assert.equal(resolved.route.webSource, 'ws1')
  assert.equal(resolved.route.article, null)
  assert.equal(resolved.route.verified, 'n1')
  assert.equal(resolved.route.selectedId, 'n2')
  assert.equal(resolved.needsUrlSync, true)
})

await test('readerSourceOf names what the reader shows', () => {
  assert.equal(readerSourceOf(emptyRoute), null)
  assert.deepEqual(readerSourceOf({ ...emptyRoute, article: 'Voltage' }), { kind: 'wikipedia', title: 'Voltage' })
  assert.deepEqual(readerSourceOf({ ...emptyRoute, webSource: 'ws1' }), { kind: 'web', id: 'ws1' })
  assert.deepEqual(readerSourceOf({ ...emptyRoute, preview: 'https://a.example/x' }), { kind: 'preview', url: 'https://a.example/x' })
})

await test('parseRoute reads mode=tutor and defaults anything else to workspace', () => {
  assert.equal(parseRoute('?mode=tutor', '').mode, 'tutor')
  assert.equal(parseRoute('?mode=graph', '').mode, 'workspace')
  assert.equal(parseRoute('?article=Voltage', '').mode, 'workspace')
})

await test('formatRouteUrl writes mode only for tutor and round-trips it', () => {
  const tutor = mergeRoute(emptyRoute, { mode: 'tutor', article: 'Voltage' })
  const url = formatRouteUrl(tutor, false)
  assert.equal(url, '/?mode=tutor&article=Voltage')
  const parsedUrl = new URL(url, 'http://localhost')
  assert.deepEqual(parseRoute(parsedUrl.search, parsedUrl.hash), tutor)
  assert.equal(formatRouteUrl(mergeRoute(tutor, { mode: 'workspace' }), false), '/?article=Voltage')
})

await test('desktop policy pushes when switching between workspace and tutor', () => {
  const reading = mergeRoute(emptyRoute, { article: "Ohm's law" })
  const tutoring = mergeRoute(reading, { mode: 'tutor' })
  assert.equal(decideHistoryMode(reading, tutoring, false), 'push')
  assert.equal(decideHistoryMode(tutoring, reading, false), 'push')
  assert.equal(decideHistoryMode(tutoring, tutoring, false), 'replace')
})

await test('desktop popstate restores the popped mode', () => {
  const tutoring = mergeRoute(emptyRoute, { mode: 'tutor', article: "Ohm's law", selectedId: 'n1' })
  const popped = mergeRoute(emptyRoute, { article: "Ohm's law" })
  const resolved = resolvePopstate(tutoring, popped, false)
  assert.equal(resolved.route.mode, 'workspace')
  assert.equal(resolved.route.selectedId, 'n1')
})

await test('the tutor never carries Practice: mergeRoute and parseRoute drop tab and challenge', () => {
  const practicing = mergeRoute(emptyRoute, {
    article: 'Voltage',
    bottomTab: 'practice',
    challenge: { targetKind: 'node', targetId: 'n1' },
  })
  const tutoring = mergeRoute(practicing, { mode: 'tutor' })
  assert.equal(tutoring.bottomTab, 'selection')
  assert.equal(tutoring.challenge, null)
  assert.equal(formatRouteUrl(tutoring, false), '/?mode=tutor&article=Voltage')
  const typed = parseRoute('?mode=tutor&tab=practice&challenge=node:n1', '')
  assert.equal(typed.bottomTab, 'selection')
  assert.equal(typed.challenge, null)
})

await test('desktop Progress, Back, Graph: Practice follows the history entry and Graph closes it', () => {
  const tutoring = mergeRoute(emptyRoute, { mode: 'tutor', article: 'Voltage' })
  const progress = mergeRoute(tutoring, { mode: 'workspace', bottomTab: 'practice' })
  assert.equal(formatRouteUrl(progress, false), '/?article=Voltage&tab=practice')

  const back = resolvePopstate(progress, parseRoute('?mode=tutor&article=Voltage', ''), false)
  assert.equal(back.route.mode, 'tutor')
  assert.equal(back.route.bottomTab, 'selection')
  assert.equal(back.needsUrlSync, false)

  const forward = resolvePopstate(back.route, parseRoute('?article=Voltage&tab=practice', ''), false)
  assert.equal(forward.route.mode, 'workspace')
  assert.equal(forward.route.bottomTab, 'practice')

  const graph = mergeRoute(back.route, { mode: 'workspace', bottomTab: 'selection' })
  assert.equal(graph.bottomTab, 'selection')
  assert.equal(formatRouteUrl(graph, false), '/?article=Voltage')
})

await test('a finished save replaces its own preview and leaves any other route alone', () => {
  const previewing = mergeRoute(emptyRoute, { preview: 'https://a.example/post', sourceNotes: true })
  const saved = showSavedPreview(previewing, 'https://a.example/post', 'w1')
  assert.equal(formatRouteUrl(saved, false), '/?src=w1&notes=1')

  const listing = mergeRoute(previewing, { sourcesList: true })
  assert.equal(showSavedPreview(listing, 'https://a.example/post', 'w1').sourcesList, true)

  for (const moved of [{ preview: 'https://b.example/post' }, { article: 'Voltage' }, { webSource: 'w2' }]) {
    const route = mergeRoute(previewing, moved)
    assert.deepEqual(showSavedPreview(route, 'https://a.example/post', 'w1'), route)
  }
})

await test('desktop popstate closes a Practice popover the popped entry does not have', () => {
  const practicing = mergeRoute(emptyRoute, {
    article: 'Voltage',
    bottomTab: 'practice',
    challenge: { targetKind: 'node', targetId: 'n1' },
  })
  const resolved = resolvePopstate(practicing, parseRoute("?article=Ohm's+law", ''), false)
  assert.equal(resolved.route.bottomTab, 'selection')
  assert.equal(resolved.route.challenge, null)
})

await test('phone routes are always workspace and phone URLs never carry mode', () => {
  const tutoring = mergeRoute(emptyRoute, { mode: 'tutor', article: 'Voltage', screen: 'graph' })
  assert.equal(formatRouteUrl(tutoring, true), '/?article=Voltage#graph')
  assert.equal(forLayout(tutoring, true).mode, 'workspace')
  assert.equal(forLayout(tutoring, false), tutoring)

  const reading = forLayout(tutoring, true)
  assert.equal(decideHistoryMode(tutoring, reading, true), 'replace')

  const popped = parseRoute('?mode=tutor&article=Voltage', '#graph')
  const resolved = resolvePopstate(reading, popped, true)
  assert.equal(resolved.route.mode, 'workspace')
  assert.equal(formatRouteUrl(resolved.route, true), '/?article=Voltage#graph')
  assert.equal(resolved.needsUrlSync, true)
})

// Every normalized route a layout can hold: (phone × mode × bottomTab × screen × challenge ×
// article), crossed with selection × writing so mergeRoute's pager rules are covered too.
function* normalizedRoutes(phone: boolean): Generator<RouteState> {
  const challenges: Array<ChallengeRef | null> = [
    null,
    { targetKind: 'node', targetId: 'n1' },
    { targetKind: 'edge', targetId: 'e:1' },
  ]
  for (const mode of ['workspace', 'tutor'] as const) {
    for (const bottomTab of ['selection', 'todo', 'practice'] as const) {
      for (const screen of ['reader', 'graph', 'panel'] as const) {
        for (const challenge of challenges) {
          for (const article of [null, "Ohm's law", 'C# & F#?']) {
            for (const selectedId of [null, 'n1']) {
              for (const writing of [null, 'notes'] as const) {
                const patch = { mode, bottomTab, screen, challenge, article, selectedId, writing, entryId: writing && 'x1' }
                yield forLayout(mergeRoute(emptyRoute, patch), phone)
              }
            }
          }
        }
      }
    }
  }
}

function roundTrip(route: RouteState, phone: boolean): RouteState {
  const url = new URL(formatRouteUrl(route, phone), 'http://localhost')
  return parseRoute(url.search, url.hash)
}

await test('every normalized route round-trips through its URL and keeps each layout’s URL shape', () => {
  for (const phone of [true, false]) {
    for (const route of normalizedRoutes(phone)) {
      const url = formatRouteUrl(route, phone)
      // Desktop URLs carry no screen, so the screen parses back as the default.
      assert.deepEqual(roundTrip(route, phone), phone ? route : { ...route, screen: 'reader' }, url)
      if (phone) {
        assert.ok(!url.includes('mode='), url)
      } else {
        assert.ok(!url.includes('#'), url)
      }
    }
  }
})

await test('resolvePopstate never yields a tutor route with Practice or a phone route in the tutor', () => {
  const popped = [...normalizedRoutes(true), ...normalizedRoutes(false)].flatMap((r) => [
    roundTrip(r, true),
    roundTrip(r, false),
  ])
  const uniquePopped = [...new Map(popped.map((r) => [JSON.stringify(r), r])).values()]
  for (const phone of [true, false]) {
    for (const current of normalizedRoutes(phone)) {
      for (const entry of uniquePopped) {
        const { route } = resolvePopstate(current, entry, phone)
        const label = `${phone ? 'phone' : 'desktop'} ${JSON.stringify(current)} <- ${JSON.stringify(entry)}`
        if (route.mode === 'tutor') {
          assert.equal(route.bottomTab, 'selection', label)
          assert.equal(route.challenge, null, label)
        }
        if (phone) { assert.equal(route.mode, 'workspace', label) }
        if (route.challenge) { assert.equal(route.bottomTab, 'practice', label) }
      }
    }
  }
})
