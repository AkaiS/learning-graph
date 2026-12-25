import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { and, asc, desc, eq, inArray, or } from 'drizzle-orm'
import { trimmedCoursePlace, webSourceTitle } from '../shared/coursePlace.ts'
import type {
  Article,
  CoursePlace,
  MatchingArticle,
  SourcePassage,
  VerifiedPassage,
  WebCaptureMethod,
  WebSourceCapture,
  WebSourcePreview,
  WebSourceSummary,
} from '../shared/types.ts'
import { extractWikipediaTitle, normalizeUrl, toSafeWebUrl } from '../shared/webUrl.ts'
import type { SafeWebUrl } from '../shared/webUrl.ts'
import { displayTitle } from './articleLinks.ts'
import { articleParagraphs } from './articleText.ts'
import { extractBrowserPage } from './browserCapture.ts'
import { saveWebSourceRow } from './conceptSources.ts'
import { db } from './db.ts'
import { deleteJudgments, latestJudgment, linkedNodeIds, nodeNotes } from './entries.ts'
import { headOf, queryWindow } from './judge.ts'
import type { Source } from './judge.ts'
import { nodes, noteNodes, notes, sourceDocs, sourceSections, webSources } from './schema.ts'
import { ensureWebSourceIndexed } from './sourceIndex.ts'
import { sqlLike } from './sqlLike.ts'
import { extractWebArticle } from './webCapture.ts'
import type { WebArticle } from './webCapture.ts'
import { fetchPage } from './webFetch.ts'

type WebSourceRow = typeof webSources.$inferSelect

/** A bad URL, or a Wikipedia URL that belongs in the Wikipedia reader. The route answers 400. */
export class WebSourceInputError extends Error {
  readonly wikipediaTitle: string | null

  constructor(message: string, wikipediaTitle: string | null = null) {
    super(message)
    this.wikipediaTitle = wikipediaTitle
  }
}

export interface WebSourceDeps {
  fetchPage: typeof fetchPage
}

/** A preview that expired or was evicted, so saving it could store a different edition. The route answers 409. */
export class WebSourceConflictError extends Error {}

/** A Concept Node named in the request does not exist. The route answers 404. */
export class WebSourceNotFoundError extends Error {}

const defaultDeps: WebSourceDeps = { fetchPage }

function urlKeyOf(url: string): string {
  let key: string
  try {
    key = normalizeUrl(url)
  } catch (error) {
    throw new WebSourceInputError(error instanceof Error ? error.message : String(error))
  }
  const wikipediaTitle = extractWikipediaTitle(url)
  if (wikipediaTitle) { throw new WebSourceInputError('Open Wikipedia articles in the Wikipedia reader', wikipediaTitle) }
  return key
}

interface SourceNoteStats {
  noteCount: number
  unlinkedNoteCount: number
  linkedNodeIds: Array<string>
}

function sourceNoteStats(ids: Array<string>): Map<string, SourceNoteStats> {
  if (ids.length === 0) { return new Map() }
  const sourceNotes = db
    .select({ id: notes.id, webSourceId: notes.webSourceId })
    .from(notes)
    .where(inArray(notes.webSourceId, ids))
    .all()
  const noteIds = sourceNotes.map((n) => n.id)
  const links = noteIds.length
    ? db.select({ noteId: noteNodes.noteId, nodeId: noteNodes.nodeId }).from(noteNodes).where(inArray(noteNodes.noteId, noteIds)).all()
    : []
  const nodesByNote = new Map<string, Array<string>>()
  for (const link of links) {
    const list = nodesByNote.get(link.noteId) ?? []
    list.push(link.nodeId)
    nodesByNote.set(link.noteId, list)
  }
  const bySource = new Map<string, { noteCount: number; unlinkedNoteCount: number; nodeSet: Set<string> }>()
  for (const n of sourceNotes) {
    const sid = n.webSourceId ?? ''
    const entry = bySource.get(sid) ?? { noteCount: 0, unlinkedNoteCount: 0, nodeSet: new Set() }
    entry.noteCount++
    const linked = nodesByNote.get(n.id) ?? []
    if (linked.length === 0) { entry.unlinkedNoteCount++ }
    for (const nodeId of linked) { entry.nodeSet.add(nodeId) }
    bySource.set(sid, entry)
  }
  return new Map(
    [...bySource.entries()].map(([sid, s]) => [
      sid,
      { noteCount: s.noteCount, unlinkedNoteCount: s.unlinkedNoteCount, linkedNodeIds: [...s.nodeSet] },
    ]),
  )
}

