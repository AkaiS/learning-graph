# Knowledge Statement Extraction Eval

Evaluates prompt or model changes for `EXTRACT_SYSTEM` (`server/components.ts`) against a versioned, locked multi-domain **Golden Set** before any change is promoted to production. Terminology follows `GLOSSARY.md`; conceptual rules for both Golden Set curation and extraction prompts follow `docs/DECOMPOSITION_PRINCIPLES.md`.

## Assets

- **Golden Sets (versioned, collaboratively evolved as domain understanding deepens — never silently mutate a locked version):**
  - `evals/components/golden/v1.json` — archived original 16-Concept Golden Set (10 `dev`, 6 `holdout`).
  - `evals/components/golden/v2.json` — 17-Concept Golden Set (11 `dev` including `Test particle`, 6 `holdout`) with tightened **Core Knowledge** statements and hand-authored `mustInclude` **Atomic Knowledge** clauses.
  - `evals/components/golden/v3.json` — locked 36-Concept multi-domain Golden Set (`18 dev`, `18 holdout`) curated under `docs/DECOMPOSITION_PRINCIPLES.md`, with complexity-matched Core Knowledge counts (2–7 items/Concept), crisp Atomic Knowledge clauses, and 100% verified `paragraphId` + `quote` spans so Stage 2 runs on fixed inputs.
- **Prompt versions:** `evals/components/prompts/v*.txt` and `atomic-v*.txt` (monotonically versioned; never overwrite prior prompts).
- **Experiment ledger:** `evals/components/experiments.jsonl` (append-only; records both `goldenVersion` and `contract` on every row so runs are never compared across different Golden Set versions or incompatible contracts).
- **Harness:** `evals/components/hillclimb.ts` (`npm run eval:hillclimb`).

## Workflow Eval Standard & Contracts

Whenever an extraction or grading workflow has $n > 1$ stages, **evaluate each stage in isolation on fixed inputs AND evaluate the full pipeline end-to-end**, using **Ceiling Analysis (Sequential Oracle Replacement)** to attribute end-to-end errors across stages in $n + 1$ runs (rather than testing $O(n^2)$ pairs or $O(n^3)$ triples):

1. **Full End-to-End (`pred_1 → … → pred_n`):** Measure true end-to-end performance.
2. **Replace Stage 1 with Oracle/Golden (`gold_1 → pred_2 → … → pred_n`):** The jump in end-to-end score measures Stage 1's exact end-to-end ceiling (including any downstream compounding or distribution shift it caused).
3. **Replace Stages $1 \dots k$ with Oracle/Golden sequentially (`gold_{1..k} → pred_{k+1} → … → pred_n`):** Each incremental jump isolates Stage $k$'s exact end-to-end contribution and shows which stage has the highest ROI to improve next.

Never conflate two stages into a single blended metric or compare deltas across different contracts or judges. For our 2-stage extraction pipeline, the three contracts below implement this Ceiling Analysis directly:

| Contract | Scope | Fixed Input | Metrics |
|---|---|---|---|
| **`stage1`** | Concept Decomposition (`core` vs. `extended` selection + Grounding Spans) | Cached Wikipedia article + links/hatnotes + optional Concept Domain | `F1 / Prec / Rec`, `Kind Acc`, `Stmt Faith`, `Grounding`, `Spl/Mrg/Ext/Mis`, `Avg Latency`, `Avg Cost` |
| **`stage2-atomic`** | Atomic Knowledge Distillation (isolated from Stage 1 variance) | Locked Golden Set `core` statements + their verified `quote`s | `Atomic Rec`, `Atomic Prec`, `Atomic Faith`, `Avg Latency`, `Avg Cost` |
| **`e2e-atomic`** | End-to-End Integration & Promotion Check (1-stage or Stage 1 → Stage 2) | Cached Wikipedia article | All metrics above, with **`Stmt Faith`** and **`Atomic Faith`** reported as **separate columns** |

