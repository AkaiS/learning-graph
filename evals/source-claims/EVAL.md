# Knowledge Statement Extraction Eval

Evaluates prompt or model changes for `EXTRACT_SYSTEM` (`server/components.ts`) against a versioned, locked multi-domain **Golden Set** before any change is promoted to production. Terminology follows `GLOSSARY.md`; conceptual rules for both Golden Set curation and extraction prompts follow `docs/DECOMPOSITION_PRINCIPLES.md`.

## Assets

- **Golden Sets (versioned, collaboratively evolved as domain understanding deepens — never silently mutate a locked version):**
  - `evals/source-claims/golden/v1.json` — archived original 16-Concept Golden Set (10 `dev`, 6 `holdout`).
  - `evals/source-claims/golden/v2.json` — 17-Concept Golden Set (11 `dev` including `Test particle`, 6 `holdout`) with tightened **Core Knowledge** statements and hand-authored `mustInclude` **Atomic Knowledge** clauses.
  - `evals/source-claims/golden/v3.json` — archived 36-Concept Golden Set (`18 dev`, `18 holdout`).
  - `evals/source-claims/golden/v4.json` — locked 36-Concept domain-neutral Golden Set (`18 dev`, `18 holdout`; `domain: null` on all 36, 154 Core items, 246 crisp Atomic Knowledge clauses): fixes §8 span-faithfulness drift in legacy `v2` concepts, standardizes SI units across all physical quantities (including `Momentum`), re-anchors `[Main article: Y]` pulls to Lead passages, removes §2 subtype taxonomies and §4 invalid boundaries, and strips `<style>` CSS artifacts.
