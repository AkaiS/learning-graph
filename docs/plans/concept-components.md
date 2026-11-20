# Plan: Concept Components & Completeness

## Goal

Today the grounded judge (`server/judge.ts`) measures **truthfulness** (is what the learner wrote supported by the article?), not **completeness** (did the learner cover the core ideas of the concept?). A single true sentence can pass a `recall` challenge.

This work explores breaking a concept's Wikipedia article into discrete, passage-grounded **components** that can be measured against—first via an offline eval against a vetted external textbook (OpenStax), before wiring anything into the database or UI.

---

## Core Design Principles (for downstream app integration)

These decisions are recorded here for when Phase 1+ is designed; they are **not** part of the Phase 0 eval:

1. **Free-form first, completeness at the claim (anti-gamification):**
   - Do *not* show a checklist or "3 of 5 found" treasure-hunt counter while the learner is exploring. Avoid Duolingo-style extrinsic mechanics.
   - Surface gaps only when the learner signals they think they have captured the concept (e.g., clicking `I understand this`, or an explicit "check for gaps" action).
2. **Point to passages, don't spoil:**
   - When core components are missing at claim time, highlight the untouched passage(s) in `ReaderPane` (reusing the existing `showPassage` highlight) so the learner extracts the missing nuggets themselves.
3. **No hard barrier on synthesis:**
   - Learners should still be able to synthesize a subset of components or proceed with their claim even if some components remain untouched. Completeness is a soft push, not a lock.
4. **Keep explanations append-only:**
   - Do not force in-place editing of past explanations. Keeping the honest timeline of wrestling and mistakes visible has value and avoids UI friction.
   - Component mapping naturally separates atomic notes (covering 1 component) from syntheses (tying several components together) and lets challenges draw from the learner's latest accurate understanding without hiding earlier attempts.
5. **Domain-scoped, externally validated:**
   - Which parts of a Wikipedia article count as `core` should take the active `Domain` into account.
   - Do not rely solely on an LLM's parametric knowledge to define what is essential; validate extraction against vetted open sources (starting with OpenStax).

---

## Component Shape & Tiers

```ts
export interface ExtractedComponent {
  label: string                                         // Short neutral label, e.g. "Conservation of electric charge"
  statement: string                                     // 1-sentence core claim, rule, or mechanism
  kind: 'identity' | 'rule' | 'boundary' | 'relation'
  tier: 'core' | 'extended'
  paragraphId: string                                   // Parsoid paragraph id in the Wikipedia article
  quote: string                                         // Exact verbatim quote from that paragraph
}
```

### On `core` vs. `extended` (and future directions)
For Phase 0, a binary `core | extended` tier keeps evaluation tractable:
- **`core`**: What a learner needs for a working model of the concept within the active domain (and to use it as a prerequisite for downstream nodes).
- **`extended`**: Everything else in the article—deeper math, historical discovery, relativistic/quantum regimes, specialized applications, or out-of-domain tangents.

**Future direction:** `extended` is not a single vertical ladder; it branches in different directions (e.g., *mathematical/formal underpinnings*, *history of discovery*, *deep edge cases*, *engineering applications*). Later, `extended` components can be categorized by direction/facet so a learner can choose *how* they want to deepen a topic and be tested on it.

---

## Phase 0: Offline Eval (`evals/components/`)

Before changing `server/schema.ts` or the UI, validate whether we can reliably extract clean, domain-scoped `core` components from cached Wikipedia articles.

### Why OpenStax section text (not just Learning Objectives)
OpenStax *Learning Objectives* are often section-level syntheses spanning multiple concepts and their relationships (e.g., in *University Physics Vol. 2, §5.1*: "Describe the concept of an electric charge", "Explain qualitatively the force electric charge creates"). Rather than treating those coarse objectives as the atomic checklist, validate against the **actual OpenStax section text** (and index entries / Key Concepts for that term):

1. **Wikipedia grounding (deterministic):** Every extracted component's `(paragraphId, quote)` must match the cached Wikipedia article via `locatePassage` (`server/judge.ts`).
2. **OpenStax support (precision / domain-relevance):** For each extracted `core` component, is it actually stated/supported in the corresponding OpenStax section(s) for that term? Unsupported `core` items flag Wikipedia trivia, history, or out-of-domain drift.
3. **OpenStax coverage (recall):** Are the core ideas stated about the term in the OpenStax section(s) captured by the Wikipedia-extracted `core` components?
4. **Domain-scoping A/B (`--no-domain`):** Compare extraction with vs. without passing the active domain name and sibling node titles from `data/learning-graph.db`.

