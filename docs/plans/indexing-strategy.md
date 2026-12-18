# Indexing and retrieval strategy

Status: Synthesized from Arena 2 (`candidate-1` base + grafts from `candidate-2` and `candidate-3`), reconciled with [pdf-parser-contract.md](./pdf-parser-contract.md) and aligned with the implemented Slice 1 and Slice 2 code on `t3/research-pdf-parsing-options` (`e233933` + uncommitted Slice 2, migration `0021_shocking_supreme_intelligence.sql`).

Scope: Storage, SQLite FTS5 indexing, incremental coexistence across Wikipedia articles, Web Sources, and PDF Sources (stored in `web_sources` with `captureMethod = 'pdf_upload'`), retrieval paths and context budgets, read-only MCP tools, lazy `source_claims` integration, proactive tutor discovery, and the deferred embeddings seam.

## 0. Decisions

1. **One derived block index for all three source kinds.** Three tables (`source_docs`, `source_sections`, `source_blocks`) plus one external-content FTS5 table (`source_blocks_fts`) sit beside unchanged `articles` and `web_sources`. A `source_blocks` row generalizes `Paragraph` (`server/articleText.ts`) with ordinal, type, callout metadata, and 1-based physical page bounds.
2. **The retrieval unit is the parser's block, not a fixed-size chunk.** `docs/DECOMPOSITION_PRINCIPLES.md` rule 8 requires a `SourcePassage` from a single paragraph. Context widens at read time by `ordinal` neighbors instead of overlapping chunks. While Slice 2 emits sanitized HTML with `lgp-<n>` IDs, `source_blocks.block_id` stores those exact `lgp-<n>` IDs. Once Slice 3 upgrades PDFs to the structured IR, `source_blocks.block_id` stores the parser's content-derived `PdfBlock.id` (`pb-<12 hex>`), never a sequential ordinal.
3. **Lexical search only now; embeddings deferred.** Use SQLite FTS5 with `porter unicode61 remove_diacritics 2`, separate `search_text`, `heading`, and `math_terms` columns, and `fts5vocab` for unknown-term feedback. Local embeddings wait behind an explicit eval trigger (section 8).
4. **Small sources keep today's prompt byte for byte.** Any Wikipedia article or Web Source at or under `INLINE_BUDGET_CHARS = 60_000` (matching `MAX_ARTICLE_CHARS` in `server/judge.ts:18`) stays inlined whole. `ensureSourceClaims` (`server/sourceClaims.ts:267`) keeps today's head-truncation filter until a Golden Set eval approves changing it.
5. **Prefetch first, read-only MCP tools only on escalation.** In the `agentic-peek` rows of `evals/source-claims/EVAL.md`, Opus called its optional `peek_link` tool 0 of 18 times (`v36`) and once when pushed at `$1.05` per node (`v37`). Pass 1 therefore builds a deterministic character-budgeted window in code with no tools (2 turns). Pass 2 enables three read-only MCP tools only after `not_addressed` or for whole-book Questions.
6. **The tutor writes only to `tutor_suggestions`.** It never writes to `nodes`, `edges`, or `prerequisites`, enforced by schema separation, a read-only SQLite connection for MCP tools, and an `arch:check` import rule (`docs/BACKLOG.md` item 3). Outer Fringe reading pointers are pure SQL with zero LLM calls.
7. **Source Claims stay lazy and per Concept Node.** No whole-book extraction on import (the Champion averages ~42 s and ~$0.24 per Concept Node in `evals/source-claims/EVAL.md`). PDF extraction is gated on a new eval contract behind `LG_PDF_SOURCE_CLAIMS=1`.

## 1. Storage and schema

### 1.1 Raw file vs SQLite

- **Raw PDF bytes:** `<dir(dbPath)>/pdfs/<sourceHash>.pdf` (owned by `server/pdf/store.ts`; flat directory, atomic `.tmp` + `link` + `rm`, respects `LG_DB_PATH` in `server/db.ts`).
- **Parsed PDF archive:** `<dir(dbPath)>/parsed/pdf/<sourceHash>/<parseHash>.json.gz` (optional/disposable; kept outside `pdfs/` so `pdfs/` holds only `<64-hex>.pdf` files).
- **PDF highlight geometry:** `pdf_block_geometry` (see [pdf-parser-contract.md](./pdf-parser-contract.md)).
- **Wikipedia, Web Source, and PDF HTML:** `articles.html` and `web_sources.html`, unchanged (Slice 2 stores PDFs in `web_sources` with `pdf_hash` and `pdf_meta`).
- **Indexed text and metadata:** SQLite (`source_docs`, `source_sections`, `source_blocks`, `source_blocks_fts`). No MCP tool opens a file.