*Comparable metrics rule:* If a contract adds a new output field or changes a judge, only compare metrics whose contract and judge remained identical (e.g., Stage 1 `F1` and `Stmt Faith` remain comparable across `stage1` runs, whereas `Atomic Rec`/`Atomic Prec` under prose-only judging must never be compared against explicit `atomicKnowledge` judging).

## Judges

1. **Semantic Match + Atomic Knowledge Judge (`claude-opus-5-5`):**
   - Strict 1-to-1 matching between candidate **Core Knowledge** and Golden Set **Core Knowledge** (`F1`, `Precision`, `Recall`, `Kind Acc`, `splits`/`merges`/`true_extra`/`true_missed`).
   - Under `stage2-atomic` and `e2e-atomic`: checks `mustInclude` (**Atomic Knowledge Recall**) and extraneous clauses (**Atomic Knowledge Precision**) directly against each item's `atomicKnowledge` list.
2. **Grounding Span Faithfulness Judge (`sonnet`):**
   - Audits **Statement Span Faithfulness** (`statement` vs. `quote`) and **Atomic Span Faithfulness** (`atomicKnowledge` vs. `quote`) **separately**, distinct from deterministic verbatim **Grounding**.

## Iteration Protocol

1. **Check the Solution Space Map below and prior runs** for the active `goldenVersion` and `contract` so you don't repeat reverted strategies or oscillate on already-tested knobs:
   ```bash
   npm run eval:hillclimb -- --history --golden v3 --contract <stage1|stage2-atomic|e2e-atomic>
   ```
2. **Name the Design Axis & state a clear hypothesis** before editing: which axis in the Solution Space Map you are exploring, what failure mode you're targeting, and what metric should improve without regressing others. Never make silent policy changes (e.g. changing core-count caps) without explicitly calling them out as a deliberate axis experiment.
3. **Pass the anti-overfitting lint gate** (≤ 600 words, zero Golden Set or Concept Domain terms; use unrelated-domain examples):
   ```bash
   npm run eval:hillclimb -- --prompt evals/components/prompts/v<N>.txt --golden v3 --lint-only
   ```
4. **Evaluate on `dev`** and log to the ledger (`--log --contract <contract>`).
5. **Evaluate on `holdout`** (per-Concept diffs stay hidden by default; only pass `--show-diffs` for a final audit). Holdout performance is the primary decision criterion for generalization.
6. **Close the loop:** mark every completed run as `champion`, `kept`, or `reverted` (never leave completed experiments as `pending`/`candidate`) and update the **Solution Space Map** below with what was learned.
7. **Promote only after reporting both `dev` and `holdout` metrics** (including **Avg Latency** and **Avg Cost**) against the current **Champion** on the **same `goldenVersion` and `contract`**. Bump `EXTRACT_MODEL_TAG` in `server/components.ts` when promoting so cached rows auto-refresh.
8. **When updating the Golden Set:** archive the old set (`golden/vN.json`), lock the new set (`golden/v(N+1).json`), and re-baseline the current **Champion** on the new Golden Set before hill-climbing.

## Solution Space Map

Maintain this map as a living record of the orthogonal design axes we have traversed vs. left unexplored. Every iteration should either open an unexplored cell or run a deliberate, non-redundant follow-up on a promising axis—never reactive local patching on an already-exhausted knob.

