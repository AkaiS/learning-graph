import assert from 'node:assert/strict'
import test from 'node:test'
import { decideHistoryMode, formatRouteUrl, mergeRoute, parseRoute, resolvePopstate } from './router.ts'
import type { RouteState } from './router.ts'

const emptyRoute: RouteState = {
  screen: 'reader',
  article: null,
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
    screen: 'panel',
    article: "Ohm's law",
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
    screen: 'reader',
    article: 'Electric current',
    selectedId: 'n2',
    selectedEdgeId: null,
    bottomTab: 'todo',
    graphView: 'prerequisites',
    challenge: null,
    writing: null,
    entryId: null,
  }
  const popped: RouteState = {
    screen: 'reader',
    article: "Ohm's law",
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
    screen: 'graph',
    article: 'Electric current',
    selectedId: 'n2',
    selectedEdgeId: null,
    bottomTab: 'todo',
    graphView: 'prerequisites',
    challenge: null,
    writing: null,
    entryId: null,
  }
  const popped: RouteState = {
    screen: 'graph',
    article: "Ohm's law",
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
    screen: 'panel',
    article: "Ohm's law",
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
    screen: 'graph',
    article: "Ohm's law",
    selectedId: 'n1',
    selectedEdgeId: null,
    bottomTab: 'todo',
    graphView: 'edges',
    challenge: null,
    writing: null,
    entryId: null,
  }
  const popped: RouteState = {
    screen: 'panel',
    article: "Ohm's law",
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
