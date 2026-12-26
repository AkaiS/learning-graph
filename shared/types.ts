import { z } from 'zod/mini'

export const SourcePassage = z.object({
  articleTitle: z.string(),
  sectionTitle: z.string(),
  paragraphId: z.string(),
  quote: z.string(),
  webSourceId: z.optional(z.string()),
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
  /** Titles of Sources that belonged to the check and could not be read. Left out when every Source was read. */
  uncheckedSources: z.optional(z.array(z.string())),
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
  autoResolveWikipedia: z.boolean(),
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

export const WebCaptureMethod = z.enum(['browser_dom', 'server_fetch', 'pdf_upload'])
export type WebCaptureMethod = z.infer<typeof WebCaptureMethod>

/**
 * How an uploaded PDF became a Web Source. `pageRange` is the part of the PDF that was parsed.
 * The structured parse sets the last four fields; legacy rows have none of them.
 */
export const PdfSourceMeta = z.object({
  totalPages: z.number(),
  pageRange: z.object({ start: z.number(), end: z.number() }),
  parser: z.enum(['pdfjs', 'http_sidecar']),
  filename: z.nullable(z.string()),
  warnings: z.array(z.string()),
  parserVersion: z.optional(z.string()),
  /** `canonicalParseHash` of the structured parse; source_docs.content_version is `<pdf_hash>:<parseHash>`. */
  parseHash: z.optional(z.string()),
  engines: z.optional(z.array(z.object({ name: z.string(), version: z.string() }))),
  outlineSource: z.optional(z.enum(['pdf_outline', 'detected_headings', 'none'])),
})
export type PdfSourceMeta = z.infer<typeof PdfSourceMeta>

/** Which parser reads an uploaded PDF. `auto` reads the text layer, or sends the pages to the OCR sidecar when the text layer looks wrong. */
export const PdfParserChoice = z.enum(['auto', 'pdfjs', 'http_sidecar'])
export type PdfParserChoice = z.infer<typeof PdfParserChoice>

export const WebSourceRef = z.object({ id: z.string(), title: z.string(), siteName: z.nullable(z.string()) })
export type WebSourceRef = z.infer<typeof WebSourceRef>

// A Question has exactly one nodeId. A Note lists every linked Concept Node in nodeIds;
// nodeId is the first of them, or null for an Unlinked Note.
export const NodeEntry = z.object({
  id: z.string(),
  nodeId: z.nullable(z.string()),
  nodeIds: z.array(z.string()),
  webSource: z.nullable(WebSourceRef),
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
  webSourceId: z.optional(z.string()),
  siteName: z.optional(z.nullable(z.string())),
  pdfMeta: z.optional(z.nullable(PdfSourceMeta)),
})
export type Article = z.infer<typeof Article>

const CourseUnit = z.object({ number: z.nullable(z.int().check(z.nonnegative())), title: z.string() })
/** Where a course page sits in its course. A part the page does not show is null or empty. */
export const CoursePlace = z.object({
  course: z.string(),
  chapter: z.nullable(CourseUnit),
  lesson: z.nullable(CourseUnit),
  page: z.nullable(z.int().check(z.nonnegative())),
  pageTitle: z.string(),
})
export type CoursePlace = z.infer<typeof CoursePlace>

export const WebSourceSummary = z.object({
  id: z.string(),
  url: z.string(),
  title: z.string(),
  siteName: z.nullable(z.string()),
  byline: z.nullable(z.string()),
  captureMethod: WebCaptureMethod,
  capturedAt: z.string(),
  noteCount: z.number(),
  unlinkedNoteCount: z.number(),
  linkedNodeIds: z.array(z.string()),
  pdfMeta: z.optional(z.nullable(PdfSourceMeta)),
  coursePlace: z.nullable(CoursePlace),
})
export type WebSourceSummary = z.infer<typeof WebSourceSummary>

const sourceFields = {
  id: z.string(),
  title: z.string(),
  addedAt: z.string(),
  /** The Concept Nodes it is bound to, in the order they were bound. */
  nodeIds: z.array(z.string()),
}
export const Source = z.discriminatedUnion('kind', [
  z.object({ ...sourceFields, kind: z.literal('wikipedia'), wikipediaTitle: z.string() }),
  z.object({ ...sourceFields, kind: z.enum(['web', 'pdf']), webSourceId: z.string() }),
])
export type Source = z.infer<typeof Source>

export const WebSourcePreview = z.object({
  previewId: z.string(),
  url: z.string(),
  title: z.string(),
  siteName: z.nullable(z.string()),
  byline: z.nullable(z.string()),
  html: z.string(),
  fetchedAt: z.string(),
  coursePlace: z.nullable(CoursePlace),
})
export type WebSourcePreview = z.infer<typeof WebSourcePreview>

export const WebSourceCapture = z.object({
  source: WebSourceSummary,
  created: z.boolean(),
  pageChanged: z.boolean(),
})
export type WebSourceCapture = z.infer<typeof WebSourceCapture>

export const MatchingArticle = z.object({
  kind: z.enum(['wikipedia', 'web']),
  title: z.string(),
  webSourceId: z.nullable(z.string()),
  siteName: z.nullable(z.string()),
  noteCount: z.number(),
  verifiedNoteCount: z.number(),
  firstVerifiedPassage: z.nullable(SourcePassage),
})
export type MatchingArticle = z.infer<typeof MatchingArticle>

export const VerifiedPassage = z.object({
  noteId: z.string(),
  nodeIds: z.array(z.string()),
  sourcePassage: SourcePassage,
})
export type VerifiedPassage = z.infer<typeof VerifiedPassage>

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