| Design Axis | Explored & Verdict | Unexplored / Next to Test on `v3` |
|---|---|---|
| **Scope & Count Guidance** *(how many `core` items)* | `v2` (`3–5` + `>4` prune vs `3–6` + `>5` prune) clustered at 5 on `v3`. On `v3`: upward anchors (`6–7` in `v28` → `dev` Prec `0.674`, `ext=32`, **reverted**; `4–5/up to 6` in `v30` → `holdout` Prec `0.658`, `ext=30`, **reverted**) inflated narrow/standard Concepts. Explicit `>4` self-audit (`v34` → `dev` `0.880`, `holdout` `0.739`, **reverted**) acted as a hard cap at `4` on holdout (`14/18` emitted `4`, `Rec 0.757`, `merges=7`). **Winner:** downward minimalist anchor (`2–3` narrow / `3–4` standard / `5+` only if irreducible, `v31`) broke clustering at `5` and beat `v25` on both `dev` (`0.837`) & `holdout` (`0.793`, **champion**). | Settled for single-stage Opus (`v31`); revisit only if testing `stage1` in isolation or a different model tier. |
| **JSON Field / Generation Order** | Statement-first (`v3`–`v8`) → `quote → statement` (`v9`–`v13`, lifted Stmt Faith to ~93–97%) → `quote → atomicKnowledge → statement` (`v23`–`v25`, `v29`–`v34`, lifted `v3 holdout` Stmt Faith to **98.9%** and `dev` Atomic Faith to **98.7–100%**). **Keep quote → atomic → statement.** | `scope → quote → statement` (if Stage 1 is separated from Stage 2). |
| **Grounding Span Length** | 1–2 adjacent sentences (`v9`, `v11`–`v21`, `v23`–`v34`, **kept** — 100% Grounding across all `v3` runs) vs 1–3 sentences (`v10`, `v22`, **reverted** — caused bloat and lower precision). | — *(settled unless `v3` reveals systematic 3-sentence recall misses)* |
| **Prompt Framing & Budget** | Long negative ban lists ≥560w failed on `v2` holdout. On `v3`: translating `DECOMPOSITION_PRINCIPLES.md` affirmatively + preserving `v25`'s strict literal faithfulness (`v29`, `v31`) lifted `holdout Stmt Faith` to **98.9%** (+8.2%), `Atomic Faith` to **96.6%** (+3.6%), and `Kind Acc` to **81.8%** (+9.5%) while cutting latency (`44.1s` vs `47.2s`). Over-compressing to `534w` (`v32`, **reverted**) cut latency to `37.6s` and hit `88.9%` Kind Acc, but increased `holdout` splits/merges (`F1 0.751`). Relaxing `atomicKnowledge` to `"1–3 independent propositions covering rule+formula or contrast halves"` (`v33`, **reverted**) lifted `holdout Atomic Rec` (`85.5%`) & `Kind Acc` (`87.3%`) but traded off `holdout F1` (`0.756`) and `Stmt Faith` (`93.2%`) — showing single-stage multi-objective interference between decomposition and atomic distillation. | Run 2-stage **Ceiling Analysis** (`stage1` + `stage2-atomic` on fixed `v3` quotes) to test if decoupling Stage 2 breaks the single-stage `F1` vs. `Atomic Rec` tradeoff. |
| **Pipeline Architecture** | 1-stage (`v25` Opus: `46.9s`, `$0.22/concept`, high Atomic Prec) vs 2-stage (`v13`/`v26` Opus + `atomic-v1` Sonnet: `32.8–43.1s`, `$0.16–0.21/concept`, Stage 2 costs only `$0.01` & `3.1s`). | Clean Ceiling Analysis on `v3`: `stage1` vs `stage2-atomic` vs `e2e-atomic`; test `atomic-v2` (contrastive examples + explicit anti-trivia rubric) on fixed `v3` quotes. |
| **Model Tier (Stage 1 & Stage 2)** | Stage 1 always Opus (`claude-opus-5-5`); Stage 2 tested only on Sonnet (`atomic-v1`). | Stage 1 on **Sonnet** (latency/cost vs F1 tradeoff on `v3`); Stage 2 on **Haiku** vs **Sonnet** vs **Opus** under `stage2-atomic`. |
| **Context / Link Inspection** *(`link-context`)* | Pre-fetched upfront context on `v31`: `outbound-s1` (`dev 0.825`, **reverted**), `inbound` (`dev 0.828`, **reverted**), `outbound-s1-tagged` (`dev 0.848`, `holdout 0.755`, **reverted** — record `90.2%` Kind Acc), `outbound-s1-tagged+inbound` (`dev 0.867`, `holdout 0.765`, **reverted** — `98.9%/97.8%` Faith, `42.0s`), `builds-only` (`v35`, `dev 0.772` / `0.818` excl. glitch, **reverted**). Agentic `peek_link` MCP tool: optional (`v36`, `peek=0/18`, **reverted**); mandatory 1-call (`v37`, `Wave` smoke test: `peek=1(5)` fired cleanly, `Wave` F1 `0.73`, but multi-turn Opus MCP jumped cost **4.8× to `$1.05/node`** / `71.4s`). **Takeaway:** outbound/inbound link context did not beat `v31` (`0.793` holdout) on single-stage Opus, and multi-turn Opus tool use is too expensive for marginal F1 gain. | Only revisit if paired with a cheaper critic pass (e.g. Sonnet verifying candidate `core` items against link leads) rather than multi-turn Opus. |
| **Archetype Classification & Skill Routing** *(`archetype-routing`)* | *(unexplored)* Single one-size-fits-all rubric across all Concept types. | Classify the Concept's archetype first (e.g., *Unit / Measure*, *Physical Quantity / Law*, *Process / Mechanism*, *Structure / Construct*, *Formal Framework*) and route to an archetype-specific extraction rubric/skill. |

