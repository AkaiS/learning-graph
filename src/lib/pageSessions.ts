import type { TabAccess } from '../../shared/embedBridge.ts'
import type { WebSourcePreview, WebSourceSummary } from '../../shared/types.ts'
import { extractWikipediaTitle, normalizeUrl } from '../../shared/webUrl.ts'
import { trimmedCoursePlace, webSourceTitle } from '../../shared/coursePlace.ts'
import { fieldsOf, placeOf, reread, sameFields, withField } from './coursePlaceFields.ts'
import type { PlaceField, PlaceFields } from './coursePlaceFields.ts'

/** The browser tab beside the panel. `url` is '' when Chrome hides it from the extension. */
export interface PanelTab {
  url: string
  title: string
  access: TabAccess
}

export interface CapturedPage {
  url: string
  title: string
  html: string
}

/** One read of a page: the snapshot, and what the server found in it. */
export interface ReadPage {
  captured: CapturedPage
  preview: WebSourcePreview
}

type ReadStatus = { status: 'idle' } | { status: 'reading'; requestId: string } | { status: 'failed'; message: string }

/** Everything the panel holds for one page: what it read, the learner's corrections, and the Note being written. */
export interface PageSession {
  key: string
  url: string
  title: string
  lookup: { status: 'loading' | 'failed' | 'done'; requestId: string }
  source: WebSourceSummary | null
  read: ReadStatus
  page: ReadPage | null
  /** The Course Place as edited. Null when the page is not a course page. */
  fields: PlaceFields | null
  draft: string
  nodeIds: Array<string>
  saving: boolean
  saveError: string | null
}

export interface PanelState {
  tab: PanelTab | null
  /** Counts tab reports, so returning to a tab looks its page up again. */
  revision: number
  shownKey: string | null
  sessions: Record<string, PageSession>
}

export type PanelAction =
  | { type: 'tab'; tab: PanelTab }
  | { type: 'show'; key: string | null }
  | { type: 'lookup'; key: string; requestId: string }
  | { type: 'found'; key: string; requestId: string; source: WebSourceSummary | null }
  | { type: 'lookup-failed'; key: string; requestId: string }
  | { type: 'reading'; key: string; requestId: string }
  | { type: 'read'; key: string; requestId: string; page: ReadPage }
  | { type: 'read-failed'; key: string; requestId: string; message: string }
  | { type: 'edit-place'; key: string; field: PlaceField; text: string }
  | { type: 'draft'; key: string; draft: string }
  | { type: 'link'; key: string; nodeIds: Array<string> }
  | { type: 'saving'; key: string }
  /** `note` is the text of the Note saved with it, or null when only the page was saved. */
  | { type: 'saved'; key: string; source: WebSourceSummary | null; note: string | null }
  | { type: 'place-corrected'; key: string; source: WebSourceSummary }
  | { type: 'save-failed'; key: string; message: string }

export const NO_PAGES: PanelState = { tab: null, revision: 0, shownKey: null, sessions: {} }

const NO_REQUEST = ''

/** What identifies the page at `url`, or null when the panel cannot take Notes on it. */
export function pageKey(url: string): string | null {
  return /^https?:\/\//i.test(url) && extractWikipediaTitle(url) === null ? normalizeUrl(url) : null
}

/** The Web Source title this session has or would be saved with. */
export function sessionTitle({ source, page, fields, title }: PageSession): string {
  if (source) { return source.title }
  return webSourceTitle(fields && trimmedCoursePlace(placeOf(fields)), page?.preview.title ?? title)
}

export const hasDraft = (session: PageSession) => session.draft.trim() !== ''

const foundFields = (page: ReadPage | null) => (page?.preview.coursePlace ? fieldsOf(page.preview.coursePlace) : null)

function hasUnsavedWork(session: PageSession): boolean {
  const found = foundFields(session.page)
  return hasDraft(session) || session.saving || (session.source === null && found !== null && session.fields !== null && !sameFields(session.fields, found))
}

function newSession(key: string, { url, title }: PanelTab): PageSession {
  return {
    key, url, title, source: null, page: null, fields: null, draft: '', nodeIds: [], saving: false, saveError: null,
    lookup: { status: 'loading', requestId: NO_REQUEST },
    read: { status: 'idle' },
  }
}

