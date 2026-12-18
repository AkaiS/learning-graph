import { index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type {
  ChallengeMode,
  MasteryStage,
  PdfSourceMeta,
  PracticeTargetKind,
  Prerequisite,
  PrerequisiteStatus,
  PrerequisiteVerdict,
  SourcePassage,
  UnderstandingCheck,
  Verdict,
  WebCaptureMethod,
} from '../shared/types.ts'
import type { SafeSourceUrl } from '../shared/webUrl.ts'
import type { DefaultSchedulerCard } from 'ts-fsrs'

export type JudgedSource = { title: string; revision: number | null; webSourceId?: string; contentHash?: string }
type JudgedSources = Array<JudgedSource>

export const nodes = sqliteTable('nodes', {
  id: text('id').primaryKey(),
  term: text('term').notNull(),
  articleTitle: text('article_title'),
  x: real('x').notNull(),
  y: real('y').notNull(),
  createdAt: text('created_at').notNull(),
  understoodAt: text('understood_at'),
  lastUnderstandingCheck: text('last_understanding_check', { mode: 'json' }).$type<UnderstandingCheck>(),
  autoResolveWikipedia: integer('auto_resolve_wikipedia', { mode: 'boolean' }).notNull().default(true),
})

export const edges = sqliteTable('edges', {
  id: text('id').primaryKey(),
  sourceId: text('source_id')
    .notNull()
    .references(() => nodes.id, { onDelete: 'cascade' }),
  targetId: text('target_id')
    .notNull()
    .references(() => nodes.id, { onDelete: 'cascade' }),
  description: text('description'),
  origin: text('origin').notNull().default('user'),
  evidenceArticle: text('evidence_article'),
  evidenceQuote: text('evidence_quote'),
  dismissed: integer('dismissed', { mode: 'boolean' }).notNull().default(false),
  createdAt: text('created_at').notNull(),
})

export const webSources = sqliteTable(
  'web_sources',
  {
    id: text('id').primaryKey(),
    urlKey: text('url_key').notNull(),
    url: text('url').$type<SafeSourceUrl>().notNull(),
    title: text('title').notNull(),
    siteName: text('site_name'),
    byline: text('byline'),
    html: text('html').notNull(),
    contentHash: text('content_hash').notNull(),
    captureMethod: text('capture_method').notNull().$type<WebCaptureMethod>(),
    capturedAt: text('captured_at').notNull(),
    /** sha256 of the uploaded PDF's bytes, the name of its file in the PDF store. Null for a web page. */
    pdfHash: text('pdf_hash'),
    pdfMeta: text('pdf_meta', { mode: 'json' }).$type<PdfSourceMeta>(),
  },
  (t) => [uniqueIndex('web_sources_url_key').on(t.urlKey), index('web_sources_pdf_hash').on(t.pdfHash)],
)

// A Note needs a Web Source or at least one note_nodes row. SQLite CHECK cannot
// query note_nodes, so the write routes in noteRoutes.ts and deleteNode() hold that rule.
export const notes = sqliteTable(
  'notes',
  {
    id: text('id').primaryKey(),
    webSourceId: text('web_source_id').references(() => webSources.id, { onDelete: 'restrict' }),
    text: text('text').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [index('notes_web_source_id').on(t.webSourceId)],
)

export const noteNodes = sqliteTable(
  'note_nodes',
  {
    noteId: text('note_id')
      .notNull()
      .references(() => notes.id, { onDelete: 'cascade' }),
    nodeId: text('node_id')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    linkedAt: text('linked_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.noteId, t.nodeId] }), index('note_nodes_node_id').on(t.nodeId)],
)

export const questions = sqliteTable('questions', {
  id: text('id').primaryKey(),
  nodeId: text('node_id')
    .notNull()
    .references(() => nodes.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  createdAt: text('created_at').notNull(),
  answer: text('answer'),
  answerSourcePassages: text('answer_source_passages', { mode: 'json' }).$type<Array<SourcePassage>>(),
  answeredAt: text('answered_at'),
})

export const articles = sqliteTable('articles', {
  title: text('title').primaryKey(),
  html: text('html').notNull(),
  canonicalUrl: text('canonical_url').notNull(),
  fetchedAt: text('fetched_at').notNull(),
  revision: integer('revision'),
})

export const judgments = sqliteTable('judgments', {
  id: text('id').primaryKey(),
  targetKind: text('target_kind').notNull(),
  targetId: text('target_id').notNull(),
  claim: text('claim').notNull(),
  verdict: text('verdict').notNull().$type<Verdict>(),
  sourcePassages: text('source_passages', { mode: 'json' }).notNull().$type<Array<SourcePassage>>(),
  sources: text('sources', { mode: 'json' }).notNull().$type<JudgedSources>(),
  model: text('model').notNull(),
  createdAt: text('created_at').notNull(),
})

export const redirects = sqliteTable('redirects', {
  fromTitle: text('from_title').primaryKey(),
  toTitle: text('to_title').notNull(),
  resolvedAt: text('resolved_at').notNull(),
})

export const articleOpens = sqliteTable('article_opens', {
  title: text('title').primaryKey(),
  firstOpenedAt: text('first_opened_at').notNull(),
  lastOpenedAt: text('last_opened_at').notNull(),
})

export const mastery = sqliteTable(
  'mastery',
  {
    targetKind: text('target_kind').notNull().$type<PracticeTargetKind>(),
    targetId: text('target_id').notNull(),
    stage: text('stage').notNull().$type<MasteryStage>(),
    streak: integer('streak').notNull(),
    lastPassedAt: text('last_passed_at'),
    dueAt: text('due_at').notNull(),
    stability: real('stability').notNull(),
    stabilityFast: real('stability_fast').notNull(),
    difficulty: real('difficulty').notNull(),
    reps: integer('reps').notNull(),
    lapses: integer('lapses').notNull(),
    state: integer('state').notNull().$type<DefaultSchedulerCard['state']>(),
    scheduleStatus: text('schedule_status').notNull().$type<DefaultSchedulerCard['scheduleStatus']>(),
    learningStep: integer('learning_step').notNull(),
    scheduledDays: real('scheduled_days').notNull(),
    lastReviewAt: text('last_review_at'),
  },
  (t) => [primaryKey({ columns: [t.targetKind, t.targetId] })],
)

export const challenges = sqliteTable('challenges', {
  id: text('id').primaryKey(),
  targetKind: text('target_kind').notNull().$type<PracticeTargetKind>(),
  targetId: text('target_id').notNull(),
  mode: text('mode').notNull().$type<ChallengeMode>(),
  prompt: text('prompt').notNull(),
  bannedWords: text('banned_words', { mode: 'json' }).notNull().$type<Array<string>>(),
  sourcePassage: text('source_passage', { mode: 'json' }).$type<SourcePassage>(),
  answer: text('answer'),
  verdict: text('verdict').$type<Verdict>(),
  sourcePassages: text('source_passages', { mode: 'json' }).$type<Array<SourcePassage>>(),
  usedBannedWords: text('used_banned_words', { mode: 'json' }).$type<Array<string>>(),
  passed: integer('passed', { mode: 'boolean' }),
  stageBefore: text('stage_before').$type<MasteryStage>(),
  stageAfter: text('stage_after').$type<MasteryStage>(),
  createdAt: text('created_at').notNull(),
  answeredAt: text('answered_at'),
})

export const prerequisites = sqliteTable(
  'prerequisites',
  {
    id: text('id').primaryKey(),
    pairKey: text('pair_key').notNull(),
    prerequisiteId: text('prerequisite_id')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    dependentId: text('dependent_id')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    refsBToA: integer('refs_b_to_a').notNull(),
    refsAToB: integer('refs_a_to_b').notNull(),
    definitionQuote: text('definition_quote'),
    signal: text('signal').notNull().default('asymmetry'),
    verdict: text('verdict').$type<PrerequisiteVerdict>(),
    sourcePassages: text('source_passages', { mode: 'json' }).$type<Array<SourcePassage>>(),
    sources: text('sources', { mode: 'json' }).$type<JudgedSources>(),
    model: text('model'),
    status: text('status').notNull().$type<PrerequisiteStatus>(),
    userLabel: text('user_label').$type<NonNullable<Prerequisite['userLabel']>>(),
    createdAt: text('created_at').notNull(),
    judgedAt: text('judged_at'),
  },
  (t) => [uniqueIndex('prerequisites_pair_key').on(t.pairKey)],
)

export const domains = sqliteTable('domains', {
  id: text('id').primaryKey(),
  centerNodeId: text('center_node_id')
    .notNull()
    .references(() => nodes.id, { onDelete: 'cascade' }),
  createdAt: text('created_at').notNull(),
})

export const domainMembers = sqliteTable(
  'domain_members',
  {
    domainId: text('domain_id')
      .notNull()
      .references(() => domains.id, { onDelete: 'cascade' }),
    nodeId: text('node_id')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
  },
  (t) => [primaryKey({ columns: [t.domainId, t.nodeId] })],
)

export const sourceClaims = sqliteTable('source_claims', {
  id: text('id').primaryKey(),
  nodeId: text('node_id')
    .notNull()
    .references(() => nodes.id, { onDelete: 'cascade' }),
  domainId: text('domain_id').references(() => domains.id, { onDelete: 'set null' }),
  articleTitle: text('article_title').notNull(),
  articleRevision: integer('article_revision'),
  rank: integer('rank').notNull(),
  tier: text('tier').notNull(),
  kind: text('kind').notNull(),
  label: text('label').notNull(),
  statement: text('statement').notNull(),
  atomicKnowledge: text('atomic_knowledge', { mode: 'json' }).$type<Array<string> | null>(),
  why: text('why').notNull(),
  sourcePassage: text('source_passage', { mode: 'json' }).notNull().$type<SourcePassage>(),
  model: text('model').notNull(),
  createdAt: text('created_at').notNull(),
})
