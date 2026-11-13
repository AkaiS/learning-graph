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