function toSummaries(rows: Array<Omit<WebSourceRow, 'html'>>): Array<WebSourceSummary> {
  const stats = sourceNoteStats(rows.map((r) => r.id))
  return rows.map((r) => {
    const s = stats.get(r.id)
    return {
      id: r.id,
      url: r.url,
      title: r.title,
      siteName: r.siteName,
      byline: r.byline,
      captureMethod: r.captureMethod,
      capturedAt: r.capturedAt,
      noteCount: s?.noteCount ?? 0,
      unlinkedNoteCount: s?.unlinkedNoteCount ?? 0,
      linkedNodeIds: s?.linkedNodeIds ?? [],
      pdfMeta: r.pdfMeta ?? null,
      coursePlace: r.coursePlace,
    }
  })
}

export const summaryColumns = {
  id: webSources.id,
  urlKey: webSources.urlKey,
  url: webSources.url,
  title: webSources.title,
  siteName: webSources.siteName,
  byline: webSources.byline,
  contentHash: webSources.contentHash,
  captureMethod: webSources.captureMethod,
  capturedAt: webSources.capturedAt,
  pdfHash: webSources.pdfHash,
  pdfMeta: webSources.pdfMeta,
  coursePlace: webSources.coursePlace,
}

export function summaryOf(row: Omit<WebSourceRow, 'html'>): WebSourceSummary {
  return toSummaries([row])[0]
}

const PREVIEW_TTL_MS = 30 * 60 * 1000
const PREVIEW_MAX = 20
interface CachedPreview {
  previewId: string
  requestedUrlKey: string
  finalUrlKey: string
  url: SafeWebUrl
  article: WebArticle
  coursePlace: CoursePlace | null
  method: 'server_fetch' | 'browser_dom'
  fetchedAt: string
  expiresAt: number
}
const previewCache = new Map<string, CachedPreview>()

function cachedPreview(find: (p: CachedPreview) => boolean): CachedPreview | null {
  const at = Date.now()
  for (const [id, p] of previewCache) {
    if (p.expiresAt <= at) { previewCache.delete(id) }
  }
  for (const [id, p] of previewCache) {
    if (find(p)) {
      previewCache.delete(id)
      previewCache.set(id, p)
      return p
    }
  }
  return null
}

function rememberPreview(p: CachedPreview) {
  previewCache.set(p.previewId, p)
  while (previewCache.size > PREVIEW_MAX) {
    const oldest = previewCache.keys().next().value
    if (oldest === undefined) { break }
    previewCache.delete(oldest)
  }
}

export function clearPreviewCache() {
  previewCache.clear()
}

interface FetchedArticle {
  urlKey: string
  url: SafeWebUrl
  article: WebArticle
}

async function fetchArticle(url: string, deps: WebSourceDeps): Promise<FetchedArticle> {
  const page = await deps.fetchPage(url)
  const urlKey = urlKeyOf(page.url)
  return { urlKey, url: toSafeWebUrl(page.url), article: extractWebArticle(page.html, page.url) }
}

function newPreview(preview: Omit<CachedPreview, 'previewId' | 'fetchedAt' | 'expiresAt'>): CachedPreview {
  const p: CachedPreview = {
    ...preview,
    previewId: randomUUID(),
    fetchedAt: new Date().toISOString(),
    expiresAt: Date.now() + PREVIEW_TTL_MS,
  }
  rememberPreview(p)
  return p
}

async function fetchedPreview(url: string, requestedUrlKey: string, deps: WebSourceDeps): Promise<CachedPreview> {
  const hit = cachedPreview(
    (p) => p.method === 'server_fetch' && (p.requestedUrlKey === requestedUrlKey || p.finalUrlKey === requestedUrlKey),
  )
  if (hit) { return hit }
  const { urlKey: finalUrlKey, url: finalUrl, article } = await fetchArticle(url, deps)
  return newPreview({ requestedUrlKey, finalUrlKey, url: finalUrl, article, coursePlace: null, method: 'server_fetch' })
}

export interface PreviewInput {
  url: string
  /** The page as the learner's browser shows it. The server then fetches nothing. */
  html?: string
  title?: string
}