### 1.2 Drizzle tables (`server/schema.ts`, migration `0022_source_index`)

Slice 2 took `0021_shocking_supreme_intelligence.sql`, so indexing migrations start at `0022`.

```ts
export type SourceDocKind = 'wikipedia' | 'web' | 'pdf'
export type SourceSectionRole =
  | 'front_matter' | 'toc' | 'body' | 'exercises' | 'glossary' | 'references' | 'index' | 'appendix'
export type SourceBlockType =
  | 'paragraph' | 'list_item' | 'equation' | 'caption' | 'table' | 'code' | 'footnote'

export const sourceDocs = sqliteTable(
  'source_docs',
  {
    id: text('id').primaryKey(), // randomUUID()
    kind: text('kind').notNull().$type<SourceDocKind>(),
    // 'wikipedia:<articles.title>' | 'web:<web_sources.id>' | 'pdf:<web_sources.id>'
    refKey: text('ref_key').notNull(),
    // Covers both Web Sources and PDF Sources (captureMethod = 'pdf_upload'); partial-range PDFs are distinct web_sources rows.
    webSourceId: text('web_source_id').references(() => webSources.id, { onDelete: 'cascade' }),
    title: text('title').notNull(),
    contentVersion: text('content_version').notNull(), // wiki revision | web content_hash | pdf content_hash (or `${sourceHash}:${parseHash}` in Slice 3+)
    searchVersion: integer('search_version').notNull(),
    charCount: integer('char_count').notNull(),
    blockCount: integer('block_count').notNull(),
    pageCount: integer('page_count'),
    supersedesId: text('supersedes_id'),
    indexedAt: text('indexed_at').notNull(),
    createdAt: text('created_at').notNull(),
  },
  (t) => [
    uniqueIndex('source_docs_ref_key').on(t.refKey),
    index('source_docs_web_source_id').on(t.webSourceId),
  ],
)

export const sourceSections = sqliteTable(
  'source_sections',
  {
    id: integer('id').primaryKey(),
    docId: text('doc_id').notNull().references(() => sourceDocs.id, { onDelete: 'cascade' }),
    parentId: integer('parent_id'),
    sectionKey: text('section_key').notNull(), // PdfSection.id for PDFs
    ordinal: integer('ordinal').notNull(),
    depth: integer('depth').notNull(),
    title: text('title').notNull(),
    path: text('path').notNull(), // e.g. '2 Momentum › 2.3 Conservation of Momentum'
    role: text('role').notNull().$type<SourceSectionRole>().default('body'),
    pageStart: integer('page_start'), // 1-based physical page
    pageEnd: integer('page_end'),
    firstBlockOrdinal: integer('first_block_ordinal').notNull(),
    lastBlockOrdinal: integer('last_block_ordinal').notNull(), // inclusive, covers descendants
    charCount: integer('char_count').notNull(), // descendants included
  },
  (t) => [uniqueIndex('source_sections_doc_ordinal').on(t.docId, t.ordinal)],
)

export const sourceBlocks = sqliteTable(
  'source_blocks',
  {
    id: integer('id').primaryKey(), // SQLite rowid alias = FTS5 content_rowid
    docId: text('doc_id').notNull().references(() => sourceDocs.id, { onDelete: 'cascade' }),
    sectionId: integer('section_id').notNull().references(() => sourceSections.id, { onDelete: 'cascade' }),
    ordinal: integer('ordinal').notNull(), // 0-based reading order
    blockId: text('block_id').notNull(), // 'mwCw' | 'lgp-12' | PdfBlock.id ('pb-<12 hex>')
    type: text('type').notNull().$type<SourceBlockType>(),
    calloutKind: text('callout_kind'), // from PdfCallout.kind, e.g. 'theorem', 'example'
    calloutLabel: text('callout_label'), // e.g. 'Example 2.4'
    label: text('label').notNull().default(''), // e.g. '(2.7)', 'Figure 2.4'
    text: text('text').notNull(), // normalize()d; exact string quotes verify against
    searchText: text('search_text').notNull(), // searchText(text)
    mathTerms: text('math_terms').notNull().default(''), // normalized LaTeX/Unicode symbols
    heading: text('heading').notNull(), // copy of source_sections.path
    pageStart: integer('page_start'), // 1-based physical page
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
```

