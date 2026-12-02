import { integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type {
  ChallengeMode,
  MasteryStage,
  PracticeTargetKind,
  Prerequisite,
  PrerequisiteStatus,
  PrerequisiteVerdict,
  SourcePassage,
  UnderstandingCheck,
  Verdict,
} from '../shared/types.ts'
import type { DefaultSchedulerCard } from 'ts-fsrs'

// The cached articles a judgment was made from.
type JudgedSources = Array<{ title: string; revision: number | null }>

export const nodes = sqliteTable('nodes', {
  id: text('id').primaryKey(),
  term: text('term').notNull(),
  // The Wikipedia article this node opens by default. Null until linked or looked up.
  articleTitle: text('article_title'),
  x: real('x').notNull(),
  y: real('y').notNull(),
  createdAt: text('created_at').notNull(),
  // When the user marked this node understood. Practice offers the first challenge
  // only after this. Cleared when a challenge on the node fails.
  understoodAt: text('understood_at'),
  // Result of the last explicit Understanding Check when gaps were found. Cleared on 0-gap pass or mark understood.
  lastUnderstandingCheck: text('last_understanding_check', { mode: 'json' }).$type<UnderstandingCheck>(),
})

export const edges = sqliteTable('edges', {
  id: text('id').primaryKey(),
  sourceId: text('source_id')
    .notNull()
    .references(() => nodes.id, { onDelete: 'cascade' }),
  targetId: text('target_id')
    .notNull()
    .references(() => nodes.id, { onDelete: 'cascade' }),
  // The user's own statement of how source relates to target. Null = not defined yet.
  description: text('description'),
  // 'user' (drawn by hand) or 'wikipedia' (the source node's article links to the target's).
  origin: text('origin').notNull().default('user'),
  // For 'wikipedia' edges: the article and the sentence containing the link.
  evidenceArticle: text('evidence_article'),
  evidenceQuote: text('evidence_quote'),
  // Dismissed suggestions stay in the table so they are not suggested again.
  dismissed: integer('dismissed', { mode: 'boolean' }).notNull().default(false),
  createdAt: text('created_at').notNull(),
})

export const notes = sqliteTable('notes', {
  id: text('id').primaryKey(),
  nodeId: text('node_id')
    .notNull()
    .references(() => nodes.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  createdAt: text('created_at').notNull(),
})

// Same shape as notes. Kept as its own table because questions will
// gain their own fields (e.g. whether and how they were resolved).
export const questions = sqliteTable('questions', {
  id: text('id').primaryKey(),
  nodeId: text('node_id')
    .notNull()
    .references(() => nodes.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  createdAt: text('created_at').notNull(),
  // Short answer from the node's article. answer is null with answered_at set
  // when the article does not answer the question.
  answer: text('answer'),
  answerSourcePassages: text('answer_source_passages', { mode: 'json' }).$type<Array<SourcePassage>>(),
  answeredAt: text('answered_at'),
})

// Cached Wikipedia HTML. A later grounded judge will check quotes against this text.
export const articles = sqliteTable('articles', {
  title: text('title').primaryKey(),
  html: text('html').notNull(),
  canonicalUrl: text('canonical_url').notNull(),
  fetchedAt: text('fetched_at').notNull(),
  revision: integer('revision'),
})

// Note and edge judgments. target_id is a note id or an edge id, depending on target_kind.
export const judgments = sqliteTable('judgments', {
  id: text('id').primaryKey(),
  targetKind: text('target_kind').notNull(), // 'note' | 'edge'
  targetId: text('target_id').notNull(),
  claim: text('claim').notNull(),
  verdict: text('verdict').notNull().$type<Verdict>(),
  sourcePassages: text('source_passages', { mode: 'json' }).notNull().$type<Array<SourcePassage>>(),
  sources: text('sources', { mode: 'json' }).notNull().$type<JudgedSources>(),
  model: text('model').notNull(),
  createdAt: text('created_at').notNull(),
})

// Where Wikipedia redirect titles lead, so edge suggestion can match a link to
// "Displacement (vector)" with the node for "Displacement (geometry)". Titles use
// spaces, as Wikipedia displays them. A title that is not a redirect maps to itself.
export const redirects = sqliteTable('redirects', {
  fromTitle: text('from_title').primaryKey(),
  toTitle: text('to_title').notNull(),
  resolvedAt: text('resolved_at').notNull(),
})

// Articles the user opened in the reader, by title with spaces. Practice uses it
// to tell which nodes the user has read about.
export const articleOpens = sqliteTable('article_opens', {
  title: text('title').primaryKey(),
  firstOpenedAt: text('first_opened_at').notNull(),
  lastOpenedAt: text('last_opened_at').notNull(),
})

// MasteryStage of a node or a defined edge (PRD 3.2). It rises only when a
// challenge passes. No row means untested.
export const mastery = sqliteTable(
  'mastery',
  {
    targetKind: text('target_kind').notNull().$type<PracticeTargetKind>(),
    targetId: text('target_id').notNull(),
    stage: text('stage').notNull().$type<MasteryStage>(),
    // Passes of the current stage on different days. 2 or more means the stage is held.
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

// One challenge put to the user, and how they did.
export const challenges = sqliteTable('challenges', {
  id: text('id').primaryKey(),
  targetKind: text('target_kind').notNull().$type<PracticeTargetKind>(),
  targetId: text('target_id').notNull(),
  mode: text('mode').notNull().$type<ChallengeMode>(),
  prompt: text('prompt').notNull(),
  bannedWords: text('banned_words', { mode: 'json' }).notNull().$type<Array<string>>(),
  // For 'apply': the article Source Passage the scenario was written from. Shown after answering.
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

// Directed "A is a prerequisite of B" relationships the server proposes from the
// cached articles (docs/plans/prerequisite-edges.md). Separate from edges, which
// hold relationships the user describes in their own words.
export const prerequisites = sqliteTable(
  'prerequisites',
  {
    id: text('id').primaryKey(),
    // The two node ids sorted and joined with ':'. One row per unordered pair.
    pairKey: text('pair_key').notNull(),
    // A
    prerequisiteId: text('prerequisite_id')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    // B
    dependentId: text('dependent_id')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    // References to A in B's article body, and to B in A's (links or multi-word mentions).
    refsBToA: integer('refs_b_to_a').notNull(),
    refsAToB: integer('refs_a_to_b').notNull(),
    // The lead sentence of B's article that mentions A. Null when there is none.
    definitionQuote: text('definition_quote'),
    // Which Step 5 rule made the pair a candidate: 'definition', 'asymmetry', or 'both'.
    // Kept through flips, so the precision report can split by signal.
    signal: text('signal').notNull().default('asymmetry'),
    // 'prerequisite', 'reversed', 'independent', or 'mutual'. Null until judged.
    verdict: text('verdict').$type<PrerequisiteVerdict>(),
    sourcePassages: text('source_passages', { mode: 'json' }).$type<Array<SourcePassage>>(),
    // [{ title, revision }] of the two articles judged.
    sources: text('sources', { mode: 'json' }).$type<JudgedSources>(),
    model: text('model'),
    // 'candidate', 'confirmed', 'implied', 'rejected', or 'dismissed'.
    status: text('status').notNull().$type<PrerequisiteStatus>(),
    // 'dismissed' or 'flipped' when the user disagreed. Never re-judged after that.
    userLabel: text('user_label').$type<NonNullable<Prerequisite['userLabel']>>(),
    createdAt: text('created_at').notNull(),
    judgedAt: text('judged_at'),
  },
  (t) => [uniqueIndex('prerequisites_pair_key').on(t.pairKey)],
)

// A domain: a center node and the nodes that belong to it. The graph, To do and
// Practice can be narrowed to one domain. A node can belong to several domains.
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

// An issue the user wrote down from the Feedback button, with what the app showed
// at the time. No foreign keys: the issue keeps its context after a node is deleted.
export const feedback = sqliteTable('feedback', {
  id: text('id').primaryKey(),
  text: text('text').notNull(),
  // The selected node or edge. An edge is labeled "source term → target term".
  nodeId: text('node_id'),
  nodeTerm: text('node_term'),
  edgeId: text('edge_id'),
  edgeLabel: text('edge_label'),
  // The article open in the reader.
  readerTitle: text('reader_title'),
  // The Domain shown; null when the graph shows All nodes.
  domainId: text('domain_id'),
  domainName: text('domain_name'),
  // GraphPane's view ('edges' or 'prerequisites') and the bottom panel's tab.
  graphView: text('graph_view'),
  bottomTab: text('bottom_tab'),
  createdAt: text('created_at').notNull(),
})

// Passage-grounded Source Claims extracted from a node's Wikipedia article
// (docs/plans/concept-components.md). Cached per (node, domain, article revision).
export const sourceClaims = sqliteTable('source_claims', {
  id: text('id').primaryKey(),
  nodeId: text('node_id')
    .notNull()
    .references(() => nodes.id, { onDelete: 'cascade' }),
  // Null when extracted without an active domain.
  domainId: text('domain_id').references(() => domains.id, { onDelete: 'set null' }),
  articleTitle: text('article_title').notNull(),
  articleRevision: integer('article_revision'),
  rank: integer('rank').notNull(),
  tier: text('tier').notNull(), // 'core' | 'extended'
  kind: text('kind').notNull(), // 'identity' | 'rule' | 'boundary' | 'relation'
  label: text('label').notNull(),
  statement: text('statement').notNull(),
  atomicKnowledge: text('atomic_knowledge', { mode: 'json' }).$type<Array<string> | null>(),
  why: text('why').notNull(),
  sourcePassage: text('source_passage', { mode: 'json' }).notNull().$type<SourcePassage>(),
  model: text('model').notNull(),
  createdAt: text('created_at').notNull(),
})