- **Prompt versions:** `evals/source-claims/prompts/v*.txt` and `atomic-v*.txt` (monotonically versioned; never overwrite prior prompts).
- **Experiment ledger:** `evals/source-claims/experiments.jsonl` (append-only; records both `goldenVersion` and `contract` on every row so runs are never compared across different Golden Set versions or incompatible contracts).
- **Harness:** `evals/source-claims/hillclimb.ts` (`npm run eval:hillclimb`).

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
   npm run eval:hillclimb -- --prompt evals/source-claims/prompts/v<N>.txt --golden v3 --lint-only
   ```
4. **Evaluate on `dev`** and log to the ledger (`--log --contract <contract>`).
5. **Evaluate on `holdout`** (per-Concept diffs stay hidden by default; only pass `--show-diffs` for a final audit). Holdout performance is the primary decision criterion for generalization.
6. **Close the loop:** mark every completed run as `champion`, `kept`, `reverted`, or `inconclusive` (never leave completed experiments as `pending`/`candidate`). Use `inconclusive` when the harness prints `INSIDE 2 SE` for `Δ F1 vs champion` and no other metric decides the run (see **Noise Floor** below); an `inconclusive` run does not close its Design Axis and update the **Solution Space Map** below with what was learned.
7. **Promote only after reporting both `dev` and `holdout` metrics** (including **Avg Latency** and **Avg Cost**) against the current **Champion** on the **same `goldenVersion` and `contract`**. Before promoting, run the candidate **and** the Champion with `--runs 3` in the same session and decide on the paired `Δ F1 ± SE` between those two rows — never on a Champion number logged on an earlier day. Bump `EXTRACT_MODEL_TAG` in `server/components.ts` when promoting so cached rows auto-refresh.
8. **When updating the Golden Set:** archive the old set (`golden/vN.json`), lock the new set (`golden/v(N+1).json`), and re-baseline the current **Champion** on the new Golden Set before hill-climbing.

## Solution Space Map

Maintain this map as a living record of the orthogonal design axes we have traversed vs. left unexplored. Every iteration should either open an unexplored cell or run a deliberate, non-redundant follow-up on a promising axis—never reactive local patching on an already-exhausted knob.

| Design Axis | Explored & Verdict | Unexplored / Next to Test on `v3` |
|---|---|---|
| **Scope & Count Guidance** *(how many `core` items)* | `v2` (`3–5` + `>4` prune vs `3–6` + `>5` prune) clustered at 5 on `v3`. On `v3`: upward anchors (`6–7` in `v28` → `dev` Prec `0.674`, `ext=32`, **reverted**; `4–5/up to 6` in `v30` → `holdout` Prec `0.658`, `ext=30`, **reverted**) inflated narrow/standard Concepts. Explicit `>4` self-audit (`v34` → `dev` `0.880`, `holdout` `0.739`, **reverted**) acted as a hard cap at `4` on holdout (`14/18` emitted `4`, `Rec 0.757`, `merges=7`). **Winner:** downward minimalist anchor (`2–3` narrow / `3–4` standard / `5+` only if irreducible, `v31`) broke clustering at `5` and beat `v25` on both `dev` (`0.837`) & `holdout` (`0.793`, **champion**). | Settled for single-stage Opus (`v31`); revisit only if testing `stage1` in isolation or a different model tier. |
| **JSON Field / Generation Order** | Statement-first (`v3`–`v8`) → `quote → statement` (`v9`–`v13`, lifted Stmt Faith to ~93–97%) → `quote → atomicKnowledge → statement` (`v23`–`v25`, `v29`–`v34`, lifted `v3 holdout` Stmt Faith to **98.9%** and `dev` Atomic Faith to **98.7–100%**). **Keep quote → atomic → statement.** | `scope → quote → statement` (if Stage 1 is separated from Stage 2). |
| **Grounding Span Length** | 1–2 adjacent sentences (`v9`, `v11`–`v21`, `v23`–`v34`, **kept** — 100% Grounding across all `v3` runs) vs 1–3 sentences (`v10`, `v22`, **reverted** — caused bloat and lower precision). | — *(settled unless `v3` reveals systematic 3-sentence recall misses)* |
| **Prompt Framing & Budget** | Long negative ban lists ≥560w failed on `v2` holdout. On `v3`: translating `DECOMPOSITION_PRINCIPLES.md` affirmatively + preserving `v25`'s strict literal faithfulness (`v29`, `v31`) lifted `holdout Stmt Faith` to **98.9%** (+8.2%), `Atomic Faith` to **96.6%** (+3.6%), and `Kind Acc` to **81.8%** (+9.5%) while cutting latency (`44.1s` vs `47.2s`). Over-compressing to `534w` (`v32`, **reverted**) cut latency to `37.6s` and hit `88.9%` Kind Acc, but increased `holdout` splits/merges (`F1 0.751`). Relaxing `atomicKnowledge` (`v33`, **reverted**) lifted `holdout Atomic Rec` (`85.5%`) & `Kind Acc` (`87.3%`) but traded off `holdout F1` (`0.756`). General C1–C4 pass/fail rubric (`v39`, `532w`, **reverted**) beat `v31` on `dev` (`0.839`) and cut latency/cost -24%/-15% (`33.6s` / `$0.185`, `97.7%` Faith, `85.7%` Kind Acc), but `holdout` F1 was `0.761` (`merges=7, ext=21`). | Run 2-stage **Ceiling Analysis** (`stage1` + `stage2-atomic` on fixed `v3` quotes) or Oracle single-archetype smoke test. |
| **Pipeline Architecture** | **v3 3-Stage Split (`1A Recall → 1B Precision Critic → 2 Atomic`) breakthrough:** Stage 1A (`v41-1a` Opus, cohesive bounded recall) hits **`0.936` dev / `0.973` holdout Recall** (only **1 miss** on holdout, `100%` Grounding, `25.6s / $0.157`). **Champion `v41-c2-sonnet+a2`** (`1A Opus → 1B Sonnet critic-v2 → 2 Sonnet`, full contrastive pool) recorded a single-run **`v3 holdout` F1 of `0.807` (`+0.014` vs `v31`'s single-run `0.793`; neither number replicated on 2026-11-27 — both pipelines averaged `0.745` over 3 runs, see **Noise Floor**)** with `0.817` Prec (`ext: 19→11`), `91.4%` AtomRec (`+10.1%`), `-16%` latency (`36.9s`), and `-11%` cost (`$0.196`). **Critic ablations (`c1`–`c8`) proved 3 durable laws:** (1) full contrastive pool (`core`+`extended` without `initial_tier`/`why`) beats `--critic-core-only` (`0.807` vs `0.765` holdout; removing `extended` stripped the contrastive baseline and dropped holdout Rec `0.813→0.750`); (2) default-extended + downward `2–3`/`3–5` anchor beats looser (`c3`/`c4`, `ext=31–32`) and tighter `3–4` (`c6`, `Prec 0.923` but `Rec 0.797–0.845`); (3) adding `--critic-section` (`section:` + `[Main article]` hatnotes, ~5 tok/item) lifted Opus Critic (`v41-c8-opus-sec+a2`) to **`0.893` dev F1** (all-time record, 9/18 perfect `1.00`) and **`0.796` holdout F1 (`+0.022` over `c2-opus`, `0.845` 36-concept avg, `100%` holdout StmtFaith, `91.5%` AtomRec)**, while Lead-protection wording made Sonnet keep Lead extras (`0.832`). | Demotion-only `--critic-section` on Sonnet (use `[Main article]`/deep subsection as demotion signal without Lead-protection bias), candidate-referenced link leads in Stage 1B, and/or promoting `v41-c2-sonnet+a2` (or `v41-c8-opus-sec+a2`) to `server/components.ts`. |
| **Model Tier (Stage 1 & Stage 2)** | Stage 1 always Opus (`claude-opus-5-5`); Stage 2 Sonnet (`atomic-v2`) hits `95.3%` Atomic Rec/Prec in `2.6s` / `$0.009`. | Stage 1 on **Sonnet** (latency/cost vs F1 tradeoff on `v3`); Stage 2 on **Haiku** vs **Sonnet** under `stage2-atomic`. |
| **Context / Link Inspection** *(`link-context`)* | **Exhaustively tested & settled for single-stage Opus (all reverted vs `v31` `0.793` holdout):** `outbound-s1` (`dev 0.825`), `inbound` (`dev 0.828`), `outbound-s1-tagged` (`dev 0.848`, `holdout 0.755`), `outbound-s1-tagged+inbound` (`dev 0.867`, `holdout 0.765`), `builds-only` (`v35`, `dev 0.772`), `agentic-peek` (`v36` `peek=0/18`, `v37` `peek=1(5)` at `$1.05/node`), `v38-ctx1` (explicit 2-line instructions: `dev 0.844`, `holdout 0.756`), `v38-ctx2` (denoised cap 10+4: `dev 0.791`), `v38-ctx3` (grouped 20+6: `dev 0.822`). **Takeaway:** Opus already knows common link definitions; injecting extra external link text into the single-stage extraction turn consistently lost `-0.028` to `-0.038` `holdout` F1 via context interference. | Closed for single-stage Opus. Only revisit inside a dedicated **Stage 1B Critic** that inspects just the 2–3 links inside the 5–8 candidate core statements. |
| **Archetype Classification & Skill Routing** *(`archetype-routing`)* | **Oracle smoke test (`v40-arch-field.txt`, 482w)** on 5 Physical Quantity/Field/Wave `dev` Concepts (`Wave`, `Electric field`, `Electric potential`, `Electric current`, `Force`): `0.811` F1 vs `v31`'s `0.808` (+0.003 tie, `77.8%` AtomRec, `87.5%` Kind Acc). Not a clear win — paused before building a Haiku classifier. | Revisit only if Stage 1B Critic reveals systematic archetype-specific failure modes. |

## Noise Floor

The **noise floor** is the spread of macro `F1` across repeated runs of one unchanged pipeline on one split. `--runs N` prints it (per-run macro F1, SD, range) and `--log` writes it to the ledger as `runF1s` / `noiseFloorSd`. Every run also prints `Δ F1 vs champion` as the mean per-Concept difference ± its standard error against the `champion` ledger row with the most runs for the same `goldenVersion`, `contract`, and split (`championVersion`, `deltaF1VsChampion`, `deltaF1Se` in the ledger).

Measured 2026-11-27 on `v3` / `e2e-atomic`, 3 runs × 18 Concepts each:

| Pipeline | Split | Stage 1A | Macro F1 per run | Mean | SD | Range |
|---|---|---|---|---:|---:|---:|
| `v41-c2-sonnet+a2` | `dev` | regenerated each run | 0.867, 0.854, 0.826 | 0.849 | 0.021 | 0.041 |
| `v41-c2-sonnet+a2` | `dev` | fixed (`--from-stage1a`) | 0.845, 0.812, 0.855 | 0.837 | 0.022 | 0.043 |
| `v41-c2-sonnet+a2` | `holdout` | regenerated each run | 0.748, 0.737, 0.746 | 0.744 | 0.006 | 0.011 |
| `v41-c2-sonnet+a2` | `holdout` | fixed (`--from-stage1a`) | 0.744, 0.745, 0.753 | 0.747 | 0.005 | 0.009 |
| `v31` | `holdout` | n/a (1-stage) | 0.754, 0.737, 0.746 | 0.745 | 0.009 | 0.017 |

What these runs established:

- **Single-run differences under ~0.04 F1 are not evidence.** Two runs of the same pipeline on `dev` differed by up to 0.043. Fixing Stage 1A with `--from-stage1a` did not shrink the spread, so Critic comparisons on a cached Stage 1A are as noisy as end-to-end ones.
- **Ledger rows from different days are not comparable.** The single-run `holdout` rows logged on 2026-11-26 were `0.807` for `v41-c2-sonnet+a2` and `0.793` for `v31`; all nine `holdout` runs on 2026-11-27 scored `0.737`–`0.754` (paired drop `−0.063 ± 0.025` and `−0.048 ± 0.019`). The Golden Set, prompts, and Critic input format were unchanged; the cause is not identified (the extraction and judge models are the remaining suspects). Always rerun the Champion in the same session as the candidate.
- **`v41-c2-sonnet+a2` vs `v31` on `holdout` F1 is `inconclusive`:** `−0.002 ± 0.032` on the 3-run rows. The promotion rests on the other metrics from the same rows: Atomic Rec `88.8%` vs `81.8%`, Stmt Faith `98.3%` vs `95.7%`, `42.4s` vs `50.2s`, `$0.239` vs `$0.264`; `v31` is ahead on Atomic Prec (`93.9%` vs `85.2%`).

Re-measure the noise floor whenever the Champion, the Golden Set version, or a judge changes.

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

| Golden Set | Contract | Version | Split | Runs | F1 | Δ F1 ± SE (paired) | Prec | Rec | Atomic Rec | Atomic Prec | Stmt Faith | Atomic Faith | Kind Acc | Grounding | Avg Latency | Avg Cost | Spl/Mrg/Ext/Mis |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|

3. **Dev diagnostics:** notable per-Concept gains/regressions, missed/extra Atomic Knowledge, and Grounding Span drift on `dev` (keep `holdout` aggregate-only unless explicitly auditing).
4. **Decision:** `champion`, `kept`, `reverted`, or `inconclusive` with a one-sentence rationale. State whether `Δ F1` is inside or outside 2 SE and whether the Champion row was run in the same session.
