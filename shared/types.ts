// Types shared by the server (server/) and the client (src/).

export interface GraphNode {
  id: string
  term: string
  articleTitle: string | null
  x: number
  y: number
  createdAt: string
  // Marked Understood: when the learner marked this node understood. Null = not marked.
  understoodAt: string | null
  // Latest incomplete Understanding Check (gaps.length > 0). Null when none or cleared.
  lastUnderstandingCheck: UnderstandingCheck | null
}

// A center node and its member nodes. name is the center's article title.
// boundary: members whose articles are part of other series and not the center's,
// mapped to those series (e.g. Work (physics) -> ["Classical mechanics"]).
export interface Domain {
  id: string
  centerId: string
  name: string
  memberIds: Array<string>
  boundary: Record<string, Array<string>>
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

// At most two sentences from the node's article. text is null when the article
// does not answer the question.
export interface QuestionAnswer {
  text: string | null
  sourcePassages: Array<SourcePassage>
  answeredAt: string
}

// A passage the user highlighted in the reader and attached to a note or question.
export interface SourceAnchor {
  articleTitle: string
  sectionTitle: string
  quote: string
}

// Something the user wrote on a node: a note or a question.
export type EntryKind = 'notes' | 'questions'

export interface NodeEntry {
  id: string
  nodeId: string
  text: string
  anchor: SourceAnchor | null
  // Latest Note Judgment. Only notes are judged.
  judgment: Judgment | null
  // Only questions are answered. null until answered.
  answer: QuestionAnswer | null
  createdAt: string
}

export type Note = NodeEntry
export type Question = NodeEntry

export interface Article {
  title: string
  html: string
  canonicalUrl: string
  // When this copy was fetched from Wikipedia, and its revision id.
  fetchedAt: string
  revision: number | null
}

// The judge's verdict on a note or a defined edge, backed by Source Passages
// quoted exactly from the cached articles. It gives no reasons.
export type Verdict = 'correct' | 'partially_correct' | 'incorrect' | 'not_addressed'

export interface SourcePassage {
  articleTitle: string
  sectionTitle: string
  // Parsoid id of the paragraph the quote comes from, so the reader can scroll to it.
  paragraphId: string
  quote: string
}

export interface Judgment {
  id: string
  verdict: Verdict
  sourcePassages: Array<SourcePassage>
  // The text that was judged. When it differs from the current text, the judgment is out of date.
  claim: string
  createdAt: string
}

// Practice (PRD 3.2 and 3.7). A node with notes or a defined edge has a
// MasteryStage, which rises only when the user passes a challenge.
export type MasteryStage = 'untested' | 'recalled' | 'articulated' | 'applied'

// recall: say what you know, notes hidden. articulate: explain without the
// banned words. apply: answer a what-if scenario written from a Source Passage.
// Passing each mode reaches the stage of the same position in MasteryStage.
export type ChallengeMode = 'recall' | 'articulate' | 'apply'

export type PracticeTargetKind = 'node' | 'edge'

export interface Mastery {
  stage: MasteryStage
  // Passed on two different days. A held stage unlocks the next challenge mode.
  held: boolean
  dueAt: string | null
}

export interface Challenge {
  id: string
  targetKind: PracticeTargetKind
  targetId: string
  mode: ChallengeMode
  prompt: string
  bannedWords: Array<string>
  result: ChallengeResult | null
  createdAt: string
}

export interface ChallengeResult {
  answer: string
  verdict: Verdict
  sourcePassages: Array<SourcePassage>
  // Banned words found in the answer. Any banned word fails the challenge.
  usedBannedWords: Array<string>
  passed: boolean
  // For apply challenges: the Source Passage the scenario was written from.
  sourcePassage: SourcePassage | null
  stageBefore: MasteryStage
  stageAfter: MasteryStage
  dueAt: string | null
}

// One entry in the Practice queue, in the order the server sorts them.
//   due: a review is due. ready: a challenge is available now.
//   define_edge: a dashed edge between two nodes the user has written notes for.
//   deepen_node: a node read about but with 0–1 notes, or notes not marked Correct.
//   revise_edge: a defined edge whose definition is not marked Correct.
export type PracticeKind = 'due' | 'define_edge' | 'deepen_node' | 'revise_edge' | 'ready'

export interface PracticeItem {
  kind: PracticeKind
  targetKind: PracticeTargetKind
  targetId: string
  title: string
  detail: string
  // For due and ready: the challenge mode that starting the item will use.
  mode: ChallengeMode | null
}

// How far the user has got with a node, for coloring the graph:
// unexplained: no notes yet.
// explained: has notes, no incomplete understanding check or marked understood yet (uncolored).
// needs_work: last understanding check found gaps, and not marked understood yet (yellow).
// understood: the user marked the node understood (green).
export type NodeStatus = 'unexplained' | 'explained' | 'needs_work' | 'understood'

export interface Practice {
  items: Array<PracticeItem>
  // MasteryStage of every node and edge that has one, by node or edge id.
  mastery: Record<string, Mastery>
  nodeStatus: Record<string, NodeStatus>
}

export type PrerequisiteVerdict = 'prerequisite' | 'reversed' | 'independent' | 'mutual'
export type PrerequisiteStatus = 'candidate' | 'confirmed' | 'implied' | 'rejected' | 'dismissed'

// "prerequisiteId is a prerequisite of dependentId": the dependent cannot be
// understood without the prerequisite. Proposed from the cached articles.
export interface Prerequisite {
  id: string
  prerequisiteId: string
  dependentId: string
  prerequisiteTerm: string
  dependentTerm: string
  refsBToA: number
  refsAToB: number
  definitionQuote: string | null
  verdict: PrerequisiteVerdict | null
  sourcePassages: Array<SourcePassage>
  status: PrerequisiteStatus
  userLabel: 'dismissed' | 'flipped' | null
  judgedAt: string | null
}

// What the app showed when the user saved a feedback issue.
export interface FeedbackContext {
  nodeId: string | null
  nodeTerm: string | null
  edgeId: string | null
  // "source term → target term"
  edgeLabel: string | null
  readerTitle: string | null
  domainId: string | null
  domainName: string | null
  graphView: 'edges' | 'prerequisites'
  bottomTab: 'selection' | 'practice' | 'todo'
}

export interface FeedbackIssue extends Omit<FeedbackContext, 'graphView' | 'bottomTab'> {
  id: string
  text: string
  graphView: string | null
  bottomTab: string | null
  createdAt: string
}

// One untouched or partly covered Core Knowledge Source Claim returned by an Understanding Check.
// Omits the extracted label and statement so the learner reads the highlighted Source Passage
// in the reader instead of seeing a spoiler summary.
export interface UnderstandingCheckGap {
  sourceClaimId: string
  status: 'uncovered' | 'partial'
  sourcePassage: SourcePassage
  // Short non-spoiler question for 'partial' gaps, shown only if the learner asks for a hint.
  hint?: string
}

export interface UnderstandingCheck {
  totalCore: number
  coveredCount: number
  gaps: Array<UnderstandingCheckGap>
}
