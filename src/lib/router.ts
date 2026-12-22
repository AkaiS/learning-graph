import type { EntryKind } from '../../shared/types.ts'

export type BottomTab = 'selection' | 'todo' | 'practice'
export type GraphView = 'edges' | 'prerequisites'
export type PhoneScreen = 'reader' | 'graph' | 'panel'
export type NavKind = 'init' | 'push' | 'replace' | 'pop'
export type HistoryMode = 'auto' | 'push' | 'replace'
// Desktop shows either the reading workspace or the Socratic tutor workspace (param `mode`).
// Phone has no tutor: its routes are always `workspace` and its URLs never carry `mode`.
export type AppMode = 'workspace' | 'tutor'

export interface ChallengeRef {
  targetKind: 'node' | 'edge'
  targetId: string
}

export interface RouteState {
  mode: AppMode
  screen: PhoneScreen
  article: string | null
  webSource: string | null
  preview: string | null
  sourceNotes: boolean
  verified: string | null
  sourcesList: boolean
  selectedId: string | null
  selectedEdgeId: string | null
  bottomTab: BottomTab
  graphView: GraphView
  challenge: ChallengeRef | null
  // Phone concept sheet open on its notes/questions pager (param `write`).
  writing: EntryKind | null
  // The note or question open in that pager (param `entry`); null follows the newest.
  entryId: string | null
}

export type ReaderSource =
  | { kind: 'wikipedia'; title: string }
  | { kind: 'web'; id: string }
  | { kind: 'preview'; url: string }

const SOURCE_KEYS = ['preview', 'webSource', 'article'] as const
type SourceKey = (typeof SOURCE_KEYS)[number]

const SCREEN_HASH: Record<PhoneScreen, string> = {
  reader: '#read',
  graph: '#graph',
  panel: '#panel',
}

export function readerSourceOf(route: Pick<RouteState, 'article' | 'webSource' | 'preview'>): ReaderSource | null {
  if (route.webSource) { return { kind: 'web', id: route.webSource } }
  if (route.preview) { return { kind: 'preview', url: route.preview } }
  if (route.article) { return { kind: 'wikipedia', title: route.article } }
  return null
}

function readerKey(route: RouteState): string | null {
  const source = readerSourceOf(route)
  if (!source) { return null }
  return source.kind === 'wikipedia' ? `w:${source.title}` : source.kind === 'web' ? `s:${source.id}` : `p:${source.url}`
}

export function sameChallenge(a: ChallengeRef | null, b: ChallengeRef | null): boolean {
  if (a === b) { return true }
  if (!a || !b) { return false }
  return a.targetKind === b.targetKind && a.targetId === b.targetId
}

export function sameRoute(a: RouteState, b: RouteState): boolean {
  return (
    a.mode === b.mode &&
    a.screen === b.screen &&
    a.article === b.article &&
    a.webSource === b.webSource &&
    a.preview === b.preview &&
    a.sourceNotes === b.sourceNotes &&
    a.verified === b.verified &&
    a.sourcesList === b.sourcesList &&
    a.selectedId === b.selectedId &&
    a.selectedEdgeId === b.selectedEdgeId &&
    a.bottomTab === b.bottomTab &&
    a.graphView === b.graphView &&
    sameChallenge(a.challenge, b.challenge) &&
    a.writing === b.writing &&
    a.entryId === b.entryId
  )
}

function parseChallenge(raw: string | null): ChallengeRef | null {
  if (!raw) { return null }
  const sep = raw.indexOf(':')
  if (sep < 1) { return null }
  const kind = raw.slice(0, sep)
  const id = raw.slice(sep + 1).trim()
  if ((kind !== 'node' && kind !== 'edge') || !id) { return null }
  return { targetKind: kind, targetId: id }
}

function exclusiveSources(sources: Record<SourceKey, string | null>): Record<SourceKey, string | null> {
  const winner = SOURCE_KEYS.find((key) => sources[key] !== null)
  return {
    preview: winner === 'preview' ? sources.preview : null,
    webSource: winner === 'webSource' ? sources.webSource : null,
    article: winner === 'article' ? sources.article : null,
  }
}