Additive nullable columns on existing tables (plain `ALTER TABLE ... ADD COLUMN`, no table rebuild):
- `notes`: PDF Notes already reuse `notes.web_source_id` in Slice 2 (so `server/deleteNode.ts` already preserves them as Unlinked Notes on node deletion). Add optional reading-position columns for PDFs: `source_section_id` (`REFERENCES source_sections(id) ON DELETE RESTRICT`), `reading_block_id` (`text`, optional viewport block), `source_page` (`integer`, 1-based).
- `questions`: `source_doc_id` (`ON DELETE SET NULL`), `source_section_id` (`ON DELETE SET NULL`).
- `source_claims`: `source_doc_id` (`ON DELETE CASCADE`), `source_version` (`text`), `scope_key` (`text`).
- `JudgedSource` (`server/schema.ts`): add optional `parseHash?: string` and `window?: 'whole' | 'section' | 'tools'` alongside existing `webSourceId` and `contentHash`.
- `SourcePassage` (`shared/types.ts`): unchanged; PDFs reuse `webSourceId` (no `page` persisted; resolved from `source_blocks` at read time).

### 1.3 FTS5 DDL (custom migration `0023_source_index_fts.sql`)

Created via `npx drizzle-kit generate --custom --name source_index_fts`. Includes `--> statement-breakpoint` markers required by Drizzle's `migrate()`.

```sql
CREATE VIRTUAL TABLE source_blocks_fts USING fts5(
  heading,
  search_text,
  math_terms,
  content='source_blocks',
  content_rowid='id',
  tokenize="porter unicode61 remove_diacritics 2"
);
--> statement-breakpoint
CREATE TRIGGER source_blocks_ai AFTER INSERT ON source_blocks BEGIN
  INSERT INTO source_blocks_fts(rowid, heading, search_text, math_terms)
  VALUES (new.id, new.heading, new.search_text, new.math_terms);
END;
--> statement-breakpoint
CREATE TRIGGER source_blocks_ad AFTER DELETE ON source_blocks BEGIN
  INSERT INTO source_blocks_fts(source_blocks_fts, rowid, heading, search_text, math_terms)
  VALUES ('delete', old.id, old.heading, old.search_text, old.math_terms);
END;
--> statement-breakpoint
CREATE TRIGGER source_blocks_au AFTER UPDATE OF heading, search_text, math_terms ON source_blocks BEGIN
  INSERT INTO source_blocks_fts(source_blocks_fts, rowid, heading, search_text, math_terms)
  VALUES ('delete', old.id, old.heading, old.search_text, old.math_terms);
  INSERT INTO source_blocks_fts(rowid, heading, search_text, math_terms)
  VALUES (new.id, new.heading, new.search_text, new.math_terms);
END;
--> statement-breakpoint
CREATE VIRTUAL TABLE source_blocks_vocab USING fts5vocab(source_blocks_fts, 'row');
```

External-content mode keeps `rebuild` and `integrity-check` working (verified by `candidate-1` on SQLite 3.54.1, including `ON DELETE CASCADE` trigger firing). Ranking uses `bm25(source_blocks_fts, 2.0, 1.0, 1.5)` so heading matches and math terms outweigh body matches.

### 1.4 Normalization and query sanitization (`server/sourceIndex/searchText.ts`)

- `searchText(text)` (`SEARCH_TEXT_VERSION = 1`): NFKC (folds `CO₂` to `CO2`, `x²` to `x2`, `ﬁ` to `fi`), strip `U+00AD`, append spoken names for Greek letters and core operators (`β` to `β beta`, `∇` to `nabla`, `∂` to `partial`, `∑` to `sum`, `∫` to `integral`), append block `label` (`Equation 2.7`) if present.
- `mathTerms(text)`: extract `\(...\)`, `\[...\]`, and bare Unicode math spans; drop structural LaTeX (`\frac`, `\mathbf`, `\text`, `\left`, `\right`); map Greek/operator symbols to names; flatten subscripted identifiers (`E_0` to `e0`).
- `toMatch(query)`: extract quoted phrases; run `searchText()` on the rest; split on `/[^\p{L}\p{N}]+/u`; lowercase; drop ~40 English stopwords; keep 1-char tokens when total tokens `<= 3`; cap at 24 distinct tokens; emit every token and phrase as a double-quoted FTS5 literal (`"` doubled). Neutralizes `C++`, `non-inertial`, `E = mc^2`, unbalanced quotes, and `AND`/`OR`/`NOT`/`NEAR` keywords.
- Returns `{ match, relaxed }`: `match` requires phrases AND-ed with tokens OR-ed; `relaxed` OR-s everything when `match` returns zero rows.
- Synonyms live in queries, not the index: up to 4 `queries` fused with Reciprocal Rank Fusion (`k = 60`), plus `nodeAliases(node)` reading `node.term`, `node.articleTitle`, and `redirects.from_title` from the existing `redirects` table.
- Index-time splitting: blocks exceeding `MAX_BLOCK_CHARS = 4_000` split at sentence boundaries (tables at row boundaries) into `<blockId>~2`, `<blockId>~3`.

