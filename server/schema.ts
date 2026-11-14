import { integer, real, sqliteTable, text } from 'drizzle-orm/sqlite-core'

export const nodes = sqliteTable('nodes', {
  id: text('id').primaryKey(),
  term: text('term').notNull(),
  // The Wikipedia article this node opens by default. Null until linked or looked up.
  articleTitle: text('article_title'),
  x: real('x').notNull(),
  y: real('y').notNull(),
  createdAt: text('created_at').notNull(),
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

export const explanations = sqliteTable('explanations', {
  id: text('id').primaryKey(),
  nodeId: text('node_id')
    .notNull()
    .references(() => nodes.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  anchorArticleTitle: text('anchor_article_title'),
  anchorSectionTitle: text('anchor_section_title'),
  anchorQuote: text('anchor_quote'),
  createdAt: text('created_at').notNull(),
})

// Same shape as explanations. Kept as its own table because questions will
// gain their own fields (e.g. whether and how they were resolved).
export const questions = sqliteTable('questions', {
  id: text('id').primaryKey(),
  nodeId: text('node_id')
    .notNull()
    .references(() => nodes.id, { onDelete: 'cascade' }),
  text: text('text').notNull(),
  anchorArticleTitle: text('anchor_article_title'),
  anchorSectionTitle: text('anchor_section_title'),
  anchorQuote: text('anchor_quote'),
  createdAt: text('created_at').notNull(),
})

// Cached Wikipedia HTML. A later grounded judge will check quotes against this text.
export const articles = sqliteTable('articles', {
  title: text('title').primaryKey(),
  html: text('html').notNull(),
  canonicalUrl: text('canonical_url').notNull(),
  fetchedAt: text('fetched_at').notNull(),
  revision: integer('revision'),
})

// Judge verdicts. target_id is an explanation id or an edge id, depending on target_kind.
export const judgments = sqliteTable('judgments', {
  id: text('id').primaryKey(),
  targetKind: text('target_kind').notNull(), // 'explanation' | 'edge'
  targetId: text('target_id').notNull(),
  claim: text('claim').notNull(),
  verdict: text('verdict').notNull(),
  passages: text('passages', { mode: 'json' }).notNull(), // JudgedPassage[]
  sources: text('sources', { mode: 'json' }).notNull(), // [{ title, revision }]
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