export function parseRoute(search: string, hash: string): RouteState {
  const params = new URLSearchParams(search)
  const screen: PhoneScreen = hash === '#graph' ? 'graph' : hash === '#panel' ? 'panel' : 'reader'
  const sources = exclusiveSources({
    preview: params.get('preview')?.trim() || null,
    webSource: params.get('src')?.trim() || null,
    article: params.get('article')?.trim() || null,
  })
  const selectedId = params.get('node')?.trim() || null
  const selectedEdgeId = params.get('edge')?.trim() || null
  const mode: AppMode = params.get('mode') === 'tutor' ? 'tutor' : 'workspace'
  const rawTab = mode === 'tutor' ? null : params.get('tab')
  const challenge = mode === 'tutor' ? null : parseChallenge(params.get('challenge'))
  const bottomTab: BottomTab =
    challenge !== null
      ? 'practice'
      : rawTab === 'todo'
        ? 'todo'
        : rawTab === 'practice'
          ? 'practice'
          : 'selection'
  const graphView: GraphView = params.get('view') === 'prerequisites' ? 'prerequisites' : 'edges'
  const rawWrite = params.get('write')
  const writing: EntryKind | null =
    selectedId && (rawWrite === 'notes' || rawWrite === 'questions') ? rawWrite : null
  const notesSource = sources.webSource !== null || sources.preview !== null
  const readable = notesSource || sources.article !== null
  return {
    mode,
    screen,
    ...sources,
    sourceNotes: notesSource && params.get('notes') === '1',
    verified: readable ? params.get('verified')?.trim() || null : null,
    sourcesList: params.get('sources') === '1',
    selectedId,
    selectedEdgeId,
    bottomTab,
    graphView,
    challenge,
    writing,
    entryId: writing ? params.get('entry')?.trim() || null : null,
  }
}

export function formatRouteUrl(route: RouteState, phone: boolean, pathname = '/'): string {
  const params = new URLSearchParams()
  if (route.mode === 'tutor' && !phone) { params.set('mode', 'tutor') }
  if (route.article) { params.set('article', route.article) }
  if (route.webSource) { params.set('src', route.webSource) }
  if (route.preview) { params.set('preview', route.preview) }
  if (route.sourceNotes && (route.webSource || route.preview)) { params.set('notes', '1') }
  if (route.verified && readerSourceOf(route)) { params.set('verified', route.verified) }
  if (route.sourcesList) { params.set('sources', '1') }
  if (route.selectedId) { params.set('node', route.selectedId) }
  if (route.selectedEdgeId) { params.set('edge', route.selectedEdgeId) }
  if (route.bottomTab !== 'selection') { params.set('tab', route.bottomTab) }
  if (route.graphView !== 'edges') { params.set('view', route.graphView) }
  if (route.challenge && route.bottomTab === 'practice') {
    params.set('challenge', `${route.challenge.targetKind}:${route.challenge.targetId}`)
  }
  if (route.writing && route.selectedId) {
    params.set('write', route.writing)
    if (route.entryId) { params.set('entry', route.entryId) }
  }
  const qs = params.toString()
  const query = qs ? `?${qs}` : ''
  const hash = phone ? SCREEN_HASH[route.screen] : ''
  return `${pathname}${query}${hash}`
}

// Phone has no tutor, so a phone route is always `workspace`.
export function forLayout(route: RouteState, phone: boolean): RouteState {
  return phone && route.mode !== 'workspace' ? { ...route, mode: 'workspace' } : route
}