### 1.5 Sync, delete, and re-import

All writes go through `server/sourceIndex.ts` in one `db.transaction`:
- **Wikipedia:** lazy `ensureWikipediaIndexed(title)` when a caller needs the index; re-derives when `content_version` (revision) changes.
- **Web Source and PDF Source:** `capturePdfSource` (`server/pdfSources.ts`) and `commitCapture` (`server/webSources.ts`) both write to `web_sources`. Call `ensureWebSourceIndexed(id)` (which sets `kind = row.captureMethod === 'pdf_upload' ? 'pdf' : 'web'`). Partial-range PDFs (`urlKey = pdf:<hash>:<start>-<end>`) index as separate `source_docs` rows. Deleting a `web_sources` row cascades to `source_docs`, `source_sections`, `source_blocks`, and FTS5 automatically via `web_source_id ON DELETE CASCADE`, and `webSourceRoutes.ts` runs `cleanupOrphanPdf` after commit.
- **PDF re-parse:** With no referencing Notes, replace blocks in place when `content_version` changes. With referencing Notes, `notes.source_section_id ON DELETE RESTRICT` (plus `web_sources` immutability) prevents silent corruption in v1; v2 enables the 7-location alias audit from [pdf-parser-contract.md](./pdf-parser-contract.md).

## 2. Coexistence and incremental adoption

Keep `INLINE_BUDGET_CHARS = 60_000` as the single threshold.

- **Sources `<= 60_000` chars (Wikipedia and Web):** inlined whole, byte-identical to today.
- **Sources `> 60_000` chars (Wikipedia, Web, and PDFs stored in `web_sources`):** for `judge`, `answerQuestion`, and `challenge`, return the lead section plus top `searchBlocks` hits (`±1` neighbor, reading order) up to 60,000 chars. Because Slice 2 PDFs flow through `loadWebSource()`, this fixes both silent Wikipedia truncation and uncapped `loadWebSource()` for PDFs and long web pages in one place. Keep `ensureSourceClaims` on `loadSources` with head truncation unchanged (pass query-aware windowing only from callers that supply a query) so the Champion extraction input stays untouched.
- **Server plumbing (`server/judge.ts`):** widen `askAgent` (line 325) or call `askAgentWithUsage` for tool calls. Gate the `CLEAN_TURNS` retry warning (line 280) when `extraOptions?.mcpServers` is set, logging `agent.tool_calls` and `agent.tool_chars` instead.

**Rollout order (stacked after Slice 2):**
1. **P0:** Migrations `0022` and `0023`, `server/sourceIndex.ts`, unit tests (`toMatch`, trigger sync, cascade, `integrity-check`, splitting). Zero behavior change.
2. **P1:** PDF Sources import, Note Judgment paths (a) and (b), whole-book Questions.
3. **P2:** Web Sources and Wikipedia `> 60_000` chars route through `sourceWindow`. Gate on byte-identical `<= 60_000` snapshot test and J1 `wiki-long`/`web-long` splits vs truncation.
4. **P3:** Outer Fringe pointers (SQL only) and bridging-concept suggestions (`tutor_suggestions`).
5. **P4:** Lazy PDF `source_claims` behind `LG_PDF_SOURCE_CLAIMS=1` and eval gate.
6. **P5:** Local embeddings only if the section 8 trigger fires.

## 3. Retrieval paths and context budgets

All budgets are in characters (divide by ~4 for tokens).

