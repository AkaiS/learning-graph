import type { Article, Explanation, GraphEdge, GraphNode, SourceAnchor } from '../shared/types'

export type { Article, Explanation, GraphEdge, GraphNode, SourceAnchor }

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
    const body = await res.json().catch(() => null)
    throw new Error(body?.error ?? `Request failed: ${res.status}`)
  }
  return (res.status === 204 ? undefined : await res.json()) as T
}

const json = (method: string, body: unknown): RequestInit => ({ method, body: JSON.stringify(body) })

export const api = {
  getGraph: () => request<{ nodes: GraphNode[]; edges: GraphEdge[] }>('/graph'),
  createNode: (term: string, x: number, y: number) =>
    request<GraphNode>('/nodes', json('POST', { term, x, y })),
  updateNode: (id: string, patch: Partial<Pick<GraphNode, 'term' | 'x' | 'y'>>) =>
    request<GraphNode>(`/nodes/${id}`, json('PATCH', patch)),
  deleteNode: (id: string) => request<void>(`/nodes/${id}`, { method: 'DELETE' }),
  createEdge: (sourceId: string, targetId: string) =>
    request<GraphEdge>('/edges', json('POST', { sourceId, targetId })),
  deleteEdge: (id: string) => request<void>(`/edges/${id}`, { method: 'DELETE' }),
  listExplanations: (nodeId: string) => request<Explanation[]>(`/nodes/${nodeId}/explanations`),
  createExplanation: (nodeId: string, text: string, anchor: SourceAnchor | null) =>
    request<Explanation>(`/nodes/${nodeId}/explanations`, json('POST', { text, anchor })),
  deleteExplanation: (id: string) => request<void>(`/explanations/${id}`, { method: 'DELETE' }),
  searchTitles: (q: string, signal?: AbortSignal) =>
    request<TitleSuggestion[]>(`/search?q=${encodeURIComponent(q)}`, { signal }),
  getArticle: (title: string) => request<Article>(`/articles/${encodeURIComponent(title)}`),
}