export async function previewWebSource({ url, html, title }: PreviewInput, deps: WebSourceDeps = defaultDeps): Promise<WebSourcePreview> {
  const urlKey = urlKeyOf(url)
  const preview = html
    ? newPreview({ requestedUrlKey: urlKey, finalUrlKey: urlKey, url: toSafeWebUrl(url), ...extractBrowserPage(html, url, title), method: 'browser_dom' })
    : await fetchedPreview(url, urlKey, deps)
  const { article, coursePlace } = preview
  return {
    previewId: preview.previewId,
    url: preview.url,
    title: article.title,
    siteName: article.siteName,
    byline: article.byline,
    html: article.html,
    fetchedAt: preview.fetchedAt,
    coursePlace,
  }
}

export function lookupWebSource(url: string): WebSourceSummary | null {
  const row = db.select(summaryColumns).from(webSources).where(eq(webSources.urlKey, urlKeyOf(url))).get()
  return row ? summaryOf(row) : null
}

export interface CaptureInput {
  url: string
  html?: string
  title?: string
  previewId?: string
  /** The Course Place as the learner corrected it. */
  coursePlace?: CoursePlace
}

type SummaryRow = Omit<WebSourceRow, 'html'>

interface CapturePlan {
  urlKey: string
  url: SafeWebUrl
  captured: { article: WebArticle; method: WebCaptureMethod; coursePlace: CoursePlace | null } | null
  /** Null when the learner cleared every part, undefined when they sent none. */
  correctedPlace: CoursePlace | null | undefined
}

type DbTx = Parameters<Parameters<typeof db.transaction>[0]>[0]

const savedSource = (urlKey: string, conn: Pick<typeof db, 'select'> = db): SummaryRow | undefined =>
  conn.select(summaryColumns).from(webSources).where(eq(webSources.urlKey, urlKey)).get()

async function planCapture(input: CaptureInput, deps: WebSourceDeps): Promise<CapturePlan> {
  const requestedUrlKey = urlKeyOf(input.url)
  const correctedPlace = input.coursePlace && trimmedCoursePlace(input.coursePlace)
  if (input.html) {
    const url = toSafeWebUrl(input.url)
    const page = extractBrowserPage(input.html, url, input.title)
    return { urlKey: requestedUrlKey, url, captured: { ...page, method: 'browser_dom' }, correctedPlace }
  }
  if (input.previewId) {
    const preview = cachedPreview(
      (p) => p.previewId === input.previewId && (p.requestedUrlKey === requestedUrlKey || p.finalUrlKey === requestedUrlKey),
    )
    if (!preview) { throw new WebSourceConflictError('Preview expired. Reload the page before saving.') }
    return { urlKey: preview.finalUrlKey, url: preview.url, captured: preview, correctedPlace }
  }
  if (savedSource(requestedUrlKey)) { return { urlKey: requestedUrlKey, url: toSafeWebUrl(input.url), captured: null, correctedPlace } }
  const fetched = await fetchArticle(input.url, deps)
  return {
    urlKey: fetched.urlKey,
    url: fetched.url,
    captured: { article: fetched.article, method: 'server_fetch', coursePlace: null },
    correctedPlace,
  }
}

function commitCapture(tx: DbTx, { urlKey, url, captured, correctedPlace }: CapturePlan): WebSourceCapture {
  const existing = savedSource(urlKey, tx)
  if (existing) {
    const pageChanged = !!captured && captured.article.contentHash !== existing.contentHash
    const coursePlace = correctedPlace === undefined ? (existing.coursePlace ?? captured?.coursePlace ?? null) : correctedPlace
    const hasNotes = !!tx.select({ id: notes.id }).from(notes).where(eq(notes.webSourceId, existing.id)).get()
    if (hasNotes || (!pageChanged && isDeepStrictEqual(coursePlace, existing.coursePlace))) {
      return { source: summaryOf(existing), created: false, pageChanged }
    }
    const row = tx
      .update(webSources)
      .set({
        ...(captured && pageChanged && articleColumns(captured)),
        coursePlace,
        title: webSourceTitle(coursePlace, captured?.article.title ?? existing.title),
      })
      .where(eq(webSources.id, existing.id))
      .returning(summaryColumns)
      .get()
    saveWebSourceRow(tx, row)
    return { source: summaryOf(row), created: false, pageChanged }
  }
  if (!captured) { throw new Error('Nothing to capture') }
  const coursePlace = correctedPlace === undefined ? captured.coursePlace : correctedPlace
  const row = tx
    .insert(webSources)
    .values({
      id: randomUUID(),
      urlKey,
      url,
      ...articleColumns(captured),
      coursePlace,
      title: webSourceTitle(coursePlace, captured.article.title),
    })
    .returning(summaryColumns)
    .get()
  saveWebSourceRow(tx, row)
  return { source: summaryOf(row), created: true, pageChanged: false }
}