/** The tab moved or was reported again. A page with a Note being written stays shown until the learner leaves it. */
function withTab(state: PanelState, tab: PanelTab): PanelState {
  const before = state.tab && pageKey(state.tab.url)
  const key = pageKey(tab.url)
  const moved = state.tab === null || key !== before
  const shown = state.shownKey === null ? undefined : state.sessions[state.shownKey]
  const shownKey = !moved || (shown && hasDraft(shown)) ? state.shownKey : key
  const kept = Object.values(state.sessions).filter((session) => session.key === key || session.key === shownKey || hasUnsavedWork(session))
  const sessions = Object.fromEntries(kept.map((session) => [session.key, session]))
  if (key !== null) {
    const session = sessions[key] ?? newSession(key, tab)
    const retry = session.read.status === 'failed' && (moved || tab.access !== state.tab?.access)
    sessions[key] = { ...session, url: tab.url, title: tab.title || session.title, read: retry ? { status: 'idle' } : session.read }
  }
  return { tab, revision: state.revision + 1, shownKey, sessions }
}

function withRead(session: PageSession, page: ReadPage): PageSession {
  const found = foundFields(page)
  const before = foundFields(session.page)
  const fields = found && before && session.fields ? reread(session.fields, before, found) : found
  return { ...session, page, fields, read: { status: 'idle' }, saveError: null }
}

type SessionAction = Exclude<PanelAction, { type: 'tab' | 'show' }>

function sessionReducer(session: PageSession, action: SessionAction): PageSession {
  const isLatest = (requestId: string) => session.read.status === 'reading' && session.read.requestId === requestId
  switch (action.type) {
    case 'lookup':
      return { ...session, lookup: { status: session.lookup.status === 'done' ? 'done' : 'loading', requestId: action.requestId } }
    case 'found':
      return session.lookup.requestId === action.requestId ? { ...session, source: action.source, lookup: { ...session.lookup, status: 'done' } } : session
    case 'lookup-failed':
      return session.lookup.requestId === action.requestId && session.lookup.status !== 'done'
        ? { ...session, lookup: { ...session.lookup, status: 'failed' } }
        : session
    case 'reading':
      return { ...session, read: { status: 'reading', requestId: action.requestId } }
    case 'read':
      return isLatest(action.requestId) ? withRead(session, action.page) : session
    case 'read-failed':
      return isLatest(action.requestId) ? { ...session, read: { status: 'failed', message: action.message } } : session
    case 'edit-place':
      return session.fields ? { ...session, fields: withField(session.fields, action.field, action.text) } : session
    case 'draft':
      return { ...session, draft: action.draft }
    case 'link':
      return { ...session, nodeIds: action.nodeIds }
    case 'saving':
      return { ...session, saving: true, saveError: null }
    case 'saved': {
      // The learner may have typed on while the Note was being saved.
      const written = action.note !== null && session.draft.trim() === action.note
      return {
        ...session,
        saving: false,
        source: action.source ?? session.source,
        lookup: { status: 'done', requestId: NO_REQUEST },
        draft: written ? '' : session.draft,
        nodeIds: written ? [] : session.nodeIds,
      }
    }
    case 'place-corrected':
      return { ...session, source: action.source, lookup: { status: 'done', requestId: NO_REQUEST } }
    case 'save-failed':
      return { ...session, saving: false, saveError: action.message }
  }
}

/** Each reply names its page, so a late one changes that page's session and no other. */
export function panelReducer(state: PanelState, action: PanelAction): PanelState {
  if (action.type === 'tab') { return withTab(state, action.tab) }
  if (action.type === 'show') { return { ...state, shownKey: action.key } }
  const session = state.sessions[action.key]
  if (!session) { return state }
  return { ...state, sessions: { ...state.sessions, [action.key]: sessionReducer(session, action) } }
}

export function shownSession(state: PanelState): PageSession | null {
  return state.shownKey === null ? null : (state.sessions[state.shownKey] ?? null)
}

/** Whether the tab beside the panel is on this session's page. */
export function isOpenPage(state: PanelState, key: string): boolean {
  return state.tab !== null && pageKey(state.tab.url) === key
}

/** The page to read now without a click: shown, open in the tab, readable, and neither saved nor read yet. */
export function pageToRead(state: PanelState): string | null {
  const session = shownSession(state)
  if (!session || state.tab?.access === 'none' || !isOpenPage(state, session.key)) { return null }
  const { lookup, source, page, read } = session
  return lookup.status === 'done' && !source && !page && read.status === 'idle' ? session.key : null
}
