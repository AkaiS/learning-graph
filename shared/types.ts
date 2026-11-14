// Types shared by the server (server/) and the client (src/).

export interface GraphNode {
  id: string
  term: string
  articleTitle: string | null
  x: number
  y: number
  createdAt: string
}

export interface GraphEdge {
  id: string
  sourceId: string
  targetId: string
  description: string | null
  origin: 'user' | 'wikipedia'
  evidenceArticle: string | null
  evidenceQuote: string | null
  judgment: Judgment | null
  createdAt: string
}

// A passage the user highlighted in the reader and attached to an explanation.
export interface SourceAnchor {
  articleTitle: string
  sectionTitle: string
  quote: string
}

// Something the user wrote on a node: an explanation or a question.
export type EntryKind = 'explanations' | 'questions'

export interface NodeEntry {
  id: string
  nodeId: string
  text: string
  anchor: SourceAnchor | null
  // Latest judge verdict. Only explanations are judged.
  judgment: Judgment | null
  createdAt: string
}

export type Explanation = NodeEntry
export type Question = NodeEntry

export interface Article {
  title: string
  html: string
  canonicalUrl: string
  // When this copy was fetched from Wikipedia, and its revision id.
  fetchedAt: string
  revision: number | null
}

// The judge's verdict on an explanation or a defined edge, backed by passages
// quoted exactly from the cached articles. It gives no reasons.
export type Verdict = 'correct' | 'partially_correct' | 'incorrect' | 'not_addressed'

export interface JudgedPassage {
  articleTitle: string
  sectionTitle: string
  // Parsoid id of the paragraph the quote comes from, so the reader can scroll to it.
  paragraphId: string
  quote: string
}

export interface Judgment {
  id: string
  verdict: Verdict
  passages: JudgedPassage[]
  // The text that was judged. When it differs from the current text, the judgment is out of date.
  claim: string
  createdAt: string
}
