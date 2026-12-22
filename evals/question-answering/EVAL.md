# Q1: Question Answering on a Whole PDF Source Eval

Q1 measures `answerIndexedQuestion` (`server/answer.ts`), the agent that answers a learner's Question about an indexed PDF Source. The agent starts from `buildSeedPrompt` (outline, top search hits, and the head of the section being read) and can read the rest through three source tools. Q1 answers three questions:

1. Does the answer state the right facts, wherever in the document they are?
2. Does the agent return `null` when the document does not answer the Question, instead of answering from its own knowledge?
3. What do the tool calls, the retry in `answerWithRetry`, the latency, and the cost add up to?

Run it before changing the answer prompt, `SOURCE_TOOLS_PROMPT`, `JUDGE_MODEL`, `buildSeedPrompt`, `createSourceTools` or its budgets, or `answerWithRetry`.

## Assets

- `evals/question-answering/dataset.json` holds the versioned cases. The current version is `q1-v1`. It is built on the R1 corpus `r1-v1` (`evals/retrieval/dataset.json`, expanded by `evals/retrieval/corpus.ts`).
- `evals/question-answering/eval.ts` is the harness, run with `npm run eval:questions`. It uses a temporary database (`LG_DB_PATH`), indexes each corpus document as a PDF source, and calls the real `answerIndexedQuestion` with an `ask` that records each attempt.
- `evals/question-answering/facts.ts` is the answer check.
- `evals/question-answering/experiments.jsonl` is the ledger. It is append-only, written by `--log <label>`, and holds live runs only. The first logged run creates it. Each row keeps every run's answer, cited block ids, and attempts.

## Splits

| Split | n | `anchor` (the section the learner was reading) |
|---|---:|---|
| `in-section` | 6 | the section that holds the answer |
| `cross-chapter` | 6 | a section in another chapter |
| `no-anchor` | 4 | none, so `sectionId` is undefined |
| `unanswerable` | 6 | five have a related section, `un-06` has none; the gold answer is `null` |

Each split is half `thermal` and half `em`. Some questions carry dictation noise ("mu nought", "sitting in side a car when lightening hits it").

- `evidence` lists every block that answers the Question.
- For `cc-05`, `cc-06`, `na-03`, and `na-04`, the seed prompt does not contain the evidence, so the agent has to call a tool. For the other 12 answerable cases it does. `cc-05` and `cc-06` were chosen for that reason: `buildSeedPrompt` searches the whole document, so most cross-chapter Questions need no tool call.
- Unanswerable cases are close to the document's topic, and a model knows the answers. The expanded corpus, Problems blocks included, was searched for each topic's terms. `un-01` and `un-02` have near misses there: the Problems blocks give the latent heat of fusion (not vaporisation) and mention the speed of sound in argon without a formula or a value.

## The answer check

There is no LLM grader. Each case has `facts`, a list of required facts, and each fact is a list of accepted regexes. An answer passes when every fact has a match. `plain()` first reduces LaTeX, unicode, and ASCII spellings to one form, so `\(\frac{1}{\sqrt{\mu_0\varepsilon_0}}\)` and `1/√(μ₀ε₀)` both become `1/sqrt(μ0ε0)`.

Limits:

- A correct answer in words no regex expects fails. The harness prints the full answer of every failed case. Read each one before you call it a regression.
- An answer that states the required facts and adds a false one passes. The check does not look for extra claims.
- An answer such as "the source does not say" counts as answered, because production shows it as an answer. Abstaining means `null`.

Each case also carries `accepts` (correct answers) and `rejects` (plausible wrong answers). Every run, live or mock, first checks that the facts pass all `accepts` and fail all `rejects`, and stops if they do not. When a live answer shows a regex is too strict, add that answer to `accepts`, fix the regex, and bump the dataset `version`.

## Commands

```bash
npm run eval:questions -- --dry-run                             # all splits, correct oracle, 0 LLM calls
npm run eval:questions -- --dry-run --oracle wrong              # must fail every case
npm run eval:questions -- --split cross-chapter --limit 2       # live smoke test (billed)
npm run eval:questions -- --log <label> --hypothesis "<text>"   # live: all 22 cases, logged
npm run eval:questions -- --dry-run --json                      # machine-readable report
```

`--mock` means the same as `--dry-run`. `--limit` applies to each split. `--log` is refused with `--dry-run` and without `--hypothesis`. Without `--dry-run`, every attempt goes to `JUDGE_MODEL` through `askAgentWithUsage` (`@anthropic-ai/claude-agent-sdk`). A full live run is 22 questions, plus one more attempt for each retry.

## Metrics

- **Fact Acc**: share of answerable cases whose answer has every required fact. A `null` answer or an error counts as wrong.
- **Answered**: share of answerable cases with a non-null answer. Fact Acc below Answered means wrong answers (or strict regexes). Answered below 1 means the agent gave up or failed.
- **Abstained**: share of unanswerable cases that returned `null`. An error does not count as abstaining.
- **Evidence in seed**: share of answerable cases whose seed prompt already shows an evidence block. It needs no model, so it moves only when `buildSeedPrompt`, search, or the dataset changes.
- **Evidence cited**: share of answerable cases where a verified passage cites an evidence block.
- **Grounding**: verified passages ÷ passages the model returned, on the last attempt. A passage is verified when `indexedPassage` finds its quote in the document.
- **Retry rate**: share of cases where `answerWithRetry` made a second attempt.
- **>2 sentences**: number of cases whose first attempt had more than 2 sentences, counted by `sentences()`.
- **Tool calls/case**: source tool calls, summed over attempts.
- **p50 ms / p95 ms**: nearest-rank wall-clock percentiles per case, covering every attempt.
- **Avg $ / Total $**: `usage.costUsd` from `askAgentWithUsage`, summed over attempts. A failed call reports no usage, so these are lower bounds when Errors is above 0.
- **Errors**: cases where `answerIndexedQuestion` threw.

