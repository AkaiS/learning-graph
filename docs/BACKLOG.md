# Backlog

Lightweight index of open learning-design threads and planned work. Detailed designs live in `docs/plans/`.

---

## 1. Concept Components & Completeness
- **Status:** Phase 0 — offline eval in progress
- **Plan:** [docs/plans/concept-components.md](plans/concept-components.md)
- **Summary:** Decompose articles into discrete, passage-grounded components (`core` vs. `extended`) so the app can measure *completeness* (coverage), not only *truthfulness* (precision).
- **Downstream (blocked on eval):**
  - Soft gap check when the learner clicks `I understand this`: highlight untouched passages in the reader without spoiling the missing ideas, and with no hard gate blocking partial synthesis.
  - Append-only explanations stay untouched (no editing over mistakes); component coverage automatically tracks current understanding and distinguishes atomic notes from multi-component syntheses.
  - Later: categorize `extended` components by direction (mathematical underpinnings, history of discovery, edge cases, applications) so learners can choose *how* they want to deepen a topic.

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
