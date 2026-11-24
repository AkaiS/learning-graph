# Backlog

Lightweight index of open learning-design threads and planned work. Detailed designs live in `docs/plans/`.

---

## 1. Concept Components & Completeness
- **Status:** Phase 1 implemented (lazy extraction + soft gap check at `I understand this` + reader passage highlighting); Phase 2 next
- **Plan:** [docs/plans/concept-components.md](plans/concept-components.md)
- **Summary:** Decompose articles into discrete, passage-grounded components (`core` vs. `extended`) so the app can measure *completeness* (coverage), not only *truthfulness* (precision).
- **Done (Phase 1):**
  - `components` table (`server/schema.ts`), lazy extraction + coverage check (`server/components.ts`), and `POST /api/nodes/:id/check-gaps` (`server/index.ts`).
  - Clicking `I understand this` runs a soft gap check: 0 gaps claims immediately; uncovered/partial core components show clickable section links that highlight the exact passage in `ReaderPane` (no spoilers), with `Claim anyway` and `Re-check`.
- **Next (Phase 2+):**
  - Target `recall` / `apply` challenges in `Practice` toward uncovered or weakly held components.
  - Categorize `extended` components by direction (mathematical underpinnings, history of discovery, edge cases, applications) so learners can choose *how* they want to deepen a topic.

## 2. Close the Loop on Questions (Past-Question Boomerang)
- **Status:** Idea
- **Depends on:** Independent, though questions can later map onto Concept Components
- **Summary:** Questions currently display a ≤2-sentence grounded answer and stop there. Add a resolution state, surface unresolved questions in **To do**, and resurface answered questions in **Practice** with the answer hidden (graded against the same source passages) so bridged gaps stay bridged.

## 3. Actionable Prerequisite DAG (Outer Fringe & Failure Diagnostics)
- **Status:** Idea
- **Depends on:** Existing `prerequisites` table ([docs/plans/prerequisite-edges.md](plans/prerequisite-edges.md))
- **Summary:**
  - Highlight the **outer fringe** (unmastered nodes whose current prerequisites are satisfied) on the graph and in **To do**, since unlocked nodes do not always align neatly with DAG rows.
  - On a failed challenge or `incorrect` / `partially_correct` explanation, surface unmastered or overdue prerequisites—and, only when hitting a wall, offer to add a missing off-graph prerequisite cited by the passage—without auto-populating the graph.

## 4. Concept Edge Synthesis & Edge Completeness
- **Status:** Idea (next synthesis experiment)
- **Summary:** Use **Concept Edges** (discovered from Wikipedia or created by the learner, always defined by the learner) as the primary synthesis mechanism across Concepts. Today, edge descriptions only get a truthfulness **Note Verdict**; extract the expected relationship statements between two Concepts so learner-authored **Concept Edge** descriptions can also be **Gap Checked** for completeness.

## 5. Textbook Diagnostic Questions (OpenStax)
- **Status:** Idea
- **Summary:** Use conceptual questions from textbooks such as OpenStax (cached locally in `evals/components/cache/openstax/` for University Physics) to validate and reinforce understanding of **Concept Edges** and the Concepts on their ends—especially as high-signal `apply` **Challenges** (or as a benchmark for generating them).

## 6. Concept Subdomains
- **Status:** Idea
- **Summary:** Support hierarchical **Concept Domains** (subdomains) so broad subjects like Physics can encapsulate complex sub-disciplines (e.g., Electromagnetism, Classical Mechanics, Thermodynamics) that deserve their own magnifying glass while staying organized under the parent domain.
