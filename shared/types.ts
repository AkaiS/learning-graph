// Types shared by the server (server/) and the client (src/).

export interface GraphNode {
  id: string
  term: string
  x: number
  y: number
  createdAt: string
}

export interface GraphEdge {
  id: string
  sourceId: string
  targetId: string
  createdAt: string
}

// A passage the user highlighted in the reader and attached to an explanation.
export interface SourceAnchor {
  articleTitle: string
  sectionTitle: string
  quote: string
}

export interface Explanation {
  id: string
  nodeId: string
  text: string
  anchor: SourceAnchor | null
  createdAt: string
}

export interface Article {
  title: string
  html: string
  canonicalUrl: string
  fetchedAt: string
}
