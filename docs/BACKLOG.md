# Backlog

Lightweight index of open learning-design threads and planned work. Detailed designs live in `docs/plans/`.

`- [x] Triaged` means the item has a priority and complexity in [TRIAGE.md](TRIAGE.md). Give new items `- [ ] Triaged`.

---

## 1. Source Claims & Completeness
- [x] Triaged
- **Status:** Phase 1 implemented (lazy extraction + soft Understanding Check + reader Source Passage highlighting); Phase 2 next
- **Plan:** [docs/plans/concept-components.md](plans/concept-components.md)
- **Summary:** Decompose articles into discrete, passage-grounded Source Claims (`core` vs. `extended`) so the app can measure *completeness* (coverage), not only *truthfulness* (precision).
- **Done (Phase 1):**
  - `source_claims` table (`server/schema.ts`), lazy extraction + coverage check (`server/source-claims.ts`), and `POST /api/nodes/:id/check-understanding` (`server/index.ts`).
  - Clicking `Check understanding` runs a soft **Understanding Check** graded against **Atomic Knowledge** (`v25` + `source_claims.atomic_knowledge`): 0 gaps marks the node **Marked Understood** immediately; uncovered/partial **Core Knowledge** items show clickable section links that highlight the exact **Source Passage** in `ReaderPane` (no spoilers, opt-in **Hints**), with `Mark understood anyway` and `Re-check`.
  - Persisted graph node state (`nodes.last_understanding_check`): **Notes** never color nodes; yellow = explicit Understanding Check found gaps, green = **Marked Understood**, uncolored before Understanding Check.
- **Next (Phase 2+):**
  - Add a `Check understanding` action for already-understood pre-`v13` Concept Nodes (`Energy`, `Electric charge`, etc.) so learners can audit older nodes against current Core Knowledge.
  - Target `recall` / `apply` **Challenges** in `Practice` toward uncovered or weakly held Source Claims.
  - Categorize `extended` Source Claims by direction (mathematical underpinnings, history of discovery, edge cases, applications) so learners can choose *how* they want to deepen a topic.

## 2. Close the Loop on Questions (Past-Question Boomerang)
- [x] Triaged
- **Status:** Idea
- **Depends on:** Independent, though questions can later map onto Source Claims
- **Summary:** Questions currently display a ≤2-sentence grounded answer and stop there. Add a resolution state, surface unresolved questions in **To do**, and resurface answered questions in **Practice** with the answer hidden (graded against the same Source Passages) so bridged gaps stay bridged.

## 3. Actionable Prerequisite DAG (Outer Fringe & Failure Diagnostics)
- [x] Triaged
- **Status:** Idea
- **Depends on:** Existing `prerequisites` table ([docs/plans/prerequisite-edges.md](plans/prerequisite-edges.md))
- **Summary:**
  - Highlight the **outer fringe** (unmastered nodes whose current prerequisites are satisfied) on the graph and in **To do**, since unlocked nodes do not always align neatly with DAG rows.
  - On a failed challenge or `incorrect` / `partially_correct` Note, surface unmastered or overdue prerequisites—and, only when hitting a wall, offer to add a missing off-graph prerequisite cited by the Source Passage—without auto-populating the graph.

## 4. Concept Edge Synthesis & Edge Completeness
- [x] Triaged
- **Status:** Idea (next synthesis experiment)
- **Summary:** Use **Concept Edges** (discovered from Wikipedia or created by the learner, always defined by the learner) as the primary synthesis mechanism across Concept Nodes. Today, an edge description is checked for the facts it rests on and for its link, against every **Bound Source** of its two Concept Nodes ([EVAL.md](../evals/synthesis/EVAL.md)), but not for completeness; extract the expected relationship statements between two Concept Nodes so learner-authored **Concept Edge** descriptions can also run an **Understanding Check** for completeness. A Concept Edge covers only two Concept Nodes; [learning-system-path.md](plans/learning-system-path.md) lists the other forms of **Synthesis**.