## Metrics Reference

- **`F1` / `Prec` / `Rec` (Macro):** Mean across Concepts of strict 1-to-1 semantic matching between extracted **Core Knowledge** statements and the Golden Set. `Prec` = fraction of extracted core statements that match a Golden item (penalizes extras and splits); `Rec` = fraction of Golden core items covered (penalizes misses and merges); `F1` = harmonic mean of `Prec` and `Rec`.
- **`Atomic Rec` / `Atomic Prec`:** Evaluated on matched Core Knowledge pairs. `Atomic Rec` = fraction of Golden `mustInclude` **Atomic Knowledge** clauses covered by the candidate's `atomicKnowledge` list; `Atomic Prec` = fraction of candidate `atomicKnowledge` clauses that are load-bearing (not extraneous trivia, dates, constants, or off-topic claims).
- **`Stmt Faith` / `Atomic Faith`:** Audited separately by the Faithfulness Judge against each item's cited `quote`. `Stmt Faith` = fraction of Core `statement`s with zero claims, formulas, or generalizations unsupported by `quote`; `Atomic Faith` = same check on every clause in `atomicKnowledge`.
- **`Kind Acc`:** Fraction of matched Core Knowledge pairs whose `kind` (`identity`, `rule`, `boundary`, `relation`) matches the Golden Set.
- **`Grounding`:** Deterministic verbatim check — fraction of all emitted items (`core` + `extended`) whose `quote` locates character-for-character inside the cited `paragraphId` via `locatePassage`.
- **`Avg Latency` / `Avg Cost`:** Exact per-Concept wall-clock duration and USD cost reported by `@anthropic-ai/claude-agent-sdk` across all extraction stages.
- **`Spl/Mrg/Ext/Mis`:** Total error counts summed across the split: **Splits** (one Golden idea broken across 2+ candidate items), **Merges** (2+ Golden ideas collapsed into 1 candidate item), **True Extra** (unmatched non-core items emitted as `core`), and **True Missed** (Golden core items absent from candidates).

## Required Report Format

Every eval report presented to the user must include:

1. **Golden Set version, contract, design axis, hypothesis & diff:** which `goldenVersion`, `contract`, and **Design Axis** are evaluated, what changed vs. the parent prompt, and why.
2. **Metrics table** comparing the candidate against the current **Champion** on the same `goldenVersion` and `contract` for both `dev` and `holdout` (with `Stmt Faith` and `Atomic Faith` separate, plus exact SDK-reported **Avg Latency** and **Avg Cost** per Concept):

| Golden Set | Contract | Version | Split | F1 | Δ F1 | Prec | Rec | Atomic Rec | Atomic Prec | Stmt Faith | Atomic Faith | Kind Acc | Grounding | Avg Latency | Avg Cost | Spl/Mrg/Ext/Mis |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|

3. **Dev diagnostics:** notable per-Concept gains/regressions, missed/extra Atomic Knowledge, and Grounding Span drift on `dev` (keep `holdout` aggregate-only unless explicitly auditing).
4. **Decision:** `champion`, `kept`, or `reverted` with a one-sentence rationale.
