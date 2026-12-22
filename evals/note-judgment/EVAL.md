# J1: Note Judgment on Long Sources Eval

J1 measures Note Judgment when the source is too long to send whole. It answers two questions:

1. On a Wikipedia article or Web Source over `INLINE_BUDGET_CHARS` (60,000), does the query window (`loadSources(titles, [note])` / `loadWebSource(id, [note])` → `sourceWindow`) judge better than the old 60,000-char head truncation?
2. On a PDF Source, does `judgePdfNote` escalate from Pass 1 (`sectionWindow`) to Pass 2 (MCP source tools) only when the evidence is outside the section, and what do the extra pass's latency and cost add up to?

Run it before changing the judge prompt, `JUDGE_MODEL`, `sourceWindow`, `sectionWindow`, or the Pass 2 escalation rule.

## Assets

- `evals/note-judgment/dataset.json` holds the versioned cases. The current version is `j1-v1`. It is built on the R1 corpus `r1-v1` (`evals/retrieval/dataset.json`, expanded by `evals/retrieval/corpus.ts`).
- `evals/note-judgment/eval.ts` is the harness, run with `npm run eval:judge`. It uses a temporary database (`LG_DB_PATH`). Each corpus document is inserted three times: as a cached `articles` row, as a `web_sources` row `j1-<doc>`, and as an indexed PDF source.
- `evals/note-judgment/experiments.jsonl` is the ledger. It is append-only, written by `--log <label>`, and holds live runs only.

## Splits and variants

| Split | n | Source | Variants |
|---|---:|---|---|
| `wiki-long` | 8 (5 late, 2 early, 1 `not_addressed`) | `thermal` as a Wikipedia article (108,491 chars) | `champion`, `candidate` |
| `web-long` | 8 (same mix) | `em` as a Web Source (87,454 chars) | `champion`, `candidate` |
| `pdf-in-section` | 8, `expectEscalation: false` | indexed PDF, `anchor` = the section the learner was reading | `two-pass` |
| `pdf-cross-chapter` | 6, `expectEscalation: true` | indexed PDF, evidence in another chapter | `two-pass` |

- `champion` is the 60,000-char head truncation (`loadSources(titles)` with no query). Before P2, production sent Web Sources uncapped. The champion row stands for the capped head, which is what `loadWebSource` now returns without a query.
- `candidate` is the query window (`[statement]` as the query).
- `two-pass` is `judgePdfNote` unchanged.
- A case is **late** when its evidence block ends past 60,000 chars, so head truncation cannot show it.

## Commands

```bash
npm run eval:judge -- --dry-run                                  # all splits, mock judge, 0 LLM calls
npm run eval:judge -- --split wiki-long --variant candidate      # live: one split, one variant (billed)
npm run eval:judge -- --split wiki-long,web-long --log <label>   # live: champion and candidate, paired, logged
npm run eval:judge -- --split pdf-cross-chapter --limit 2        # live smoke test
npm run eval:judge -- --dry-run --json                           # machine-readable report
```

`--mock` means the same as `--dry-run`. Without either flag, every judgment goes to `JUDGE_MODEL` through `askAgentWithUsage` (`@anthropic-ai/claude-agent-sdk`). A full live run is 16 + 16 + 8 + 6 = 46 judgments, and the 6 cross-chapter cases each make 2 calls.

## Metrics

- **Verdict Acc**: verdict equals the gold verdict.
- **Evidence in window**: an evidence block is in the Source shown in Pass 1. Counted on addressed cases only.
- **Evidence cited**: a verified `sourcePassage` cites an evidence block. Counted on addressed cases only.
- **Grounding**: verified passages ÷ passages the model returned. A passage is verified when `locatePassage` finds its quote in its block.
- **Esc rate**: share of PDF cases that ran Pass 2.
- **Esc appropriate**: share of PDF cases where escalation matched `expectEscalation`.
- **Acc Pass 1 / Acc Pass 2**: verdict accuracy on PDF cases that stopped after Pass 1 or escalated to Pass 2.
- **p50 ms / p95 ms**: nearest-rank wall-clock percentiles per case, covering window building and every call.
- **Avg $ / Total $**: `usage.costUsd` from `askAgentWithUsage`, summed per case.
- **Calls/case**: agent calls per case. It is 1 for a Pass 1 stop and 2 for an escalation.
- **Δ Verdict Acc (paired)**: candidate − champion on the same cases, ± the paired standard error. A delta inside 2 SE is inconclusive.

## Mock mode

`--dry-run` replaces the model with an oracle. In Pass 1 the oracle answers correctly only when the prompt shows an evidence block (`[<blockId>] `). In Pass 2 it always answers correctly, because the tools can reach any block. Mock numbers therefore measure what the window and the escalation rule allow the judge to see. They are not model accuracy, and Pass 2 accuracy is 1.0 by construction. Do not log mock rows.

Dry run, `j1-v1` on `r1-v1`, 2026-12-21:

| Dataset | Split | Variant | n | late | Verdict Acc | Evidence in window | Evidence cited | Grounding | Esc rate | Esc appropriate | Acc Pass 1 | Acc Pass 2 | Calls/case | Errors |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| j1-v1 | wiki-long | champion | 8 | 5 | 0.375 | 0.286 | 0.286 | 1.000 | – | – | – | – | 1.00 | 0 |
| j1-v1 | wiki-long | candidate | 8 | 5 | 1.000 | 1.000 | 1.000 | 1.000 | – | – | – | – | 1.00 | 0 |
| j1-v1 | web-long | champion | 8 | 5 | 0.375 | 0.286 | 0.286 | 1.000 | – | – | – | – | 1.00 | 0 |
| j1-v1 | web-long | candidate | 8 | 5 | 1.000 | 1.000 | 1.000 | 1.000 | – | – | – | – | 1.00 | 0 |
| j1-v1 | pdf-in-section | two-pass | 8 | 2 | 1.000 | 1.000 | 1.000 | 1.000 | 0.000 | 1.000 | 1.000 | – | 1.00 | 0 |
| j1-v1 | pdf-cross-chapter | two-pass | 6 | 2 | 1.000 | 0.000 | 1.000 | 1.000 | 1.000 | 1.000 | – | 1.000 | 2.00 | 0 |

Paired Δ Verdict Acc (candidate − champion) is 0.625 ± 0.183 on both `wiki-long` and `web-long`. That is outside 2 SE. The query window reaches all 7 addressed evidence blocks. Head truncation reaches the 2 early ones.

## Live baseline (`j1-v1`, `claude-opus-5-5`, 2026-12-22)

Ledger label `j1-first-live-baseline`. Hypothesis, taken from the dry run above: the query window raises verdict accuracy on the late cases, because head truncation never shows the judge their evidence, and `judgePdfNote` escalates only on `pdf-cross-chapter`.

| Dataset | Split | Variant | n | late | Verdict Acc | Evidence in window | Evidence cited | Grounding | Esc rate | Esc appropriate | Acc Pass 1 | Acc Pass 2 | p50 ms | p95 ms | Avg $ | Total $ | Calls/case | Errors |
|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| j1-v1 | wiki-long | champion | 8 | 5 | 0.375 | 0.286 | 0.286 | 1.000 | – | – | – | – | 3309 | 4691 | 0.2258 | 1.8061 | 1.00 | 0 |
| j1-v1 | wiki-long | candidate | 8 | 5 | 1.000 | 1.000 | 1.000 | 1.000 | – | – | – | – | 2906 | 3857 | 0.0821 | 0.6570 | 1.00 | 0 |
| j1-v1 | web-long | champion | 8 | 5 | 0.375 | 0.286 | 0.286 | 1.000 | – | – | – | – | 3636 | 4688 | 0.2401 | 1.9209 | 1.00 | 0 |
| j1-v1 | web-long | candidate | 8 | 5 | 1.000 | 1.000 | 1.000 | 1.000 | – | – | – | – | 2895 | 3540 | 0.0693 | 0.5544 | 1.00 | 0 |
| j1-v1 | pdf-in-section | two-pass | 8 | 2 | 1.000 | 1.000 | 1.000 | 1.000 | 0.000 | 1.000 | 1.000 | – | 2894 | 4074 | 0.0674 | 0.5396 | 1.00 | 0 |
| j1-v1 | pdf-cross-chapter | two-pass | 6 | 2 | 1.000 | 0.000 | 1.000 | 1.000 | 1.000 | 1.000 | – | 1.000 | 6246 | 9290 | 0.0791 | 0.4744 | 2.00 | 0 |

| Split | Δ Verdict Acc (candidate − champion) ± SE, paired | n | outside 2 SE |
|---|---:|---:|---|
| wiki-long | 0.625 ± 0.183 | 8 | yes |
| web-long | 0.625 ± 0.183 | 8 | yes |

- Verdict accuracy rises by 0.625 on both long-source splits, outside 2 SE. The query window is the champion from here on.
- Esc appropriate is 1.000 on both PDF splits. There is no earlier value to compare with.
- p50 latency changes by −403 ms (`wiki-long`) and −741 ms (`web-long`). Avg $ changes by −0.1437 and −0.1708 per case.

Every split of the new code scores 1.000, so `j1-v1` can catch a regression but cannot show an improvement. Add harder cases as a new dataset version before hill-climbing. Costs from runs before `strictMcpConfig` was set in `askAgentWithUsage` are not comparable: those calls could also carry the account's claude.ai connector tools.

## Iteration protocol

1. State a hypothesis: which split and metric should move, and why.
2. Check `--dry-run` first. A window or escalation change that lowers mock Evidence in window or Esc appropriate will lower live accuracy too.
3. Run live on the affected splits with `--log <label>`. Run champion and candidate in the same session so the paired Δ compares the same cases on the same day.
4. Promote only with the required report below. A dataset change gets a new `version`, and the champion must be re-baselined on it.

## Required report

For every split you ran, paste the full metrics table for the champion and the candidate on the same dataset version, then the paired Δ table. Then state in one line each: the accuracy delta and whether it is outside 2 SE, the change in Esc appropriate, and the p50 latency and Avg $ change.