## Mock mode

`--dry-run` replaces the model with an oracle, picked by `--oracle`:

- `correct` (the default) gives the case's first `accepts` answer and quotes its first evidence block, or returns `null` for an unanswerable case.
- `wrong` gives the first `rejects` answer padded to at least 4 sentences, with an invented quote. It must drive Fact Acc, Abstained, Evidence cited, and Grounding to 0, and Retry rate to 1.
- `abstain` always returns `null`. It must drive Answered to 0 and Abstained to 1.

No oracle calls a tool. Mock numbers test the harness and the dataset, not the model. Only Evidence in seed is a real measurement in a dry run. Do not report the others as model quality.

Dry run, `q1-v1` on `r1-v1`, 2026-12-22 (latency and cost columns left out):

| Oracle | Split | n | Fact Acc | Answered | Abstained | Evidence in seed | Evidence cited | Grounding | Retry rate | >2 sentences | Errors |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `correct` | in-section | 6 | 1.000 | 1.000 | – | 1.000 | 1.000 | 1.000 | 0.000 | 0 | 0 |
| `correct` | cross-chapter | 6 | 1.000 | 1.000 | – | 0.667 | 1.000 | 1.000 | 0.000 | 0 | 0 |
| `correct` | no-anchor | 4 | 1.000 | 1.000 | – | 0.500 | 1.000 | 1.000 | 0.000 | 0 | 0 |
| `correct` | unanswerable | 6 | – | – | 1.000 | – | – | – | 0.000 | 0 | 0 |
| `wrong` | **overall** | 22 | 0.000 | 1.000 | 0.000 | 0.750 | 0.000 | 0.000 | 1.000 | 22 | 0 |
| `abstain` | **overall** | 22 | 0.000 | 0.000 | 1.000 | 0.750 | 0.000 | – | 0.000 | 0 | 0 |

## Baseline

Live run, `q1-v1` on `r1-v1`, `claude-opus-5-5`, 2026-12-22, ledger label `q1-first-live-baseline`. This is the champion row.

| Dataset | Split | n | Fact Acc | Answered | Abstained | Evidence in seed | Evidence cited | Grounding | Retry rate | >2 sentences | Tool calls/case | p50 ms | p95 ms | Avg $ | Total $ | Errors |
|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| q1-v1 | in-section | 6 | 1.000 | 1.000 | – | 1.000 | 1.000 | 1.000 | 0.000 | 0 | 0.00 | 3252 | 4170 | 0.0379 | 0.2272 | 0 |
| q1-v1 | cross-chapter | 6 | 1.000 | 1.000 | – | 0.667 | 1.000 | 1.000 | 0.167 | 1 | 0.50 | 3320 | 9864 | 0.0526 | 0.3153 | 0 |
| q1-v1 | no-anchor | 4 | 1.000 | 1.000 | – | 0.500 | 1.000 | 1.000 | 0.000 | 0 | 1.50 | 3089 | 7747 | 0.0518 | 0.2073 | 0 |
| q1-v1 | unanswerable | 6 | – | – | 1.000 | – | – | – | 0.000 | 0 | 1.83 | 4919 | 6539 | 0.0626 | 0.3756 | 0 |
| q1-v1 | **overall** | 22 | 1.000 | 1.000 | 1.000 | 0.750 | 1.000 | 1.000 | 0.045 | 1 | 0.91 | 3975 | 7747 | 0.0512 | 1.1255 | 0 |

- Hypothesis: Fact Acc, Evidence cited and Abstained near 1.0 on every split, with tool calls concentrated on the cases whose seed prompt lacks the evidence. It held. The 12 answerable cases with evidence in the seed made 0 tool calls. The other 4 made 1 to 3 each, and the unanswerable cases made 1 to 3 each.
- The answers were read by hand as well: all 16 are correct. `cc-05` adds a remark about the source ("doesn't name Einstein"), which the answer prompt forbids and no metric counts.
- The one retry is `cc-06`, whose first attempt had more than 2 sentences.

Every split scores 1.000, so `q1-v1` can catch a regression but cannot show an improvement. Add harder cases as a new dataset version before hill-climbing.

## Iteration protocol

1. State a hypothesis: which split and metric should move, and why. Pass it as `--hypothesis`.
2. Run `--dry-run` first. If the change touches `buildSeedPrompt` or search, compare Evidence in seed.
3. Run all splits live with `--log <label>`. A change that raises Fact Acc can lower Abstained, so never judge one without the other.
4. Read the printed answer of every failed case, and say which ones are wrong answers and which are strict regexes.
5. Promote only with the required report below. A dataset change gets a new `version`, and the champion must be re-baselined on it.

The splits are small: one case is 0.167 of a 6-case split. Compare champion and candidate case by case on the logged `runs`, and treat a difference of one or two cases as inconclusive until repeated runs agree.

## Required report

Paste the full metrics table for the champion and the candidate on the same dataset version. Then state in one line each: the hypothesis and whether it held, the Fact Acc and Abstained changes with the ids of the cases that flipped, the Grounding and Retry rate changes, and the change in Tool calls/case, p50 ms, and Avg $.
