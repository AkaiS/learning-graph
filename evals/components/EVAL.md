# Concept Components Extraction Eval

Evaluates prompt or model changes for `EXTRACT_SYSTEM` (`server/components.ts`) against a locked 16-node multi-domain golden set before any change is promoted to production.

## Assets

- **Golden set:** `evals/components/golden.json` — 10 `dev` nodes + 6 `holdout` nodes across Physics/E&M, Anatomy, and Digital Electronics/CS.
- **Prompt versions:** `evals/components/prompts/v*.txt`
- **Experiment ledger:** `evals/components/experiments.jsonl` (append-only; always check before iterating so reverted strategies are not repeated)
- **Harness:** `evals/components/hillclimb.ts` (`npm run eval:hillclimb`)

## Iteration Protocol

1. **Check prior runs** so you don't repeat reverted strategies:
   ```bash
   npm run eval:hillclimb -- --history
   ```
2. **State a clear hypothesis** before editing: what failure mode you're targeting and what metric/behavior should improve without regressing F1.
3. **Pass the anti-overfitting lint gate** (≤ 600 words, zero eval-set or domain terms; use unrelated-domain examples):
   ```bash
   npm run eval:hillclimb -- --prompt evals/components/prompts/v<N>.txt --lint-only
   ```
4. **Evaluate on `dev`** and log to the ledger:
   ```bash
   npm run eval:hillclimb -- --prompt evals/components/prompts/v<N>.txt --split dev --log \
     --version v<N> --parent v<prev> --strategy <slug> --hypothesis "<why>" --decision <kept|reverted>
   ```
5. **Evaluate on `holdout`** (per-node diffs stay hidden by default; only pass `--show-diffs` for a final audit):
   ```bash
   npm run eval:hillclimb -- --prompt evals/components/prompts/v<N>.txt --split holdout --log \
     --version v<N> --parent v<prev> --strategy <slug> --hypothesis "<why>" --decision <kept|reverted>
   ```
6. **Promote only after reporting both `dev` and `holdout` metrics** against the current champion and confirming no unacceptable regression. Bump `EXTRACT_MODEL_TAG` in `server/components.ts` when promoting so cached rows auto-refresh.

## Required Report Format

Every eval report presented to the user must include:

1. **Hypothesis & diff:** what changed vs. the parent prompt and why.
2. **Metrics table** comparing the candidate against the current champion on both `dev` and `holdout`:

| Version | Split | F1 | Δ F1 | Precision | Recall | Kind Acc | Grounding | Splits | Merges | True Extra | True Missed |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|

3. **Dev diagnostics:** notable per-node gains/regressions on `dev` (keep `holdout` aggregate-only unless explicitly auditing).
4. **Decision:** `kept` or `reverted` with a one-sentence rationale.