## 5. Textbook Diagnostic Questions (OpenStax)
- [x] Triaged
- **Status:** Idea
- **Summary:** Use conceptual questions from textbooks such as OpenStax (cached locally in `evals/source-claims/cache/openstax/` for University Physics) to validate and reinforce understanding of **Concept Edges** and the Concept Nodes on their ends—especially as high-signal `apply` **Challenges** (or as a benchmark for generating them).

## 6. Subdomains
- [x] Triaged
- **Status:** Idea
- **Summary:** Support hierarchical **Domains** (subdomains) so broad subjects like Physics can encapsulate complex sub-disciplines (e.g., Electromagnetism, Classical Mechanics, Thermodynamics) that deserve their own magnifying glass while staying organized under the parent Domain.

## 7. Remove Anchor Quotes (`SourceAnchor`)
- [x] Triaged
- **Status:** Done
- **Summary:** Removed learner-attached article quotes (`anchor_article_title`, `anchor_section_title`, `anchor_quote` on `notes` and `questions`; `SourceAnchor` type; `AnchorChip` and `pendingAnchor` in `NodePanel` / `EntryList` / `App`; text-selection attach UI in `ReaderPane`; and `anchorQuote` usage in `server/practice.ts` and `server/index.ts`).
- **Why:** Attaching verbatim quotes to Notes or Questions violates the core learning principle that everything saved by the learner should be generated/stated by the learner themselves. System-cited **Source Passages** remain the sole place verbatim article text appears.

## 8. Orphaned Practice Rows on `DELETE /edges/:id`
- [x] Triaged
- **Status:** Open (bug)
- **Summary:** `DELETE /edges/:id` (`server/index.ts`) deletes the edge's `judgments` rows but not its `mastery` or `challenges` rows. These tables reference their target by `(target_kind, target_id)` with no foreign key, so nothing cascades. A learner-drawn edge (`origin = 'user'`) is deleted outright and leaves `mastery` and `challenges` rows pointing at an edge id that no longer exists. A Wikipedia edge is only set `dismissed`, and `server/practice.ts` skips dismissed edges, so its rows stay in place but are never shown.
- **Fix:** Delete `mastery` and `challenges` rows with `target_kind = 'edge'` for the edge in the same `db.transaction` as the edge write, as `deleteNode()` in `server/deleteNode.ts` already does for a node's edges. Decide whether a dismissed Wikipedia edge keeps its practice history or loses it.

