import { z } from 'zod/mini'

export const SourcePassage = z.object({
  articleTitle: z.string(),
  sectionTitle: z.string(),
  paragraphId: z.string(),
  quote: z.string(),
})
export type SourcePassage = z.infer<typeof SourcePassage>

export const Verdict = z.enum(['correct', 'partially_correct', 'incorrect', 'not_addressed'])
export type Verdict = z.infer<typeof Verdict>

export const Judgment = z.object({
  id: z.string(),
  verdict: Verdict,
  sourcePassages: z.array(SourcePassage),
  claim: z.string(),
  createdAt: z.string(),
})
export type Judgment = z.infer<typeof Judgment>

export const UnderstandingCheckGap = z.object({
  sourceClaimId: z.string(),
  status: z.enum(['uncovered', 'partial']),
  sourcePassage: SourcePassage,
  hint: z.optional(z.string()),
})
export type UnderstandingCheckGap = z.infer<typeof UnderstandingCheckGap>

export const UnderstandingCheck = z.object({
  totalCore: z.number(),
  coveredCount: z.number(),
  gaps: z.array(UnderstandingCheckGap),
})
export type UnderstandingCheck = z.infer<typeof UnderstandingCheck>

export const GraphNode = z.object({
  id: z.string(),
  term: z.string(),
  articleTitle: z.nullable(z.string()),
  x: z.number(),
  y: z.number(),
  createdAt: z.string(),
  understoodAt: z.nullable(z.string()),
  lastUnderstandingCheck: z.nullable(UnderstandingCheck),
})
export type GraphNode = z.infer<typeof GraphNode>

export const Domain = z.object({
  id: z.string(),
  centerId: z.string(),
  name: z.string(),
  memberIds: z.array(z.string()),
  boundary: z.record(z.string(), z.array(z.string())),
})
export type Domain = z.infer<typeof Domain>

export const GraphEdge = z.object({
  id: z.string(),
  sourceId: z.string(),
  targetId: z.string(),
  description: z.nullable(z.string()),
  origin: z.enum(['user', 'wikipedia']),
  evidenceArticle: z.nullable(z.string()),
  evidenceQuote: z.nullable(z.string()),
  judgment: z.nullable(Judgment),
  createdAt: z.string(),
})
export type GraphEdge = z.infer<typeof GraphEdge>

export const QuestionAnswer = z.object({
  text: z.nullable(z.string()),
  sourcePassages: z.array(SourcePassage),
  answeredAt: z.string(),
})
export type QuestionAnswer = z.infer<typeof QuestionAnswer>

export type EntryKind = 'notes' | 'questions'

export const NodeEntry = z.object({
  id: z.string(),
  nodeId: z.string(),
  text: z.string(),
  judgment: z.nullable(Judgment),
  answer: z.nullable(QuestionAnswer),
  createdAt: z.string(),
})
export type NodeEntry = z.infer<typeof NodeEntry>

export type Note = NodeEntry
export type Question = NodeEntry

export const Article = z.object({
  title: z.string(),
  html: z.string(),
  canonicalUrl: z.string(),
  fetchedAt: z.string(),
  revision: z.nullable(z.number()),
})
export type Article = z.infer<typeof Article>

export const MasteryStage = z.enum(['untested', 'recalled', 'articulated', 'applied'])
export type MasteryStage = z.infer<typeof MasteryStage>

export const ChallengeMode = z.enum(['recall', 'articulate', 'apply'])
export type ChallengeMode = z.infer<typeof ChallengeMode>

export const PracticeTargetKind = z.enum(['node', 'edge'])
export type PracticeTargetKind = z.infer<typeof PracticeTargetKind>

export const Mastery = z.object({
  stage: MasteryStage,
  held: z.boolean(),
  dueAt: z.nullable(z.string()),
})
export type Mastery = z.infer<typeof Mastery>

export const ChallengeResult = z.object({
  answer: z.string(),
  verdict: Verdict,
  sourcePassages: z.array(SourcePassage),
  usedBannedWords: z.array(z.string()),
  passed: z.boolean(),
  sourcePassage: z.nullable(SourcePassage),
  stageBefore: MasteryStage,
  stageAfter: MasteryStage,
  dueAt: z.nullable(z.string()),
})
export type ChallengeResult = z.infer<typeof ChallengeResult>

export const Challenge = z.object({
  id: z.string(),
  targetKind: PracticeTargetKind,
  targetId: z.string(),
  mode: ChallengeMode,
  prompt: z.string(),
  bannedWords: z.array(z.string()),
  result: z.nullable(ChallengeResult),
  createdAt: z.string(),
})
export type Challenge = z.infer<typeof Challenge>

export const PracticeKind = z.enum(['due', 'define_edge', 'deepen_node', 'revise_edge', 'ready'])
export type PracticeKind = z.infer<typeof PracticeKind>

export const PracticeItem = z.object({
  kind: PracticeKind,
  targetKind: PracticeTargetKind,
  targetId: z.string(),
  title: z.string(),
  detail: z.string(),
  mode: z.nullable(ChallengeMode),
})
export type PracticeItem = z.infer<typeof PracticeItem>

export const NodeStatus = z.enum(['unexplained', 'explained', 'needs_work', 'understood'])
export type NodeStatus = z.infer<typeof NodeStatus>

export const Practice = z.object({
  items: z.array(PracticeItem),
  mastery: z.record(z.string(), Mastery),
  nodeStatus: z.record(z.string(), NodeStatus),
})
export type Practice = z.infer<typeof Practice>

export const PrerequisiteVerdict = z.enum(['prerequisite', 'reversed', 'independent', 'mutual'])
export type PrerequisiteVerdict = z.infer<typeof PrerequisiteVerdict>

export const PrerequisiteStatus = z.enum(['candidate', 'confirmed', 'implied', 'rejected', 'dismissed'])
export type PrerequisiteStatus = z.infer<typeof PrerequisiteStatus>

export const Prerequisite = z.object({
  id: z.string(),
  prerequisiteId: z.string(),
  dependentId: z.string(),
  prerequisiteTerm: z.string(),
  dependentTerm: z.string(),
  refsBToA: z.number(),
  refsAToB: z.number(),
  definitionQuote: z.nullable(z.string()),
  verdict: z.nullable(PrerequisiteVerdict),
  sourcePassages: z.array(SourcePassage),
  status: PrerequisiteStatus,
  userLabel: z.nullable(z.enum(['dismissed', 'flipped'])),
  judgedAt: z.nullable(z.string()),
})
export type Prerequisite = z.infer<typeof Prerequisite>

export const FeedbackContext = z.object({
  nodeId: z.nullable(z.string()),
  nodeTerm: z.nullable(z.string()),
  edgeId: z.nullable(z.string()),
  edgeLabel: z.nullable(z.string()),
  readerTitle: z.nullable(z.string()),
  domainId: z.nullable(z.string()),
  domainName: z.nullable(z.string()),
  graphView: z.enum(['edges', 'prerequisites']),
  bottomTab: z.enum(['selection', 'practice', 'todo']),
})
export type FeedbackContext = z.infer<typeof FeedbackContext>

export const FeedbackIssue = z.extend(z.omit(FeedbackContext, { graphView: true, bottomTab: true }), {
  id: z.string(),
  text: z.string(),
  graphView: z.nullable(z.string()),
  bottomTab: z.nullable(z.string()),
  createdAt: z.string(),
})
export type FeedbackIssue = z.infer<typeof FeedbackIssue>
