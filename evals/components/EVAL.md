# Knowledge Statement Extraction Eval

Evaluates prompt or model changes for `EXTRACT_SYSTEM` (`server/components.ts`) against a versioned, locked multi-domain **Golden Set** before any change is promoted to production. Terminology follows `GLOSSARY.md`.

## Assets

- **Golden Sets (versioned):**
  - `evals/components/golden/v1.json` — archived original 16-Concept Golden Set (10 `dev`, 6 `holdout`).
  - `evals/components/golden/v2.json` — 17-Concept Golden Set (11 `dev` including `Test particle`, 6 `holdout`) with tightened **Core Knowledge** statements and hand-authored `mustInclude` **Atomic Knowledge** clauses.
  - `evals/components/golden/v3.json` — *(planned)* expanded ~36-Concept multi-domain Golden Set (`18 dev`, `18 holdout`) with verified `paragraphId` + `quote` on every Core Knowledge Statement so Stage 2 can run on fixed inputs.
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

1. **Check prior runs** for the active `goldenVersion` and `contract` so you don't repeat reverted strategies:
   ```bash
   npm run eval:hillclimb -- --history --golden v3 --contract <stage1|stage2-atomic|e2e-atomic>
   ```
2. **State a clear hypothesis** before editing: what failure mode you're targeting and what metric should improve without regressing other metrics.
3. **Pass the anti-overfitting lint gate** (≤ 600 words, zero Golden Set or Concept Domain terms; use unrelated-domain examples):
   ```bash
   npm run eval:hillclimb -- --prompt evals/components/prompts/v<N>.txt --golden v3 --lint-only
   ```
4. **Evaluate on `dev`** and log to the ledger (`--log --contract <contract>`).
5. **Evaluate on `holdout`** (per-Concept diffs stay hidden by default; only pass `--show-diffs` for a final audit). Holdout performance is the primary decision criterion for generalization.
6. **Promote only after reporting both `dev` and `holdout` metrics** (including **Avg Latency** and **Avg Cost**) against the current **Champion** on the **same `goldenVersion` and `contract`**. Bump `EXTRACT_MODEL_TAG` in `server/components.ts` when promoting so cached rows auto-refresh.
7. **When updating the Golden Set:** archive the old set (`golden/vN.json`), lock the new set (`golden/v(N+1).json`), and re-baseline the current **Champion** on the new Golden Set before hill-climbing.

## Required Report Format

Every eval report presented to the user must include:

1. **Golden Set version, contract, hypothesis & diff:** which `goldenVersion` and `contract` are evaluated, what changed vs. the parent prompt, and why.
2. **Metrics table** comparing the candidate against the current **Champion** on the same `goldenVersion` and `contract` for both `dev` and `holdout` (with `Stmt Faith` and `Atomic Faith` separate, plus exact SDK-reported **Avg Latency** and **Avg Cost** per Concept):

| Golden Set | Contract | Version | Split | F1 | Δ F1 | Prec | Rec | Atomic Rec | Atomic Prec | Stmt Faith | Atomic Faith | Kind Acc | Grounding | Avg Latency | Avg Cost | Spl/Mrg/Ext/Mis |
|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|

3. **Dev diagnostics:** notable per-Concept gains/regressions, missed/extra Atomic Knowledge, and Grounding Span drift on `dev` (keep `holdout` aggregate-only unless explicitly auditing).
4. **Decision:** `champion`, `kept`, or `reverted` with a one-sentence rationale.