### Initial Test Set (already cached in `data/learning-graph.db`, Electromagnetism domain)
8 concepts mapped to OpenStax *University Physics Vol. 2* in `evals/components/cases.json`:
- `Electric charge` (Vol. 2 §5.1)
- `Electrostatic induction` (Vol. 2 §5.2)
- `Electric field` (Vol. 2 §5.4)
- `Electric potential` (Vol. 2 §7.2)
- `Electric current` (Vol. 2 §9.1)
- `Electrical resistance and conductance` (Vol. 2 §9.3)
- `Superposition principle` *(cross-domain)* (Vol. 2 §5.3, §5.4)
- `Work (physics)` *(cross-domain)* (Vol. 2 §7.1)

### Phase 0 Eval Findings (`evals/components/eval.ts`, model `claude-opus-5-5`)

We ran three prompt iterations against OpenStax CNXML (`evals/components/openstax.ts`):

| Iteration | Cases | Core count / node | Wikipedia grounding | OpenStax support (✓ / ✓+~) | Unsupported | Missed from § |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| Hard cap (`4–8 core / ≤6 ext`, domain on) | 6 | 8–9 | 84/84 (100%) | 45% / 84% | 8 | 23 |
| Uncapped (domain on) | 8 | 10–32 | 297/297 (100%) | 36% / 62% | 70 | 38 |
| Uncapped (`--no-domain`) | 8 | 17–29 | 317/317 (100%) | 32% / 59% | 77 | 35 |
| **Soft cap + unit definition + `why` (domain on)** | **8** | **7–9** | **124/124 (100%)** | **42% / 78%** | **15** | **29** |

Key takeaways:
1. **Grounding is 100% reliable:** Across all runs (>600 extracted components), every single quote matched the cached Wikipedia article verbatim via `locatePassage`.
2. **Unit definition + soft cap (luxury tax) beats both hard caps and uncapped extraction:**
   - Removing the cap without defining what counts as *one* component caused micro-fact explosion (up to 32 `core` items on `Electric field`), splitting definitions/formulas into 3 items and leaking neighbor concepts (*like charges repel*, *dielectrics*, *Lorentz force*).
   - Defining one component as *one load-bearing mechanism*, owning the target node (not neighbors), excluding vocabulary labels/analogies, ordering by centrality, requiring a 1-sentence `why` justification, and using a **soft cap** (rising bar past ~8) settled naturally at **7–9 core components per node** with high quality and fewer OpenStax misses than the 32-item uncapped run.
3. **Domain scoping matters substantially on cross-domain articles:**
   - On `Superposition principle` (uncapped), `--no-domain` pulled in 13 unsupported items (beams, Fourier analysis, wave interference) vs. 6 with domain context; with soft-cap + domain, it dropped to 7 core / 3 unsupported.
   - On `Work (physics)`, soft-cap + domain hit **8 core, 0 unsupported, 1 missed** against OpenStax §7.1 (dropping springs/centripetal/gravity-near-Earth).
4. **Wikipedia vs. OpenStax sequencing:**
   - Most remaining `unsupported` items in single-section OpenStax checks are genuine Electromagnetism concepts that OpenStax defers to a later chapter (e.g., zero field inside a conductor in Ch. 6, potential gradient in Ch. 7, Joule heating in §9.5, magnetic field from current in Ch. 12).
   - For now, **Wikipedia remains the node/graph ontology**, while OpenStax serves as a grounding/validation lens. A future eval improvement is cross-checking `unsupported` items against the full OpenStax Volume 2 book rather than a single section.
5. **Subtle conceptual compression to watch:** Wikipedia sometimes compresses a major conceptual leap into a single word (e.g., `"infinitesimal"` test charge in `Electric field`, whereas OpenStax spends paragraphs on *field independent of test charge* and *no self-force*). Keep this in mind when designing Phase 1 gap checks and `apply` challenges.

### Later (Phase 1+, after eval looks solid)
- Persist components per `(article, revision, domain?)` in SQLite.
- Map learner explanations, resolved questions, and defined edges to components.
- Wire soft gap check + reader passage highlighting into `I understand this`.
- Use uncovered/weak components to target `recall` / `apply` challenges.
