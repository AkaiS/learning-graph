import { z } from 'zod/mini'
import {
  Article,
  Challenge,
  Domain,
  GraphEdge,
  GraphNode,
  Judgment,
  MatchingArticle,
  NodeEntry,
  Practice,
  Prerequisite,
  QuestionAnswer,
  Source,
  UnderstandingCheck,
  VerifiedPassage,
  WebSourceCapture,
  WebSourcePreview,
  WebSourceSummary,
} from '../shared/types'
import type {
  ChallengeMode,
  CoursePlace,
  EntryKind,
  Mastery,
  MasteryStage,
  Note,
  NodeStatus,
  PdfParserChoice,
  PdfSourceMeta,
  PracticeItem,
  PracticeKind,
  PracticeTargetKind,
  SourcePassage,
  UnderstandingCheckGap,
  Verdict,
  WebSourceRef,
} from '../shared/types'

export type {
  Article,
  Challenge,
  ChallengeMode,
  CoursePlace,
  Domain,
  EntryKind,
  GraphEdge,
  GraphNode,
  Judgment,
  Mastery,
  MasteryStage,
  MatchingArticle,
  NodeEntry,
  Note,
  Practice,
  NodeStatus,
  PdfSourceMeta,
  PracticeItem,
  PracticeKind,
  PracticeTargetKind,
  Prerequisite,
  QuestionAnswer,
  Source,
  SourcePassage,
  UnderstandingCheck,
  UnderstandingCheckGap,
  Verdict,
  VerifiedPassage,
  WebSourceCapture,
  WebSourcePreview,
  WebSourceRef,
  WebSourceSummary,
}

export interface VerifiedPassageScope {
  article?: string
  webSourceId?: string
  nodeId?: string
}

const TitleSuggestion = z.object({ title: z.string(), description: z.nullable(z.string()) })
export type TitleSuggestion = z.infer<typeof TitleSuggestion>

async function fetchOk(path: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(`/api${path}`, {
    ...init,
    // Every JSON body is a string from `json()`; a FormData body sets its own multipart Content-Type.
    headers: typeof init?.body === 'string' ? { 'Content-Type': 'application/json' } : undefined,
  })
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null)
    throw Object.assign(new Error(hasErrorField(body) ? body.error : `Request failed: ${res.status}`), { status: res.status })
  }
  return res
}

/** Whether the server refused because what the request refers to is gone or has changed (409). */
export function isConflict(error: unknown): boolean {
  return typeof error === 'object' && error !== null && 'status' in error && error.status === 409
}

async function send(path: string, init: RequestInit): Promise<void> {
  await fetchOk(path, init)
}

async function request<T>(schema: z.ZodMiniType<T>, path: string, init?: RequestInit): Promise<T> {
  return schema.parse(await (await fetchOk(path, init)).json())
}

function hasErrorField(body: unknown): body is { error: string } {
  return typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string'
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) })