/**
 * Saves a Web Source, or returns the one already saved for this URL, and brings its block index
 * up to date. A Web Source with Notes keeps its html forever, because Source Passages point into
 * it by paragraph id. A new capture leaves its title and Course Place too: only `setCoursePlace` changes them.
 */
export async function captureWebSource(input: CaptureInput, deps: WebSourceDeps = defaultDeps): Promise<WebSourceCapture> {
  const plan = await planCapture(input, deps)
  const capture = db.transaction((tx) => commitCapture(tx, plan))
  ensureWebSourceIndexed(capture.source.id)
  return capture
}

/** Corrects where a saved page sits in its course, and its title with it. Its html, and so its Notes' Source Passages, stay as they are. */
export function setCoursePlace(id: string, corrected: CoursePlace): WebSourceSummary {
  const coursePlace = trimmedCoursePlace(corrected)
  if (!coursePlace) { throw new WebSourceInputError('Fill in at least one course detail') }
  return db.transaction((tx) => {
    const existing = tx.select({ title: webSources.title }).from(webSources).where(eq(webSources.id, id)).get()
    if (!existing) { throw new WebSourceNotFoundError('Web source not found') }
    const row = tx
      .update(webSources)
      .set({ coursePlace, title: webSourceTitle(coursePlace, existing.title) })
      .where(eq(webSources.id, id))
      .returning(summaryColumns)
      .get()
    saveWebSourceRow(tx, row)
    return summaryOf(row)
  })
}

export interface CaptureNoteInput {
  url: string
  previewId?: string
  coursePlace?: CoursePlace
  text: string
  nodeIds: Array<string>
  /** Where the learner was reading, as POST /notes takes it. */
  sourceSectionId?: number | null
  sourcePage?: number | null
  readingBlockId?: string | null
}

function assertNodesExist(ids: Array<string>) {
  if (ids.length === 0) { return }
  const found = new Set(db.select({ id: nodes.id }).from(nodes).where(inArray(nodes.id, ids)).all().map((n) => n.id))
  if (ids.some((id) => !found.has(id))) { throw new WebSourceNotFoundError('Concept not found') }
}

/**
 * Saves a Web Source and one Note on it in one transaction, then brings its block index up to
 * date. Every check runs before the first write, so a refused request leaves no Web Source and
 * no Note behind.
 */
export async function captureWebSourceNote(
  input: CaptureNoteInput,
  deps: WebSourceDeps = defaultDeps,
): Promise<{ source: WebSourceSummary; note: typeof notes.$inferSelect }> {
  const text = input.text.trim()
  if (!text) { throw new WebSourceInputError('text is required') }
  const nodeIds = [...new Set(input.nodeIds)]
  assertNodesExist(nodeIds)
  const plan = await planCapture({ url: input.url, previewId: input.previewId, coursePlace: input.coursePlace }, deps)
  const { sourceSectionId = null, sourcePage = null, readingBlockId = null } = input
  const saved = db.transaction((tx) => {
    assertNodesExist(nodeIds)
    const { source } = commitCapture(tx, plan)
    if (sourceSectionId !== null && !sectionOf(tx, source.id, sourceSectionId)) {
      throw new WebSourceInputError('sourceSectionId is not a section of this Web Source')
    }
    const at = new Date().toISOString()
    const note = db
      .insert(notes)
      .values({ id: randomUUID(), webSourceId: source.id, text, createdAt: at, sourceSectionId, sourcePage, readingBlockId })
      .returning()
      .get()
    for (const nodeId of nodeIds) { db.insert(noteNodes).values({ noteId: note.id, nodeId, linkedAt: at }).run() }
    return { source: toSummaries(db.select(summaryColumns).from(webSources).where(eq(webSources.id, source.id)).all())[0], note }
  })
  ensureWebSourceIndexed(saved.source.id)
  return saved
}

