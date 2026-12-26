import { sql } from 'drizzle-orm'
import { check, index, integer, primaryKey, real, sqliteTable, text, uniqueIndex } from 'drizzle-orm/sqlite-core'
import type {
  ChallengeMode,
  CoursePlace,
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
import type { LabelledText } from './articleTable.ts'
import type { PdfInline, PdfLine, PdfRegion } from '../shared/pdfTypes.ts'
import type { SafeSourceUrl } from '../shared/webUrl.ts'
import type { DefaultSchedulerCard } from 'ts-fsrs'

export type JudgedSource = {
  title: string
  revision: number | null
  webSourceId?: string
  contentHash?: string
  parseHash?: string
  window?: 'whole' | 'section' | 'tools'
  /** Why this Source was not read. Set only on a Source that belonged to the check and could not be loaded. */
  unchecked?: string
}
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
    /** Set only on a course page. */
    coursePlace: text('course_place', { mode: 'json' }).$type<CoursePlace>(),
  },
  (t) => [uniqueIndex('web_sources_url_key').on(t.urlKey), index('web_sources_pdf_hash').on(t.pdfHash)],
)

/** Line and region geometry of a PDF block, for highlighting it on the page. Replaced whenever the PDF is parsed again. */
export const pdfBlockGeometry = sqliteTable(
  'pdf_block_geometry',
  {
    webSourceId: text('web_source_id')
      .notNull()
      .references(() => webSources.id, { onDelete: 'cascade' }),
    /** `PdfBlock.id`, a 'pb-<12 hex>' ID. */
    blockId: text('block_id').notNull(),
    linesJson: text('lines_json', { mode: 'json' }).notNull().$type<Array<PdfLine>>(),
    regionsJson: text('regions_json', { mode: 'json' }).notNull().$type<Array<PdfRegion>>(),
    inlineJson: text('inline_json', { mode: 'json' }).notNull().$type<Array<PdfInline>>(),
  },
  (t) => [primaryKey({ columns: [t.webSourceId, t.blockId] })],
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
    sourceSectionId: integer('source_section_id').references(() => sourceSections.id, { onDelete: 'restrict' }),
    readingBlockId: text('reading_block_id'),
    sourcePage: integer('source_page'),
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

/**
 * Every Source the learner saved. A Wikipedia Source is known by its title, a page or PDF by its Web Source.
 * `title` is a copy: saveWebSourceRow() keeps it equal to `web_sources.title`.
 */
export const sources = sqliteTable(
  'sources',
  {
    id: text('id').primaryKey(),
    kind: text('kind').notNull().$type<SourceDocKind>(),
    wikipediaTitle: text('wikipedia_title'),
    webSourceId: text('web_source_id').references(() => webSources.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    addedAt: text('added_at').notNull(),
  },
  (t) => [
    uniqueIndex('sources_wikipedia_title').on(t.wikipediaTitle),
    uniqueIndex('sources_web_source_id').on(t.webSourceId),
    check(
      'sources_kind_ref',
      sql`(${t.kind} = 'wikipedia' AND ${t.wikipediaTitle} IS NOT NULL AND ${t.wikipediaTitle} <> '' AND ${t.webSourceId} IS NULL) OR (${t.kind} IN ('web', 'pdf') AND ${t.wikipediaTitle} IS NULL AND ${t.webSourceId} IS NOT NULL)`,
    ),
  ],
)

/** Bound Sources. `nodes.article_title` names one of them, the primary: see conceptSources.ts. */
export const nodeSources = sqliteTable(
  'node_sources',
  {
    nodeId: text('node_id')
      .notNull()
      .references(() => nodes.id, { onDelete: 'cascade' }),
    sourceId: text('source_id')
      .notNull()
      .references(() => sources.id, { onDelete: 'cascade' }),
    boundAt: text('bound_at').notNull(),
  },
  (t) => [primaryKey({ columns: [t.nodeId, t.sourceId] }), index('node_sources_source_id').on(t.sourceId)],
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
  sourceDocId: text('source_doc_id').references(() => sourceDocs.id, { onDelete: 'set null' }),
  sourceSectionId: integer('source_section_id').references(() => sourceSections.id, { onDelete: 'set null' }),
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

export const sourceClaims = sqliteTable(
  'source_claims',
  {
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
    /** Null means the Wikipedia article in `articleTitle`. */
    sourceDocId: text('source_doc_id').references(() => sourceDocs.id, { onDelete: 'cascade' }),
    sourceVersion: text('source_version'),
    /** sha256 of the ordered block_id list passed to extraction. */
    scopeKey: text('scope_key'),
  },
  (t) => [index('source_claims_node_source_doc').on(t.nodeId, t.sourceDocId)],
)

export type SourceDocKind = 'wikipedia' | 'web' | 'pdf'
export type SourceSectionRole =
  | 'front_matter'
  | 'toc'
  | 'body'
  | 'exercises'
  | 'glossary'
  | 'references'
  | 'index'
  | 'appendix'
export type SourceBlockType = 'paragraph' | 'list_item' | 'equation' | 'caption' | 'table' | 'code' | 'footnote'

// The block index for search. source_blocks_fts (migration 0023) mirrors source_blocks through triggers.
export const sourceDocs = sqliteTable(
  'source_docs',
  {
    id: text('id').primaryKey(),
    kind: text('kind').notNull().$type<SourceDocKind>(),
    /** 'wikipedia:<articles.title>' | 'web:<web_sources.id>' | 'pdf:<web_sources.id>' */
    refKey: text('ref_key').notNull(),
    webSourceId: text('web_source_id').references(() => webSources.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    /** Wikipedia revision, or the Web Source's content_hash. */
    contentVersion: text('content_version').notNull(),
    searchVersion: integer('search_version').notNull(),
    charCount: integer('char_count').notNull(),
    blockCount: integer('block_count').notNull(),
    pageCount: integer('page_count'),
    supersedesId: text('supersedes_id'),
    indexedAt: text('indexed_at').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [uniqueIndex('source_docs_ref_key').on(t.refKey), index('source_docs_web_source_id').on(t.webSourceId)],
)

export const sourceSections = sqliteTable(
  'source_sections',
  {
    id: integer('id').primaryKey(),
    docId: text('doc_id')
      .notNull()
      .references(() => sourceDocs.id, { onDelete: 'cascade' }),
    parentId: integer('parent_id'),
    sectionKey: text('section_key').notNull(),
    ordinal: integer('ordinal').notNull(),
    depth: integer('depth').notNull(),
    title: text('title').notNull(),
    /** Ancestor titles joined by ' › ', e.g. '2 Momentum › 2.3 Conservation of Momentum'. */
    path: text('path').notNull(),
    role: text('role').notNull().$type<SourceSectionRole>().default('body'),
    /** 1-based physical page. */
    pageStart: integer('page_start'),
    pageEnd: integer('page_end'),
    /** Block ordinals of the section and its descendants. An empty section has lastBlockOrdinal = firstBlockOrdinal - 1. */
    firstBlockOrdinal: integer('first_block_ordinal').notNull(),
    lastBlockOrdinal: integer('last_block_ordinal').notNull(),
    charCount: integer('char_count').notNull(),
  },
  (t) => [uniqueIndex('source_sections_doc_ordinal').on(t.docId, t.ordinal)],
)

export const sourceBlocks = sqliteTable(
  'source_blocks',
  {
    /** The rowid, and source_blocks_fts's content_rowid. */
    id: integer('id').primaryKey(),
    docId: text('doc_id')
      .notNull()
      .references(() => sourceDocs.id, { onDelete: 'cascade' }),
    sectionId: integer('section_id')
      .notNull()
      .references(() => sourceSections.id, { onDelete: 'cascade' }),
    /** 0-based reading order. */
    ordinal: integer('ordinal').notNull(),
    /**
     * 'mwCw' | 'lgp-12' | 'pb-<12 hex>', with '@2', '@3' on later blocks that share an element's id
     * (the definitions of one list), then '~2', '~3' on the later pieces of a split block.
     */
    blockId: text('block_id').notNull(),
    type: text('type').notNull().$type<SourceBlockType>(),
    calloutKind: text('callout_kind'),
    calloutLabel: text('callout_label'),
    label: text('label').notNull().default(''),
    /** normalize()d. Quotes verify against this exact string. */
    text: text('text').notNull(),
    /** Paragraph.labelled and Paragraph.caption: what a prompt prints beside `text`. */
    labelled: text('labelled', { mode: 'json' }).$type<Array<LabelledText>>(),
    caption: text('caption'),
    searchText: text('search_text').notNull(),
    mathTerms: text('math_terms').notNull().default(''),
    /** A copy of source_sections.path. */
    heading: text('heading').notNull(),
    pageStart: integer('page_start'),
    pageEnd: integer('page_end'),
    charCount: integer('char_count').notNull(),
  },
  (t) => [
    uniqueIndex('source_blocks_doc_block').on(t.docId, t.blockId),
    uniqueIndex('source_blocks_doc_ordinal').on(t.docId, t.ordinal),
    index('source_blocks_section').on(t.sectionId, t.ordinal),
  ],
)

export const tutorSuggestions = sqliteTable(
  'tutor_suggestions',
  {
    id: text('id').primaryKey(),
    triggerKind: text('trigger_kind').notNull().$type<'judgment' | 'challenge' | 'understanding_check' | 'edge'>(),
    triggerId: text('trigger_id').notNull(),
    kind: text('kind').notNull().$type<'bridging_concept'>(),
    term: text('term').notNull(),
    termKey: text('term_key').notNull(),
    nodeId: text('node_id').references(() => nodes.id, { onDelete: 'cascade' }),
    sourcePassages: text('source_passages', { mode: 'json' }).notNull().$type<Array<SourcePassage>>(),
    status: text('status').notNull().$type<'offered' | 'accepted' | 'dismissed'>(),
    model: text('model').notNull(),
    createdAt: text('created_at').notNull(),
    resolvedAt: text('resolved_at'),
  },
  (t) => [
    uniqueIndex('tutor_suggestions_trigger_term').on(t.triggerKind, t.triggerId, t.termKey),
    index('tutor_suggestions_term_key').on(t.termKey),
  ],
)