- **Path (a) — In-section PDF Note Judgment (1 call, no tools, `JUDGE_MODEL`):**
  - Anchor section (`<= 24_000` chars): include all `body` blocks. If the section is `< 6_000` chars, prepend up to `4_000` chars of parent intro and `4_000` chars of the preceding sibling's definition/equation blocks.
  - Huge section (`> 24_000` chars): include a page-local window around `source_page` or `reading_block_id` (weighted 2:1 toward earlier blocks) plus in-section `searchBlocks` hits (`±2` neighbors) up to `24_000` chars.
  - Same-chapter supplement: up to `12_000` chars of top `searchBlocks` hits from the depth-1 ancestor chapter (`±1` neighbor, excluding already included blocks).
  - Total: `<= 36_000` chars, rendered via `renderSource`. `correct`, `partially_correct`, and `incorrect` are final. Only `not_addressed` escalates to Path (b).
- **Path (b) — `not_addressed` fallback and whole-book Questions (1 call with MCP tools):**
  - Seed prompt (`<= 18_000` chars): `outline(depth 2)` (`<= 6_000` chars, drop to depth 1 if longer) plus top 6 whole-book `searchBlocks` hits with `±1` neighbor (`<= 12_000` chars). Note which section was already checked on fallback.
  - Tool budgets enforced inside the MCP server closure: `TOOL_RESULT_CHARS = 8_000`, `TOOL_BUDGET_CHARS = 60_000`, `TOOL_BUDGET_CALLS = 12`, `maxTurns = 16`.
  - Quote verification (`validateQuote`): check the session's `observedBlocks` map first (O(1)), then `source_blocks` by `(doc_id, block_id)`, then an FTS5 phrase query on the quote's first 8 tokens (limit 20) instead of a linear scan over 25,000 blocks.
- **Path (c) — Proactive tutor:**
  - **Synthesis accuracy (multi-node Note or Concept Edge):** split `60_000` chars across up to 4 linked Source Documents (min `8_000` each), single-shot `judgeAgainst` first, escalating to tools only on `not_addressed`. Single-source PDF/Web Notes remain judged only against that source.
  - **Outer Fringe guidance (0 LLM calls):** phrase-search `nodeAliases(node)` across the library, group by `section_id`, sum top 3 block scores (1.5x bonus for title match), return top 3 reading pointers with `{ webSourceId, sectionPath, pageStart, pageEnd, sourcePassage }`.
  - **Omitted bridging concepts (`priority: 'background'`, wall-hit only):** triggered by a failed Challenge, `incorrect`/`partially_correct` judgment, or explicit learner request.
    1. Deterministic on-graph check first: surface unmastered or overdue `confirmed`/`implied` prerequisites and stop if any exist.
    2. Code-mined candidates (0 LLM calls): extract Wikipedia `paragraphLinks` (`parseArticleMetadata`), PDF `bold`/`italic` style spans, and section titles from cited passages and co-mention blocks; filter out existing `nodes.term` and `redirects`.
    3. Filter top 10 candidates with one `FAST_MODEL` call (no tools, `<= 20_000` chars) returning `<= 3` verified `SourcePassage`-backed terms. Escalate to the bounded tool-using agent (with `beforeOrd` so it searches strictly earlier textbook sections) only if code-mining yields zero valid candidates.
    4. Insert into `tutor_suggestions` (`status: 'offered'`). Drop terms whose `term_key` was previously `dismissed`. Enforce via `scripts/arch-check.ts` that `server/tutor.ts` imports no write helpers for `nodes`, `edges`, `prerequisites`, or `domain_members`.

## 4. Read-only MCP tool contracts (`server/sourceIndex/mcpTools.ts`)

Built per call via `createSdkMcpServer` and `tool(..., { alwaysLoad: true })` (matching `evals/source-claims/hillclimb.ts`). Passed as `mcpServers: { sources }` with `allowedTools: ['mcp__sources__search', 'mcp__sources__read', 'mcp__sources__outline']` while `tools: []` stays set. Backed by a read-only SQLite connection (`new Database(dbPath, { readonly: true })`). Real `docId`s never leave the server; the agent sees scoped aliases (`d1`, `d2`).

1. **`search`:** inputs `{ queries: string[] (1..4), doc?, sectionId?, beforeOrd?, exact?, limit? (1..12, default 8) }`. Runs `toMatch` + RRF across `queries` (or `instr(lower(text), lower(?)) > 0` when `exact: true`). Returns `renderSource`-formatted lines capped at 1,200 chars per hit and 8,000 chars total. Blocks `<= 450` chars return full text and are added to `observedBlocks` immediately. Reports `relaxed`, `unknownTerms` (from `source_blocks_vocab` where doc count is 0), and `budget_left`.
2. **`read`:** inputs `{ doc?, blockId?, sectionId?, before? (0..10) }` (exactly one of `blockId` or `sectionId`). Returns consecutive untruncated blocks by `ordinal` up to 8,000 chars, with `<next blockId="..." section_chars_left="..."/>` or `<end/>`. Adds every returned block to `observedBlocks`.
3. **`outline`:** inputs `{ doc?, sectionId?, depth? (1..3, default 2) }`. Returns one line per section with section ID, title, page range, char count, and block count, capped at 150 lines (reducing depth automatically if exceeded).