const sectionOf = (tx: DbTx, webSourceId: string, sectionId: number) =>
  tx
    .select({ id: sourceSections.id })
    .from(sourceSections)
    .innerJoin(sourceDocs, eq(sourceDocs.id, sourceSections.docId))
    .where(and(eq(sourceSections.id, sectionId), eq(sourceDocs.webSourceId, webSourceId)))
    .get()

function articleColumns({ article: a, method }: { article: WebArticle; method: WebCaptureMethod }) {
  return { siteName: a.siteName, byline: a.byline, html: a.html, contentHash: a.contentHash, captureMethod: method, capturedAt: new Date().toISOString() }
}

export function listWebSources(q?: string): Array<WebSourceSummary> {
  const term = q?.trim()
  const rows = db
    .select(summaryColumns)
    .from(webSources)
    .where(
      term
        ? or(sqlLike(webSources.title, term), sqlLike(webSources.url, term), sqlLike(webSources.siteName, term))
        : undefined,
    )
    .orderBy(desc(webSources.capturedAt))
    .all()
  return toSummaries(rows)
}

export function getWebSource(id: string): Article | null {
  const row = db.select().from(webSources).where(eq(webSources.id, id)).get()
  return row
    ? {
        title: row.title,
        html: row.html,
        canonicalUrl: row.pdfHash ? `/api/web-sources/${row.id}/pdf` : row.url,
        fetchedAt: row.capturedAt,
        revision: null,
        webSourceId: row.id,
        siteName: row.siteName,
        pdfMeta: row.pdfMeta ?? null,
      }
    : null
}

/**
 * The Web Source as a judge Source, so Note Judgments cite its `lgp-<n>` paragraphs. One at or
 * under MAX_ARTICLE_CHARS goes whole. A longer one goes as the sourceWindow that `queries` pick
 * from its block index, or as its head when there are no queries.
 */
export function loadWebSource(id: string, queries: Array<string> = []): Source | null {
  const row = db.select().from(webSources).where(eq(webSources.id, id)).get()
  if (!row) { return null }
  const paragraphs = articleParagraphs(row.html)
  const head = headOf(paragraphs)
  const window = head.length < paragraphs.length && queries.length > 0 ? queryWindow(ensureWebSourceIndexed(row.id), queries) : null
  if (window) { return window }
  const source: Source = { title: row.title, revision: null, paragraphs: head, webSourceId: row.id, contentHash: row.contentHash }
  if (row.pdfMeta?.parseHash) { source.parseHash = row.pdfMeta.parseHash }
  return source
}

export function webSourceNotes(id: string) {
  return db.select().from(notes).where(eq(notes.webSourceId, id)).orderBy(asc(notes.createdAt)).all()
}

export type DeleteWebSourceResult =
  | { status: 'deleted'; nodeIds: Array<string>; deletedPdfHash: string | null }
  | { status: 'not_found' }
  | { status: 'has_notes'; noteCount: number }

/**
 * Deletes a Web Source. With Notes on it, only when `withNotes` is set, and then its Notes and their judgments go too.
 * The caller passes `deletedPdfHash` to `cleanupOrphanPdf`, which removes the raw PDF once no Web Source uses it.
 */
export function deleteWebSource(id: string, withNotes: boolean): DeleteWebSourceResult {
  const source = db.select({ pdfHash: webSources.pdfHash }).from(webSources).where(eq(webSources.id, id)).get()
  if (!source) { return { status: 'not_found' } }
  const noteIds = webSourceNotes(id).map((n) => n.id)
  if (noteIds.length > 0 && !withNotes) { return { status: 'has_notes', noteCount: noteIds.length } }
  const nodeIds = [...new Set([...linkedNodeIds(noteIds).values()].flat())]
  db.transaction(() => {
    deleteJudgments('note', noteIds)
    if (noteIds.length > 0) { db.delete(notes).where(inArray(notes.id, noteIds)).run() }
    db.delete(webSources).where(eq(webSources.id, id)).run()
  })
  return { status: 'deleted', nodeIds, deletedPdfHash: source.pdfHash }
}

type ArticleKey = string
const wikipediaKey = (title: string): ArticleKey => `wikipedia:${displayTitle(title)}`
const webKey = (id: string): ArticleKey => `web:${id}`

function passageKey(p: SourcePassage): ArticleKey {
  return p.webSourceId ? webKey(p.webSourceId) : wikipediaKey(p.articleTitle)
}