export function mergeRoute(prev: RouteState, patch: Partial<RouteState>): RouteState {
  const next: RouteState = { ...prev, ...patch }
  const opened = SOURCE_KEYS.find((key) => key in patch && patch[key])
  for (const key of SOURCE_KEYS) {
    if (opened && key !== opened) { next[key] = null }
  }
  if (opened && !('sourcesList' in patch)) {
    next.sourcesList = false
  }
  if (readerKey(next) !== readerKey(prev) && !('verified' in patch)) {
    next.verified = null
  }
  if (!readerSourceOf(next)) {
    next.verified = null
  }
  if (!next.webSource && !next.preview) {
    next.sourceNotes = false
  } else if (
    !('sourceNotes' in patch) &&
    ((next.selectedId && next.selectedId !== prev.selectedId) || (next.selectedEdgeId && next.selectedEdgeId !== prev.selectedEdgeId))
  ) {
    next.sourceNotes = false
  }
  // Practice opens in the workspace, so the tutor never carries it.
  if (next.mode === 'tutor') {
    next.bottomTab = 'selection'
  }
  if (next.bottomTab !== 'practice') {
    next.challenge = null
  }
  // The notes/questions pager belongs to a selected concept.
  if (!next.selectedId || (next.selectedId !== prev.selectedId && !('writing' in patch))) {
    next.writing = null
  }
  if (!next.writing) {
    next.entryId = null
  }
  return next
}

/** The route after the page previewed at `previewUrl` is saved: unchanged once the reader has left that preview. */
export function showSavedPreview(prev: RouteState, previewUrl: string, webSourceId: string): RouteState {
  if (prev.preview !== previewUrl) { return prev }
  return mergeRoute(prev, { webSource: webSourceId, sourcesList: prev.sourcesList })
}

export function decideHistoryMode(
  prev: RouteState,
  next: RouteState,
  phone: boolean,
  explicit: HistoryMode = 'auto',
): 'push' | 'replace' {
  if (explicit === 'push' || explicit === 'replace') { return explicit }
  if (sameRoute(prev, next)) { return 'replace' }
  if (!phone && prev.mode !== next.mode) { return 'push' }

  const prevKey = readerKey(prev)
  const nextKey = readerKey(next)
  if (prevKey !== null && nextKey !== null && prevKey !== nextKey) { return 'push' }

  if (!prev.sourcesList && next.sourcesList) { return 'push' }

  if (phone && prev.challenge === null && next.challenge !== null) {
    return 'push'
  }

  if (phone && !prev.sourceNotes && next.sourceNotes) { return 'push' }

  return 'replace'
}

export interface PopstateResolution {
  route: RouteState
  needsUrlSync: boolean
}

export function resolvePopstate(
  current: RouteState,
  popped: RouteState,
  phone: boolean,
): PopstateResolution {
  const restored: RouteState = {
    ...current,
    article: popped.article,
    webSource: popped.webSource,
    preview: popped.preview,
    verified: popped.verified,
    sourcesList: popped.sourcesList,
    sourceNotes: popped.sourceNotes,
  }
  if (!phone) {
    // The desktop Practice popover is open exactly when the route says `practice`, so it
    // follows the popped entry; the other tabs are side-panel state and stay as they are.
    const practiceChanged = popped.bottomTab === 'practice' || current.bottomTab === 'practice'
    const merged = mergeRoute(current, {
      mode: popped.mode,
      article: popped.article,
      webSource: popped.webSource,
      preview: popped.preview,
      verified: popped.verified,
      sourcesList: popped.sourcesList,
      sourceNotes: popped.sourceNotes,
      bottomTab: practiceChanged ? popped.bottomTab : current.bottomTab,
      challenge: popped.challenge,
    })
    return {
      route: merged,
      needsUrlSync: !sameRoute(merged, popped),
    }
  }

  const readerChanged = readerKey(popped) !== readerKey(current)
  const challengeChanged = !sameChallenge(current.challenge, popped.challenge)
  const merged: RouteState = {
    ...restored,
    mode: 'workspace',
    challenge: popped.challenge,
  }
  if (challengeChanged && popped.challenge !== null) {
    merged.screen = 'panel'
    merged.bottomTab = 'practice'
  } else if ((readerChanged || (popped.sourceNotes && !current.sourceNotes)) && popped.challenge === null) {
    merged.screen = 'reader'
  }
  return {
    route: merged,
    needsUrlSync: !sameRoute(merged, popped),
  }
}
