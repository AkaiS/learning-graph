# Backlog

Lightweight index of open learning-design threads and planned work. Detailed designs live in `docs/plans/`.

---

## 1. Source Claims & Completeness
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
- **Status:** Idea
- **Depends on:** Independent, though questions can later map onto Source Claims
- **Summary:** Questions currently display a ≤2-sentence grounded answer and stop there. Add a resolution state, surface unresolved questions in **To do**, and resurface answered questions in **Practice** with the answer hidden (graded against the same Source Passages) so bridged gaps stay bridged.

## 3. Actionable Prerequisite DAG (Outer Fringe & Failure Diagnostics)
- **Status:** Idea
- **Depends on:** Existing `prerequisites` table ([docs/plans/prerequisite-edges.md](plans/prerequisite-edges.md))
- **Summary:**
  - Highlight the **outer fringe** (unmastered nodes whose current prerequisites are satisfied) on the graph and in **To do**, since unlocked nodes do not always align neatly with DAG rows.
  - On a failed challenge or `incorrect` / `partially_correct` Note, surface unmastered or overdue prerequisites—and, only when hitting a wall, offer to add a missing off-graph prerequisite cited by the Source Passage—without auto-populating the graph.

## 4. Concept Edge Synthesis & Edge Completeness
- **Status:** Idea (next synthesis experiment)
- **Summary:** Use **Concept Edges** (discovered from Wikipedia or created by the learner, always defined by the learner) as the primary synthesis mechanism across Concept Nodes. Today, edge descriptions only get a truthfulness **Note Judgment**; extract the expected relationship statements between two Concept Nodes so learner-authored **Concept Edge** descriptions can also run an **Understanding Check** for completeness.

## 5. Textbook Diagnostic Questions (OpenStax)
- **Status:** Idea
- **Summary:** Use conceptual questions from textbooks such as OpenStax (cached locally in `evals/source-claims/cache/openstax/` for University Physics) to validate and reinforce understanding of **Concept Edges** and the Concept Nodes on their ends—especially as high-signal `apply` **Challenges** (or as a benchmark for generating them).

## 6. Subdomains
- **Status:** Idea
- **Summary:** Support hierarchical **Domains** (subdomains) so broad subjects like Physics can encapsulate complex sub-disciplines (e.g., Electromagnetism, Classical Mechanics, Thermodynamics) that deserve their own magnifying glass while staying organized under the parent Domain.

## 7. Remove Anchor Quotes (`SourceAnchor`)
- **Status:** Done
- **Summary:** Removed learner-attached article quotes (`anchor_article_title`, `anchor_section_title`, `anchor_quote` on `notes` and `questions`; `SourceAnchor` type; `AnchorChip` and `pendingAnchor` in `NodePanel` / `EntryList` / `App`; text-selection attach UI in `ReaderPane`; and `anchorQuote` usage in `server/practice.ts` and `server/index.ts`).
- **Why:** Attaching verbatim quotes to Notes or Questions violates the core learning principle that everything saved by the learner should be generated/stated by the learner themselves. System-cited **Source Passages** remain the sole place verbatim article text appears.

## 8. Orphaned Practice Rows on `DELETE /edges/:id`
- **Status:** Open (bug)
- **Summary:** `DELETE /edges/:id` (`server/index.ts`) deletes the edge's `judgments` rows but not its `mastery` or `challenges` rows. These tables reference their target by `(target_kind, target_id)` with no foreign key, so nothing cascades. A learner-drawn edge (`origin = 'user'`) is deleted outright and leaves `mastery` and `challenges` rows pointing at an edge id that no longer exists. A Wikipedia edge is only set `dismissed`, and `server/practice.ts` skips dismissed edges, so its rows stay in place but are never shown.
- **Fix:** Delete `mastery` and `challenges` rows with `target_kind = 'edge'` for the edge in the same `db.transaction` as the edge write, as `deleteNode()` in `server/deleteNode.ts` already does for a node's edges. Decide whether a dismissed Wikipedia edge keeps its practice history or loses it.