## 5. `source_claims` and `atomic_knowledge`

- **Lazy, per Concept Node.** `source_claims.node_id` stays `NOT NULL`.
- **Multi-source anchoring:** `(node_id, source_doc_id)`, where `NULL` means the existing Wikipedia `article_title` (no backfill needed).
- **Cache key for PDFs:** `(node_id, source_doc_id, source_version, scope_key, model)`, where `scope_key` is SHA-256 of the ordered `block_id` list passed to extraction.
- **One claim set per Understanding Check.** Never merge graded claims across sources yet, preserving `docs/DECOMPOSITION_PRINCIPLES.md` rule 6 without an ungated LLM deduplication prompt. Wikipedia wins by default; `checkNodeUnderstanding` accepts an optional `sourceDocId` so the learner can pick a PDF Source.

## 6. Eval gates (`AGENTS.md`)

Note: `evals/source-claims/cache/` does not exist in this worktree, so PDF evals start by fetching and SHA-256-locking open textbooks (such as OpenStax University Physics).

- **`evals/retrieval/` (R1, 0 LLM calls):** dev/holdout cases across `lexical`, `paraphrase`, and `symbolic` strata. Metrics: `Recall@8`, `Recall@20`, `MRR`, p95 ms. Gates tokenizer, `searchText`, `mathTerms`, and BM25 weights.
- **`evals/note-judgment/` (J1):** includes `wiki-long`, `web-long` (Champion = current truncation, gating P2), `pdf-in-section`, and `pdf-cross-chapter` (contracts: `oracle`, `window`, `e2e`).
- **`evals/source-claims/` (E2):** new contract `e2e-atomic-pdf` on a new versioned `golden/pdf-v1.json`, baselining the current Champion first. Gates P4.
- **`evals/tutor-bridging/` (T1):** precision, recall, and 100% passage grounding before showing suggestions in UI. Gates P3.

## 7. Minimal fields required from the PDF parser

Satisfied directly by [pdf-parser-contract.md](./pdf-parser-contract.md) (in Slice 2, `ParsedPdf` emits sanitized HTML with `lgp-<n>` IDs, and `http_sidecar` returns Markdown with `pages: []`; in Slice 3, switch the MinerU 4.4.6 sidecar to `--format middle_json` after inspecting its schema to populate page numbers, sections, and geometry):
- **Document:** `sourceHash` (raw PDF SHA-256), `parser.name`, `parser.version`, `pageCount`, `title` (plus `parseHash` from `pdfParseHash`).
- **Section:** `id`, `parentId`, `title`, `role`, `pageStart` (1-based), `pageEnd`, preorder array order.
- **Block:** `id` (`pb-<12 hex>`), `sectionId`, `ord`, `kind`, `text` (`normalize(text) === text`), `pageStart`, `pageEnd`, `label`, `calloutId` (joined to `callouts`), and `inline` `style`/`math` spans.

## 8. Embeddings and trigram deferral

Do not add embeddings or a single-implementation `Retriever` wrapper now (`searchBlocks` is the stable seam; RRF fusion already exists inside it). Add them only when R1/J1 holdout thresholds trip:

- **Trigram trigger:** `> 10%` of R1 misses are partial-word or formula-string misses split by `porter`.
- **Embeddings trigger (both required):** (1) R1 `paraphrase` `Recall@20 < 0.85` (or J1 `oracle` beats `e2e` by `> 2 SE` and `> 0.05` with at least half of errors missing the gold block in tool results), **and** (2) a local ONNX bake-off demonstrates `>= +8` percentage points lift on holdout with no external API billing. Re-calibrate the starting numbers after the first noise-floor run.
- **Where it plugs in:** additive table `source_block_embeddings(block_id INTEGER PRIMARY KEY REFERENCES source_blocks(id) ON DELETE CASCADE, model TEXT NOT NULL, dim INTEGER NOT NULL, vector BLOB NOT NULL)`, fused inside `searchBlocks` via RRF using scoped brute-force cosine over `Float32Array` blobs (no SQLite vector extension needed for single-book scope).
