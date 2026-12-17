import type { ReferenceTab } from './tutorModel.ts'

const SCROLL_KEY = 'lg:articleScrolls'
const VIEWPORT_KEY = 'lg:graphViewports'
const DRAFT_PREFIX = 'lg:draft:'
const QUICK_NOTE_OPEN_KEY = 'lg:ui:quickNoteOpen'
const QUICK_NOTE_TARGET_KEY = 'lg:ui:quickNoteTarget'
const NODE_PANEL_TAB_KEY = 'lg:ui:nodePanelTab'
const VERIFIED_HIGHLIGHTS_KEY = 'lg:ui:verifiedHighlights'
const TUTOR_LAYOUT_KEY = 'lg:ui:tutorLayout'
export const DOMAIN_KEY = 'learning-graph.domain'
export const LAST_ARTICLE_KEY = 'lg:lastArticle'

const MAX_SCROLL_ENTRIES = 40
const MAX_VIEWPORT_ENTRIES = 25

export interface SavedViewport {
  x: number
  y: number
  zoom: number
}

export interface StoredNodePanelTabs {
  tab: 'notes' | 'questions'
}

function readLocal(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function writeLocal(key: string, value: string | null): void {
  try {
    if (value === null) { localStorage.removeItem(key) }
    else { localStorage.setItem(key, value) }
  } catch {
    // Storage unavailable or full; ignore.
  }
}

function isObject(value: unknown): value is object {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function parseStoredObject(raw: string | null): object | null {
  if (!raw) { return null }
  try {
    const parsed: unknown = JSON.parse(raw)
    return isObject(parsed) ? parsed : null
  } catch {
    return null
  }
}

function readScrollMap(raw: string | null): Map<string, number> {
  const out = new Map<string, number>()
  const obj = parseStoredObject(raw)
  if (!obj) { return out }
  for (const [k, v] of Object.entries(obj)) {
    if (isFiniteNumber(v) && v >= 0) { out.set(k, v) }
  }
  return out
}

function parseViewport(value: unknown): SavedViewport | null {
  if (!isObject(value)) { return null }
  const x = 'x' in value ? value.x : undefined
  const y = 'y' in value ? value.y : undefined
  const zoom = 'zoom' in value ? value.zoom : undefined
  if (isFiniteNumber(x) && isFiniteNumber(y) && isFiniteNumber(zoom) && zoom > 0) {
    return { x, y, zoom }
  }
  return null
}

function readViewportMap(raw: string | null): Map<string, SavedViewport> {
  const out = new Map<string, SavedViewport>()
  const obj = parseStoredObject(raw)
  if (!obj) { return out }
  for (const [k, v] of Object.entries(obj)) {
    const vp = parseViewport(v)
    if (vp) { out.set(k, vp) }
  }
  return out
}

export function loadStoredDomain(): string | null {
  return readLocal(DOMAIN_KEY)
}

export function saveStoredDomain(id: string | null): void {
  writeLocal(DOMAIN_KEY, id)
}

export function loadLastArticle(): string | null {
  return readLocal(LAST_ARTICLE_KEY)
}

export function saveLastArticle(title: string | null): void {
  writeLocal(LAST_ARTICLE_KEY, title)
}

// The phone ConceptSheet's draft, one per concept and entry kind.
export const conceptDraftKey = (id: string, kind: 'notes' | 'questions') => `concept:${kind}:${id}`

export function loadDraft(key: string): string {
  return readLocal(DRAFT_PREFIX + key) ?? ''
}

export function saveDraft(key: string, value: string): void {
  writeLocal(DRAFT_PREFIX + key, value ? value : null)
}

export function clearDraft(key: string): void {
  writeLocal(DRAFT_PREFIX + key, null)
}

export function loadQuickNoteOpen(): boolean {
  return readLocal(QUICK_NOTE_OPEN_KEY) === '1'
}

export function saveQuickNoteOpen(open: boolean): void {
  writeLocal(QUICK_NOTE_OPEN_KEY, open ? '1' : null)
}

export function loadQuickNoteTarget(): 'article' | 'selected' {
  return readLocal(QUICK_NOTE_TARGET_KEY) === 'selected' ? 'selected' : 'article'
}

export function saveQuickNoteTarget(choice: 'article' | 'selected'): void {
  writeLocal(QUICK_NOTE_TARGET_KEY, choice === 'selected' ? 'selected' : null)
}

export function loadVerifiedHighlights(): boolean {
  return readLocal(VERIFIED_HIGHLIGHTS_KEY) === '1'
}

export function saveVerifiedHighlights(on: boolean): void {
  writeLocal(VERIFIED_HIGHLIGHTS_KEY, on ? '1' : null)
}

export function loadNodePanelTabs(): StoredNodePanelTabs {
  const obj = parseStoredObject(readLocal(NODE_PANEL_TAB_KEY))
  if (!obj) { return { tab: 'notes' } }
  return { tab: 'tab' in obj && obj.tab === 'questions' ? 'questions' : 'notes' }
}

export function saveNodePanelTabs(state: StoredNodePanelTabs): void {
  writeLocal(NODE_PANEL_TAB_KEY, JSON.stringify(state))
}

// The tutor workspace's reference sidebar: open tab, width and whether it is open.
export interface StoredTutorLayout {
  tab?: ReferenceTab
  sideWidth?: number
  sideOpen?: boolean
}

export function loadTutorLayout(): StoredTutorLayout {
  const obj = parseStoredObject(readLocal(TUTOR_LAYOUT_KEY))
  if (!obj) { return {} }
  const tab = 'tab' in obj ? obj.tab : undefined
  const sideWidth = 'sideWidth' in obj ? obj.sideWidth : undefined
  const sideOpen = 'sideOpen' in obj ? obj.sideOpen : undefined
  return {
    tab: tab === 'toolkit' || tab === 'articles' ? tab : undefined,
    sideWidth: isFiniteNumber(sideWidth) ? sideWidth : undefined,
    sideOpen: typeof sideOpen === 'boolean' ? sideOpen : undefined,
  }
}

export function saveTutorLayout(layout: Required<StoredTutorLayout>): void {
  writeLocal(TUTOR_LAYOUT_KEY, JSON.stringify(layout))
}

export function loadArticleScroll(title: string): number {
  return readScrollMap(readLocal(SCROLL_KEY)).get(title) ?? 0
}

export function saveArticleScroll(title: string, scrollTop: number): void {
  if (!title || !Number.isFinite(scrollTop)) { return }
  const map = readScrollMap(readLocal(SCROLL_KEY))
  map.delete(title)
  map.set(title, Math.max(0, Math.round(scrollTop)))
  while (map.size > MAX_SCROLL_ENTRIES) {
    const oldest = map.keys().next().value
    if (oldest === undefined) { break }
    map.delete(oldest)
  }
  writeLocal(SCROLL_KEY, JSON.stringify(Object.fromEntries(map)))
}

export function viewportKey(domainId: string | null, view: string): string {
  return `${domainId ?? '__all__'}:${view}`
}

export function loadGraphViewport(key: string): SavedViewport | null {
  return readViewportMap(readLocal(VIEWPORT_KEY)).get(key) ?? null
}

export function saveGraphViewport(key: string, vp: SavedViewport): void {
  if (!Number.isFinite(vp.x) || !Number.isFinite(vp.y) || !Number.isFinite(vp.zoom) || vp.zoom <= 0) { return }
  const map = readViewportMap(readLocal(VIEWPORT_KEY))
  map.delete(key)
  map.set(key, { x: vp.x, y: vp.y, zoom: vp.zoom })
  while (map.size > MAX_VIEWPORT_ENTRIES) {
    const oldest = map.keys().next().value
    if (oldest === undefined) { break }
    map.delete(oldest)
  }
  writeLocal(VIEWPORT_KEY, JSON.stringify(Object.fromEntries(map)))
}

// Mobile Safari can evict a backgrounded tab without firing pagehide; visibilitychange to hidden is the last reliable event.
export function subscribePageHide(onFlush: () => void): () => void {
  const onVisibility = () => {
    if (document.visibilityState === 'hidden') { onFlush() }
  }
  document.addEventListener('visibilitychange', onVisibility)
  window.addEventListener('pagehide', onFlush)
  return () => {
    document.removeEventListener('visibilitychange', onVisibility)
    window.removeEventListener('pagehide', onFlush)
  }
}