## 9. Graph Renderer: React Flow to Canvas
- [x] Triaged
- **Status:** Planned
- **Why:** On a slow phone (prod build, CPU throttle 10x, 300 nodes / 1,500 edges) pinch-in runs at about 34 fps and tap to paint at about 344 ms after the `--focus-scale` fix (PR #24). Chrome traces show the remaining cost is Chrome's per-frame layer work over React Flow's DOM nodes, not React. React Flow's strength is arbitrary React components inside nodes; this app's nodes are labelled boxes and its edges straight lines (`FloatingEdge.tsx`).
- **Evidence:**
  - A standalone canvas page held 57-60 fps at 10x.
  - A hybrid that kept React Flow's DOM nodes and drew every edge on one `<canvas>` reached 41.7 fps pinch-in, below the 55 fps bar, so the DOM nodes are the limit.
  - Hiding the nodes on the same build gave 60 fps (1 run).
- **Plan:**
  1. Add a renderer seam and a pure core (camera, hit grid, layout of the drawn scene) behind `?renderer=canvas`, with a read-only canvas.
  2. Draw the full scene: status colours, labels, `StageBadge`, boundary text, arrows and dashes. During a pinch or pan, move the drawn pixels with a CSS transform and redraw sharply about 120 ms after the gesture stops. Bench on a real old phone. Stop if pinch-in falls below 50 fps.
  3. Selection on a separate layer that redraws only the incident edges, with `onSelect` called inside `startTransition` after the paint.
  4. Phone parity, then desktop parity: drag, connect by handle, Delete with confirm, keyboard focus and a hidden accessible node list.
  5. Delete React Flow.
- **Gate:** the `verify-learning-graph` journeys `graph-desktop`, `graph-prerequisites`, `graph-styles`, `graph-phone`, `edges`, `domains`, `reader` and `phone`. All graph access goes through `scripts/graph.mjs`, so the swap rewrites that file only.
- **Risks:** canvas `measureText` can disagree with DOM text wrapping by a few px; keyboard and screen-reader access need a hidden list kept in sync; the 10x CPU throttle does not reproduce an old phone's GPU.

## 10. Remove Articles from a Concept Node
- [x] Triaged
- **Status:** Partly done. Learners can unbind a **Bound Source** from a Concept Node (`DELETE /nodes/:id/sources/:sourceId`). A Web Source that is listed under `Articles (N)` only because a Note on it links the Concept Node still has no remove action. See item 14.
- **Summary:** Let learners remove/detach articles (Wikipedia source articles or Web Sources) from a Concept Node.

## 11. Rethink Automatic Article Retrieval for Manually Added Concept Nodes
- [x] Triaged
- **Status:** Partly done. The reader saves a **Source** instead of adding a Concept Node, and unbinding the last Wikipedia article turns auto-retrieval off for that Concept Node. `resolveNodeArticles` still searches Wikipedia for Concept Nodes with `autoResolveWikipedia` on. See item 14.
- **Summary:** Revisit how manually added Concept Nodes automatically retrieve articles, so article association is intentional and fits the learner's workflow.

## 12. Native PDF Reader & Direct Page Highlighting
- [x] Triaged
- **Status:** Idea
- **Depends on:** Structured PDF parser IR (`pdf_block_geometry` with line-level bounding boxes, [docs/plans/pdf-parser-contract.md](plans/pdf-parser-contract.md))
- **Why:** Storing translated HTML in `web_sources.html` for PDFs is a temporary bridge to reuse the existing `ReaderPane` in Slice 2. Reflowed HTML is a translation of the PDF that can lose layout or alter equations, and it duplicates text already stored in `source_blocks`.
- **Summary:** Render the original PDF from disk (`pdfs/<sourceHash>.pdf`) directly in the reader (e.g. via PDF.js canvas with range streaming) and highlight cited **Source Passages** on the PDF page using `pdf_block_geometry` line rectangles (interpolated by quote offset, falling back to block regions). Once the native PDF reader is the default, stop storing redundant `web_sources.html` for PDFs (and evaluate dropping existing PDF HTML rows) while keeping `source_blocks` and `source_blocks_fts` for search and judging.

## 13. Retrieval Cost Telemetry & Evaluations (R1 / J1)
- [x] Triaged
- **Status:** In progress. R1 ([EVAL.md](../evals/retrieval/EVAL.md)) and J1 ([EVAL.md](../evals/note-judgment/EVAL.md)) exist with baselines. The rest of this entry is open.
- **Depends on:** `source_blocks` / `source_blocks_fts` index and two-pass MCP escalation ([docs/plans/indexing-strategy.md](plans/indexing-strategy.md))
- **Why:** Allowing the judge or tutor agent to call read-only MCP tools (`outline`, `search`, `read`) in Pass 2 is slower and more expensive than single-pass prompting (e.g. `agentic-peek` `v37` cost `$1.05`/node in [EVAL.md](../evals/source-claims/EVAL.md)). Without telemetry and evals, we cannot tell whether Pass 1 retrieves the right evidence, whether Pass 2 escalations happen at appropriate times, or whether the extra latency and cost are justified.
- **Summary:**
  - **Cost and latency telemetry:** Record per-call retrieval latency, token/dollar cost (building on `AgentUsage` in `server/judge.ts`), `window` path (`whole`, `section`, `tools`), `agent.tool_calls`, `agent.tool_chars`, and Pass 1-to-Pass 2 escalation rate.
  - **Retrieval quality eval (R1, `evals/retrieval/`):** Deterministic (zero-LLM) dev/holdout suite over SHA-256-locked textbooks and long articles, stratified into `lexical`, `paraphrase`, and `symbolic` queries, measuring `Recall@8`, `Recall@20`, `MRR`, and p95 latency.
  - **Judgment and escalation eval (J1, `evals/note-judgment/`):** Measure verdict accuracy, false-`not_addressed` rate, Pass 2 escalation appropriateness (how often the agent escalates when evidence actually exists vs. when it does not), verbatim grounding, average turns, latency, and cost across `wiki-long`, `web-long`, `pdf-in-section`, and `pdf-cross-chapter`. Use these metrics to gate future upgrades (such as hybrid local embeddings).

## 14. Read All Bound Sources in the Knowledge Pipeline
- [x] Triaged
- **Status:** Planned (phase 2 of detaching Sources from Concept Nodes; phase 1 added the `sources` and `node_sources` tables)
- **Depends on:** Items 10 and 11, which phase 1 partly addresses
- **Why:** A Concept Node can have many **Bound Sources**, but the pipeline reads only the primary Wikipedia article in `nodes.article_title`. A bound PDF Source, Web Source or second article changes nothing the learner is checked against.
- **Summary:**
  - Done for the **Synthesis** of a Concept Edge (`server/synthesisSources.ts`). A **Note** stays checked against only the Source it was written on.
  - Make Source Claims, Understanding Check, prerequisites, and Domains/Series read every Bound Source (`server/sourceClaims.ts`, `judge.ts`, `prerequisite.ts`, `domains.ts`, `challenge.ts`, `practice.ts`, `answer.ts`).
  - Retire `nodes.article_title` and the primary. Until then `server/conceptSources.ts` is the only module that writes the column.
  - Each step that changes what a model reads needs its eval suite run first.

## 15. Dial In PDF Parsing
- [ ] Triaged
- **Status:** Open. `pdfjs` 1.2.0 finds 31 of the 32 prose quotes in `pdf-v1` ([EVAL.md](../evals/pdf-parsing/EVAL.md)), and that is good enough to build on for now.
- **Why:** The gate keeps a PDF on `pdfjs` unless it is scanned, garbled, in columns the parser cannot split, or has math on more than 70% of its pages. A PDF's text layer holds positioned characters, not formulas or table cells. `pdfjs` therefore writes a formula as loose symbols, without fractions, superscripts or LaTeX, and a table as lines of text, without rows or columns. MinerU recovers both, but takes about 5 minutes for the ten eval papers where `pdfjs` takes about 1 second.
- **Summary:**
  - **Measure first.** Make a `pdf-v2` Golden Set with table and display-equation cases, and papers not used to write the column rules or set the gate. `pdf-v1` holds only prose from ten arXiv papers, and the rules were adjusted on those same ten.
  - **Formulas and tables.** Decide between rebuilding them from character positions in `server/pdf/pdfjsParser.ts` and sending only the pages that have them to MinerU. The gate routes whole PDFs today.
  - **Figure labels.** Keep them out of the paragraph around them. This is why the last ResNet quote is missed.
  - **Other layouts.** Pages with three columns, textbook sidebars, and a wide two-column table on a one-column page, which `splitColumns` could cut by mistake.
  - **MinerU turned off.** Without `PDF_PARSER_URL`, a PDF the gate sends to MinerU is saved from its text layer with a `sidecar_fallback` warning. Decide whether to refuse scans, garbled PDFs and math-heavy PDFs instead.
  - **Column boxes.** `regionsOf` in `server/pdf/structure.ts` gives a paragraph one page-wide box when its last left-column line and first right-column line share a row. The text is right, and no code reads the boxes yet. Use each line's column instead of its height before the app highlights passages on a PDF page.
  - **Page images.** Tables stay out of `sectionWindow` and `sourceWindow`, and no code crops a page. Decide whether the learner or the judge needs an image of the page to check a table or formula. Item 12 would give the learner the original page.
  - **Re-parse audit.** `reconcilePdfParses` exists only in [pdf-parser-contract.md](plans/pdf-parser-contract.md). A PDF without Notes is re-parsed in place, and the passages its Questions cite are not checked. Build this before parser changes reach a database with saved PDFs.
