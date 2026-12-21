# R1: Source Block Retrieval Eval

R1 measures how well `searchBlocks` (`server/sourceIndex/query.ts`, FTS5 porter + bm25 + RRF) finds the block that answers a query inside one long source. It makes 0 LLM calls. Run it before changing `SEARCH_TEXT_VERSION`, the tokenizer, query rewriting, the ranking, or before adding trigram or embedding retrieval (`docs/plans/indexing-strategy.md` §8).

## Assets

- `evals/retrieval/dataset.json` is the versioned corpus and case set. The current version is `r1-v1`, and the corpus seed is `20261221`. Never edit a version in place: copy it to a new `version` and re-baseline.
- `evals/retrieval/corpus.ts` expands `dataset.json` into documents. Each chapter gets an intro block, hand-written sections, and a `Problems` subsection. The `Problems` subsection holds template blocks (role `body`) filled by a seeded PRNG, so both documents run past 60,000 chars and chapter 4 starts after `INLINE_BUDGET_CHARS`. J1 reuses this module.
- `evals/retrieval/eval.ts` is the harness, run with `npm run eval:retrieval`.
- `evals/retrieval/experiments.jsonl` is the ledger. It is append-only and written by `--log <label>`.

Corpus `r1-v1`:

| Doc | Chars | Blocks | Chapter 4 starts at |
|---|---:|---:|---:|
| `thermal` (thermodynamics, Greek symbols, CO₂) | 108,491 | 475 | 82,560 |
| `em` (electromagnetism, vector formulas) | 87,454 | 475 | 65,097 |

Each document is indexed as its own source, and each case searches only its own document. That matches how `sourceWindow` and the MCP `search_source` tool call `searchBlocks`.

## Cases

There are 60 cases: 10 for each pair of split (`dev`, `holdout`) and stratum.

- `lexical`: the query shares content words with the gold block.
- `paraphrase`: the query states the idea in different words, for example "temperature at which molecular motion is minimal" for absolute zero.
- `symbolic`: the query is a formula, a Greek letter, a subscript (CO₂), or a unit.

Some cases carry `form: 'partial-word'` or `form: 'formula'`. The §8 trigram trigger counts misses on those cases.

## Commands

```bash
npm run eval:retrieval                          # both splits, latency median of 5 runs per query
npm run eval:retrieval -- --split dev --show-misses   # per-miss top hits (dev only; holdout misses stay hidden)
npm run eval:retrieval -- --json                # machine-readable report
npm run eval:retrieval -- --log <label>         # append the report to experiments.jsonl
```

## Metrics

- **Recall@8** and **Recall@20**: the fraction of gold blocks found in the top 8 or top 20 `searchBlocks` hits. `sourceWindow` keeps up to 30 hits plus ±1 neighbours, so Recall@20 is the number that decides whether the judge sees the evidence.
- **MRR**: mean reciprocal rank of the first gold block, scored 0 when no gold block is in the top 20.
- **p50 ms / p95 ms**: nearest-rank percentiles over cases. Each case's latency is the median of `--repeat` runs.

## §8 triggers

Base the decision on `holdout`. `dev` is used to diagnose misses.

1. Embeddings condition 1: paraphrase Recall@20 < 0.85. Embeddings ship only when condition 2 also holds (the ONNX bake-off in §8). R1 does not run that bake-off.
2. Trigram: more than 10% of Recall@20 misses are `partial-word` or `formula` cases.

## Baseline (`r1-v1`, `SEARCH_TEXT_VERSION` 1, 2026-12-21)

| Dataset | Split | Stratum | n | Recall@8 | Recall@20 | MRR | p50 ms | p95 ms |
|---|---|---|---:|---:|---:|---:|---:|---:|
| r1-v1 | dev | lexical | 10 | 1.000 | 1.000 | 1.000 | 0.22 | 0.53 |
| r1-v1 | dev | paraphrase | 10 | 0.800 | 0.800 | 0.587 | 0.52 | 0.74 |
| r1-v1 | dev | symbolic | 10 | 0.900 | 0.900 | 0.800 | 0.21 | 0.48 |
| r1-v1 | dev | **overall** | 30 | 0.900 | 0.900 | 0.796 | 0.30 | 0.64 |
| r1-v1 | holdout | lexical | 10 | 1.000 | 1.000 | 1.000 | 0.23 | 0.41 |
| r1-v1 | holdout | paraphrase | 10 | 0.800 | 0.800 | 0.683 | 0.50 | 0.59 |
| r1-v1 | holdout | symbolic | 10 | 1.000 | 1.000 | 0.867 | 0.17 | 0.26 |
| r1-v1 | holdout | **overall** | 30 | 0.933 | 0.933 | 0.850 | 0.26 | 0.57 |

| Split | paraphrase Recall@20 | < 0.85 | misses @20 | partial-word/formula misses | share | > 10% (trigram) |
|---|---:|---|---:|---:|---:|---|
| dev | 0.800 | TRIPPED | 3 | 1 | 33% | TRIPPED |
| holdout | 0.800 | TRIPPED | 2 | 0 | 0% | no |

How to read the baseline:

- Recall@8 equals Recall@20 in every row. Every miss falls outside the top 20, so a larger `limit` alone will not fix these misses.
- With n = 10, the standard error of paraphrase Recall@20 is about 0.13. Holdout scored 0.80 against the 0.85 trigger, a gap of less than one SE. Embeddings condition 1 is tripped on paper but is not decided. Add paraphrase cases (a new version) before acting on it.
- The holdout trigram trigger is not tripped. The single dev form miss is `em-sym-03` (`q(E + v × B)`, gold `em-2-1-a`). The top hits are the problem blocks `em-2-p1`, `em-2-p4`, and `em-2-p7`.
- The dev paraphrase misses are `thermal-par-01` (thermometer; gold `th-1-1-a`, top hit `th-1-intro`) and `thermal-par-03` (free expansion; gold `th-2-1-c`, top hit `th-1-3-b`).
- Latency is measured on one source of 475 blocks. It does not show cross-source scaling.

## Iteration protocol

1. State a hypothesis: which miss class you are targeting and which metric should move.
2. Run `--split dev --show-misses`, change the code, and rerun on dev.
3. Run on both splits and log with `--log <label>`. The holdout row decides.
4. If the change alters indexed text, bump `SEARCH_TEXT_VERSION`. Compare only rows on the same dataset version.

## Required report

Paste the full metrics table and the §8 trigger table for the champion and the candidate on the same dataset version. Then add one line per stratum giving the Recall@20 delta, and say whether each trigger changed state.
