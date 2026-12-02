import type {
  Article,
  FeedbackContext,
  FeedbackIssue,
  Challenge,
  ChallengeMode,
  Domain,
  EntryKind,
  GraphEdge,
  GraphNode,
  Judgment,
  Mastery,
  MasteryStage,
  NodeEntry,
  Note,
  Practice,
  NodeStatus,
  PracticeItem,
  PracticeKind,
  PracticeTargetKind,
  Prerequisite,
  QuestionAnswer,
  SourceAnchor,
  SourcePassage,
  UnderstandingCheck,
  UnderstandingCheckGap,
  Verdict,
} from '../shared/types'

export type {
  Article,
  FeedbackContext,
  FeedbackIssue,
  Challenge,
  ChallengeMode,
  Domain,
  EntryKind,
  GraphEdge,
  GraphNode,
  Judgment,
  Mastery,
  MasteryStage,
  NodeEntry,
  Note,
  Practice,
  NodeStatus,
  PracticeItem,
  PracticeKind,
  PracticeTargetKind,
  Prerequisite,
  QuestionAnswer,
  SourceAnchor,
  SourcePassage,
  UnderstandingCheck,
  UnderstandingCheckGap,
  Verdict,
}

export interface TitleSuggestion {
  title: string
  description: string | null
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`/api${path}`, {
    ...init,
    headers: init?.body ? { 'Content-Type': 'application/json' } : undefined,
  })
  if (!res.ok) {
    const body: unknown = await res.json().catch(() => null)
    throw new Error(hasErrorField(body) ? body.error : `Request failed: ${res.status}`)
  }
  // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- typed client boundary: our own server's routes return T
  return (res.status === 204 ? undefined : await res.json()) as T
}

function hasErrorField(body: unknown): body is { error: string } {
  return typeof body === 'object' && body !== null && 'error' in body && typeof body.error === 'string'
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) })

export const api = {
  getGraph: () => request<{ nodes: Array<GraphNode>; edges: Array<GraphEdge>; domains: Array<Domain> }>('/graph'),
  createNode: (term: string, x: number, y: number, articleTitle: string | null, domainId: string | null) =>
    request<GraphNode>('/nodes', json('POST', { term, x, y, articleTitle, domainId })),
  createDomain: (centerId: string) => request<Domain>('/domains', json('POST', { centerId })),
  deleteDomain: (id: string) => request<void>(`/domains/${id}`, { method: 'DELETE' }),
  addDomainMember: (id: string, nodeId: string) =>
    request<Array<Domain>>(`/domains/${id}/members/${nodeId}`, { method: 'PUT' }),
  removeDomainMember: (id: string, nodeId: string) =>
    request<Array<Domain>>(`/domains/${id}/members/${nodeId}`, { method: 'DELETE' }),
  updateNode: (id: string, patch: Partial<Pick<GraphNode, 'term' | 'articleTitle' | 'x' | 'y'>>) =>
    request<GraphNode>(`/nodes/${id}`, json('PATCH', patch)),
  deleteNode: (id: string) => request<void>(`/nodes/${id}`, { method: 'DELETE' }),
  createEdge: (sourceId: string, targetId: string) =>
    request<GraphEdge>('/edges', json('POST', { sourceId, targetId })),
  markUnderstood: (id: string) => request<GraphNode>(`/nodes/${id}/understood`, { method: 'PUT' }),
  withdrawUnderstood: (id: string) => request<GraphNode>(`/nodes/${id}/understood`, { method: 'DELETE' }),
  checkUnderstanding: (id: string, domainId: string | null, signal?: AbortSignal) =>
    request<UnderstandingCheck>(`/nodes/${id}/check-understanding`, { ...json('POST', { domainId }), signal }),
  updateEdge: (id: string, patch: { description?: string | null; reverse?: boolean }) =>
    request<GraphEdge>(`/edges/${id}`, json('PATCH', patch)),
  suggestEdges: () => request<{ edges: Array<GraphEdge>; nodes: Array<GraphNode> }>('/edges/suggest', { method: 'POST' }),
  deleteEdge: (id: string) => request<void>(`/edges/${id}`, { method: 'DELETE' }),
  listEntries: (kind: EntryKind, nodeId: string, domainId?: string | null) =>
    request<Array<NodeEntry>>(
      `/nodes/${nodeId}/${kind}${kind === 'notes' && domainId ? `?domainId=${encodeURIComponent(domainId)}` : ''}`,
    ),
  createEntry: (
    kind: EntryKind,
    nodeId: string,
    text: string,
    anchor: SourceAnchor | null,
    domainId?: string | null,
  ) => request<NodeEntry>(`/nodes/${nodeId}/${kind}`, json('POST', { text, anchor, domainId })),
  deleteEntry: (kind: EntryKind, id: string) => request<void>(`/${kind}/${id}`, { method: 'DELETE' }),
  listPrerequisites: () => request<Array<Prerequisite>>('/prerequisites'),
  suggestPrerequisites: () =>
    request<{ rows: Array<Prerequisite> }>('/prerequisites/suggest', { method: 'POST' }),
  labelPrerequisite: (id: string, action: 'dismiss' | 'flip') =>
    request<Array<Prerequisite>>(`/prerequisites/${id}`, json('PATCH', { action })),
  answerQuestion: (id: string) => request<QuestionAnswer>(`/questions/${id}/answer`, { method: 'POST' }),
  judgeNote: (id: string) => request<Judgment>(`/notes/${id}/judge`, { method: 'POST' }),
  judgeEdge: (id: string) => request<Judgment>(`/edges/${id}/judge`, { method: 'POST' }),
  searchTitles: (q: string, signal?: AbortSignal) =>
    request<Array<TitleSuggestion>>(`/search?q=${encodeURIComponent(q)}`, { signal }),
  getPractice: () => request<Practice>('/practice'),
  startChallenge: (targetKind: PracticeTargetKind, targetId: string, signal?: AbortSignal) =>
    request<Challenge>('/challenges', { ...json('POST', { targetKind, targetId }), signal }),
  answerChallenge: (id: string, answer: string) =>
    request<Challenge>(`/challenges/${id}/answer`, json('POST', { answer })),
  getArticle: (title: string, refresh = false) =>
    request<Article>(`/articles/${encodeURIComponent(title)}${refresh ? '?refresh=1' : ''}`),
  listFeedback: () => request<Array<FeedbackIssue>>('/feedback'),
  saveFeedback: (text: string, context: FeedbackContext) =>
    request<FeedbackIssue>('/feedback', json('POST', { text, context })),
}