export const api = {
  getGraph: () =>
    request(z.object({ nodes: z.array(GraphNode), edges: z.array(GraphEdge), domains: z.array(Domain) }), '/graph'),
  createNode: (
    term: string,
    x: number,
    y: number,
    articleTitle: string | null,
    domainId: string | null,
    autoResolveWikipedia = true,
  ) => request(GraphNode, '/nodes', json('POST', { term, x, y, articleTitle, domainId, autoResolveWikipedia })),
  createDomain: (centerId: string) => request(Domain, '/domains', json('POST', { centerId })),
  deleteDomain: (id: string) => send(`/domains/${id}`, { method: 'DELETE' }),
  addDomainMember: (id: string, nodeId: string) =>
    request(z.array(Domain), `/domains/${id}/members/${nodeId}`, { method: 'PUT' }),
  removeDomainMember: (id: string, nodeId: string) =>
    request(z.array(Domain), `/domains/${id}/members/${nodeId}`, { method: 'DELETE' }),
  updateNode: (id: string, patch: Partial<Pick<GraphNode, 'term' | 'articleTitle' | 'x' | 'y'>>) =>
    request(GraphNode, `/nodes/${id}`, json('PATCH', patch)),
  deleteNode: (id: string) => send(`/nodes/${id}`, { method: 'DELETE' }),
  createEdge: (sourceId: string, targetId: string) =>
    request(GraphEdge, '/edges', json('POST', { sourceId, targetId })),
  markUnderstood: (id: string) => request(GraphNode, `/nodes/${id}/understood`, { method: 'PUT' }),
  withdrawUnderstood: (id: string) => request(GraphNode, `/nodes/${id}/understood`, { method: 'DELETE' }),
  checkUnderstanding: (id: string, domainId: string | null, signal?: AbortSignal) =>
    request(UnderstandingCheck, `/nodes/${id}/check-understanding`, { ...json('POST', { domainId }), signal }),
  updateEdge: (id: string, patch: { description?: string | null; reverse?: boolean }) =>
    request(GraphEdge, `/edges/${id}`, json('PATCH', patch)),
  suggestEdges: () =>
    request(z.object({ edges: z.array(GraphEdge), nodes: z.array(GraphNode) }), '/edges/suggest', { method: 'POST' }),
  deleteEdge: (id: string) => send(`/edges/${id}`, { method: 'DELETE' }),
  listEntries: (kind: EntryKind, nodeId: string, domainId?: string | null) =>
    request(
      z.array(NodeEntry),
      `/nodes/${nodeId}/${kind}${kind === 'notes' && domainId ? `?domainId=${encodeURIComponent(domainId)}` : ''}`,
    ),
  createEntry: (
    kind: EntryKind,
    nodeId: string,
    text: string,
    extra: { domainId?: string | null; webSourceId?: string | null; readingBlockId?: string | null } = {},
  ) => request(NodeEntry, `/nodes/${nodeId}/${kind}`, json('POST', { text, ...extra })),
  deleteEntry: (kind: EntryKind, id: string) => send(`/${kind}/${id}`, { method: 'DELETE' }),
  listPrerequisites: () => request(z.array(Prerequisite), '/prerequisites'),
  suggestPrerequisites: () =>
    request(z.object({ rows: z.array(Prerequisite) }), '/prerequisites/suggest', { method: 'POST' }),
  answerQuestion: (id: string) => request(QuestionAnswer, `/questions/${id}/answer`, { method: 'POST' }),
  judgeNote: (id: string) => request(Judgment, `/notes/${id}/judge`, { method: 'POST' }),
  judgeEdge: (id: string) => request(Judgment, `/edges/${id}/judge`, { method: 'POST' }),
  searchTitles: (q: string, signal?: AbortSignal) =>
    request(z.array(TitleSuggestion), `/search?q=${encodeURIComponent(q)}`, { signal }),
  getPractice: () => request(Practice, '/practice'),
  startChallenge: (targetKind: PracticeTargetKind, targetId: string, signal?: AbortSignal) =>
    request(Challenge, '/challenges', { ...json('POST', { targetKind, targetId }), signal }),
  answerChallenge: (id: string, answer: string) =>
    request(Challenge, `/challenges/${id}/answer`, json('POST', { answer })),
  getArticle: (title: string, refresh = false) =>
    request(Article, `/articles/${encodeURIComponent(title)}${refresh ? '?refresh=1' : ''}`),
  listSources: (nodeId?: string) => request(z.array(Source), nodeId ? `/nodes/${nodeId}/sources` : '/sources'),
  saveSource: (wikipediaTitle: string) => request(Source, '/sources', json('POST', { wikipediaTitle })),
  bindSource: (nodeId: string, sourceId: string) => request(GraphNode, `/nodes/${nodeId}/sources/${sourceId}`, { method: 'PUT' }),
  unbindSource: (nodeId: string, sourceId: string) =>
    request(GraphNode, `/nodes/${nodeId}/sources/${sourceId}`, { method: 'DELETE' }),
  createConceptFromSource: (sourceId: string, domainId: string | null) =>
    request(GraphNode, `/sources/${sourceId}/concept`, json('POST', { domainId })),
  lookupWebSource: (url: string) =>
    request(z.object({ source: z.nullable(WebSourceSummary) }), '/web-sources/lookup', json('POST', { url })),
  previewWebSource: (url: string, signal?: AbortSignal) =>
    request(WebSourcePreview, '/web-sources/preview', { ...json('POST', { url }), signal }),
  previewBrowserPage: (page: { url: string; title: string; html: string }) =>
    request(WebSourcePreview, '/web-sources/preview', json('POST', page)),
  captureWebSource: (capture: { url: string; previewId?: string; title?: string; html?: string; coursePlace?: CoursePlace }) =>
    request(WebSourceCapture, '/web-sources', json('POST', capture)),
  uploadPdfSource: (file: File, options: { title?: string; startPage?: number; endPage?: number; parser?: PdfParserChoice } = {}) => {
    const form = new FormData()
    form.append('file', file)
    for (const [key, value] of Object.entries(options)) {
      if (value !== undefined) { form.append(key, String(value)) }
    }
    return request(WebSourceCapture, '/web-sources/pdf', { method: 'POST', body: form })
  },
  listWebSources: (q?: string) =>
    request(z.array(WebSourceSummary), `/web-sources${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  getWebSource: (id: string) => request(Article, `/web-sources/${id}`),
  setCoursePlace: (id: string, coursePlace: CoursePlace) =>
    request(WebSourceSummary, `/web-sources/${id}/course-place`, json('PUT', { coursePlace })),
  deleteWebSource: (id: string, withNotes = false) =>
    send(`/web-sources/${id}${withNotes ? '?withNotes=1' : ''}`, { method: 'DELETE' }),
  listWebSourceNotes: (id: string) => request(z.array(NodeEntry), `/web-sources/${id}/notes`),
  createNote: (input: {
    text: string
    webSourceId: string
    readingBlockId: string | null
    nodeIds: Array<string>
    domainId: string | null
  }) => request(NodeEntry, '/notes', json('POST', input)),
  captureNote: (input: {
    url: string
    previewId?: string
    coursePlace?: CoursePlace
    text: string
    nodeIds: Array<string>
    domainId?: string | null
  }) =>
    request(z.object({ source: WebSourceSummary, note: NodeEntry }), '/web-sources/capture-note', json('POST', input)),
  setNoteNodes: (noteId: string, nodeIds: Array<string>) =>
    request(NodeEntry, `/notes/${noteId}`, json('PATCH', { nodeIds })),
  getMatchingArticles: (nodeId: string) => request(z.array(MatchingArticle), `/nodes/${nodeId}/articles`),
  getVerifiedPassages: (scope: VerifiedPassageScope) => {
    const query = new URLSearchParams()
    if (scope.article) { query.set('article', scope.article) }
    if (scope.webSourceId) { query.set('webSource', scope.webSourceId) }
    if (scope.nodeId) { query.set('nodeId', scope.nodeId) }
    return request(z.array(VerifiedPassage), `/verified-passages?${query}`)
  },
}