/**
 * The Matching Articles of a Concept Node: each Wikipedia article or Web Source that one of
 * its Notes was written on or verified against, most verified Notes first.
 */
export function matchingArticles(nodeId: string): Array<MatchingArticle> {
  const node = db.select().from(nodes).where(eq(nodes.id, nodeId)).get()
  if (!node) { return [] }
  const own = nodeNotes(nodeId)
  const links = linkedNodeIds(own.map((n) => n.id))
  const firstNodes = new Map(
    db
      .select({ id: nodes.id, articleTitle: nodes.articleTitle })
      .from(nodes)
      .where(inArray(nodes.id, [...new Set([...links.values()].flatMap((ids) => ids.slice(0, 1)))]))
      .all()
      .map((n) => [n.id, n.articleTitle]),
  )

  const rows = new Map<ArticleKey, MatchingArticle>()
  const row = (key: ArticleKey, init: () => Omit<MatchingArticle, 'noteCount' | 'verifiedNoteCount' | 'firstVerifiedPassage'>) => {
    let r = rows.get(key)
    if (!r) {
      r = { ...init(), noteCount: 0, verifiedNoteCount: 0, firstVerifiedPassage: null }
      rows.set(key, r)
    }
    return r
  }
  const webRefs = new Map(
    db
      .select({ id: webSources.id, title: webSources.title, siteName: webSources.siteName })
      .from(webSources)
      .where(inArray(webSources.id, [...new Set(own.flatMap((n) => (n.webSourceId ? [n.webSourceId] : [])))]))
      .all()
      .map((s) => [s.id, s]),
  )
  const touch = (key: ArticleKey, title: string) => {
    if (key.startsWith('web:')) {
      const ref = webRefs.get(key.slice('web:'.length))
      return ref ? row(key, () => ({ kind: 'web', title: ref.title, webSourceId: ref.id, siteName: ref.siteName })) : null
    }
    return row(key, () => ({ kind: 'wikipedia', title: displayTitle(title), webSourceId: null, siteName: null }))
  }

  for (const note of own) {
    const judgment = latestJudgment('note', note.id)
    const written = new Map<ArticleKey, string>()
    if (note.webSourceId) { written.set(webKey(note.webSourceId), '') }
    else {
      const judged = judgment?.sourcePassages ?? []
      const title = judged[0]?.articleTitle ?? firstNodes.get(links.get(note.id)?.[0] ?? '') ?? null
      if (title) { written.set(wikipediaKey(title), title) }
    }
    for (const p of judgment?.sourcePassages ?? []) { written.set(passageKey(p), p.articleTitle) }

    for (const [key, title] of written) {
      const r = touch(key, title)
      if (!r) { continue }
      r.noteCount++
      const verified = judgment?.verdict === 'correct' ? judgment.sourcePassages.filter((p) => passageKey(p) === key) : []
      if (verified.length > 0) {
        r.verifiedNoteCount++
        r.firstVerifiedPassage ??= verified[0]
      }
    }
  }
  return [...rows.values()].sort(
    (a, b) => b.verifiedNoteCount - a.verifiedNoteCount || b.noteCount - a.noteCount || a.title.localeCompare(b.title),
  )
}

export interface VerifiedPassageFilter {
  article?: string
  webSourceId?: string
  nodeId?: string
}

/** Source Passages cited by `correct` Note Judgments in one article, optionally only for one Concept Node's Notes. */
export function verifiedPassages(filter: VerifiedPassageFilter): Array<VerifiedPassage> {
  const wanted = filter.webSourceId ? webKey(filter.webSourceId) : filter.article ? wikipediaKey(filter.article) : null
  if (!wanted) { return [] }
  const noteIds = filter.nodeId
    ? nodeNotes(filter.nodeId).map((n) => n.id)
    : db.select({ id: notes.id }).from(notes).orderBy(asc(notes.createdAt)).all().map((n) => n.id)
  const links = linkedNodeIds(noteIds)
  const out: Array<VerifiedPassage> = []
  for (const noteId of noteIds) {
    const judgment = latestJudgment('note', noteId)
    if (judgment?.verdict !== 'correct') { continue }
    for (const sourcePassage of judgment.sourcePassages) {
      if (passageKey(sourcePassage) === wanted) { out.push({ noteId, nodeIds: links.get(noteId) ?? [], sourcePassage }) }
    }
  }
  return out
}

