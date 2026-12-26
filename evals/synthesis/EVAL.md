# S1: Checking a Synthesis Against Every Bound Source

S1 measures the check of a Synthesis: the statement on a Concept Edge that says how two Concept Nodes are connected. The statement is checked against the Bound Sources of both Concept Nodes and the edge's evidence article.

Run it before changing `SYNTHESIS_PROMPT`, `SYNTHESIS_SCHEMA`, `synthesisVerdict`, `synthesisSources`, the source tools, or `JUDGE_MODEL`.

## What is compared

| Variant | Sources | Judge |
|---|---|---|
| `champion` | The primary article of each Concept Node and the evidence article, as before this suite | The Note prompt (`judgeAgainst`): one verdict with passages |
| `all-sources` | Every Bound Source of both Concept Nodes and the evidence article (`synthesisSources`) | The Note prompt |
| `one-call` | As `all-sources` | `judgeSynthesis`: the facts and the link, in one model call. This is what the branch runs |
| `two-call` | As `all-sources` | The same two parts, in two model calls. The second call sees the statement and the checked facts, and no Source |

`all-sources` tells the gain from reading more Sources apart from the gain from judging in two parts.

The two parts are:

1. **Facts.** The facts the statement rests on. Each has a Source Passage that supports it or contradicts it, or it is missing. A fact that the Sources do not state is missing, even when the model knows it.
2. **Link.** Whether the stated link follows from the supported facts. When it does not, the judge names the missing or wrong step.

Code computes the verdict from the two parts (`synthesisVerdict`):

| Verdict | When |
|---|---|
| `incorrect` | A Source contradicts a fact or the link, or gives a different cause, or the supported facts imply the opposite |
| `not_addressed` | Every fact is missing |
| `correct` | Every fact is supported and the link follows |
| `partially_correct` | Anything else: a missing fact, a missing step, a statement that claims too much, or a fact on which Sources disagree |

## Hypothesis

Written before the first live run:

1. `champion` gives the wrong verdict when the support is only in a bound PDF or Web Source (`one-source`, and part of `both-sides`, `contradicted`, and `off-topic`), because it never reads those Sources. The other three variants do not.
2. `one-call` catches more wrong causes between true facts (`wrong-link`) than `all-sources`, because it has to judge the link on its own.
3. `one-call` marks more `removal` cases down than `all-sources`, because it has to give a passage for each fact.
4. `two-call` catches as many broken links as `one-call` and takes longer.
5. On cases with only Wikipedia articles, `one-call` is no worse than `champion`.

What would change the recommendation: if `one-call` marks down sound links that `all-sources` accepts and catches no more broken ones, the Note prompt over every Bound Source is enough. If `two-call` catches broken links that `one-call` misses, the extra call earns its place.

## Files

- `dataset.json`: the versioned cases and marks. `signedOff` is `false` until the user has approved the Golden Set.
- `dataset.ts`: its shape.
- `sources.ts`: fetches the pinned documents once and saves them through the app's own Wikipedia cache, page capture, and PDF upload.
- `variants.ts`: the four variants.
- `score.ts`: scoring, tested by `scripts/eval-synthesis.test.ts`.
- `eval.ts`: the harness. It uses a temporary database (`LG_DB_PATH`) and deletes it.
- `review.ts`, `review.html`: a local server with two pages for a person. See [Human review](#human-review).
- `experiments.jsonl`: the ledger. Append-only, live runs only.
- `cache/` and `runs/`: git-ignored. They hold the documents, each live judgment, and the answers of the review.

## Commands

```bash
npm run eval:synthesis -- --check-marks                # every mark is in exactly one paragraph, 0 model calls
npm run eval:synthesis -- --mock                       # all cases and variants, 0 model calls
npm run eval:synthesis -- --cases shock,eel            # live, billed: chosen cases on every variant
npm run eval:synthesis -- --variant one-call --repeat 3
npm run eval:synthesis -- --from evals/synthesis/runs/<file>.jsonl    # score saved judgments again, judge only what is missing
npm run eval:synthesis -- --log <label> --hypothesis "<text>"         # live, and append the report to the ledger
npm run eval:synthesis:review -- --runs evals/synthesis/runs/<file>.jsonl
```

`--mock` replaces the model with an oracle that reads only the marks in its prompt, or every mark when it has tools. Mock numbers show what each variant lets the judge see. They are not model accuracy, and they are never logged.

## The cases

| Kind | n | What it tests |
|---|---:|---|
| `one-source` | 3 | A sound statement whose support is only in a bound PDF or Web Source |
| `both-sides` | 4 | A sound statement that needs a passage from the Sources of each Concept Node, or from the evidence article |
| `wikipedia-only` | 8 | A sound statement on Concept Nodes with only Wikipedia articles |
| `contradicted` | 8 | A Source contradicts a fact of the statement |
| `wrong-link` | 10 | No Source contradicts a fact, and the link is wrong, overstated, or not in the Sources |
| `unmentioned` | 3 | No Source mentions the statement's facts |
| `off-topic` | 4 | A case from above with 6 or 7 more Bound Sources that do not bear on it |
| `removal` | 4 | A sound statement with the Source for a needed fact taken away |
| `disagree` | 3 | Two Sources disagree on a fact. The verdict is not scored |

The report also has a row for every case whose Sources are all Wikipedia articles, of any kind.

Reasoning is measured with cases whose answer is known from how they were made. `pair` names the sound case and the one thing that was changed: the direction, a concept, "sometimes" to "always", or the cause.

Every statement names its subject, so that a reader who sees only the statement knows what it is about.

### Marks

A mark is a paragraph that settles a fact, with `supports` or `contradicts`. It names the paragraph by a few of its words, because Wikipedia can give one revision new paragraph ids. The run stops when the words are in no paragraph or in more than one. `linkMarks` are paragraphs that state the link or speak against it. `absence` says how a missing fact was checked.

### How the marks were made

The first reader (Claude, in the session that built this suite) wrote the statements, the expected verdicts, and 236 marks. A second reader (Claude Opus 5.6) then marked all 47 cases from the statements and the documents alone. It did not see the first reader's marks, verdicts, or case names. No person has checked the marks yet, so `signedOff` is `false`.

The two readers gave the same verdict on 45 of 47 cases, and the same verdict and link on 44. The differences were settled like this:

- `free-electron-per-atom`: the second reader's `incorrect` was taken. wiki-resistance gives a different cause, the cross-section, and the rule for a different cause decides it.
- `electrons-per-second-sources-disagree`: the second reader called "about 6.28 × 10^18" supported by 6.241 × 10^18. "About" was removed from the statement. Its verdict is not scored.
- `current-direction-sources-disagree`: the same verdict, but the second reader called the link overstated. The case has this as its `doubt`. Its verdict is not scored.

The second reader also found paragraphs that the first had missed, mostly the same fact said again in another place. The first reader read each of them and added them. It also added the missing facts that the second reader had listed for four wrong causes. In `power-line-removed` this moved one fact from missing to supported, with the same verdict. The statement of `slow-electrons` got the current and the wire size that its speed belongs to.

After the pilot, the first reader graded the 14 cited paragraphs that nobody had graded: 9 became marks and 5 went to `rejected`. That reader saw which variant cited them, so these grades are less independent than the rest. The Golden Set now has 403 marks on 117 paragraphs.

### Rules that the user has not confirmed

- "Always", where a Source gives an exception, is `partially_correct`, not `incorrect`.
- A wrong "because" between true facts is `incorrect` when a Source gives a different cause, and `partially_correct` when the Sources say nothing about the cause.
- A fact on which Sources disagree gives `partially_correct`, with both passages. How the app shows this is a separate task.

### Human review

`npm run eval:synthesis:review -- --runs <runs file>` serves two pages on `http://127.0.0.1:4792/` (`--port` picks another port):

- `/judge`: ten statements with their passages, without any fact, stance, expected verdict, or answer of the judge. It comes first. After the tenth answer, "Finish and show the expected verdicts" fixes these answers.
- `/set`: one review for each statement (approve, or ask for a change with the right verdict), and a flag on a single wrong passage. The statements with a `doubt` come first. The ten statements, and every case with the same statement or origin, stay closed until the ten are finished. The pilot's answers stay hidden until then too.

Each answer is saved as it is made to `runs/review/answers-<version>.json`, and `/answers` returns that file. The answers belong to one `dataset.json`: the server does not start with answers to another one. A person's answers change nothing in the dataset by themselves.

## Metrics

- **Verdict right**: equals the expected verdict. `disagree` cases are left out.
- **Facts found**: of the facts that some Source settles, those with a marked paragraph among the cited passages.
- **Facts shown**: those with a marked paragraph in a prompt or a tool result. A fact shown but not found is the judge's miss. A fact not shown is the window's.
- **Facts with the right stance**: a marked paragraph is cited for a fact with the marked stance. Only for variants with two parts.
- **Link read right**: the link's status equals the marked one. Only for variants with two parts.
- **Broken links caught**: of the statements with a wrong or overstated link or a contradicted fact, those judged `incorrect` or `partially_correct`.
- **Sound links marked down**: of the statements expected `correct`, those with any other verdict.
- **Removal cases that dropped**: of the `removal` cases, those not judged `correct`. A case that stays `correct` shows that the judge used its own knowledge.
- **Cited right / wrong / unmarked**: cited paragraphs that are marked, that a reader rejected, or that nobody has graded yet. An unmarked paragraph is not counted as wrong.
- **Avg $ (n)**: leaves out judgments whose exact prompt had already been sent, by another variant or an earlier repeat, because the model reads those from its cache for about a tenth of the price. A learner's check pays the full price. `Total $` is what the run cost.
- **Total s**: wall-clock time for one judgment, with window building and every model call. Nearest-rank p50 and p95.
- **Repeated cases whose verdict changed**: with `--repeat`, the cases that did not get the same verdict every time.
- **Paired differences**: on the same cases, with repeats averaged first, ± the paired standard error. A difference inside 2 SE is inconclusive.

## Pilot, 2026-12-25

Ten cases on every variant, live, on the unsigned Golden Set. This is not a baseline, and `experiments.jsonl` stays empty until the full run. The cases were picked to test each hypothesis, so the scores do not predict the full run.

| Variant | Verdict right | Facts found | Cited right | Total s p50 / p95 | Avg $ (n) |
|---|---:|---:|---:|---:|---:|
| `champion` | 5/9 | 14/24 | 20/22 | 4.5 / 7.8 | 0.159 (10) |
| `all-sources` | 7/9 | 22/24 | 22/24 | 4.6 / 9.7 | 0.231 (6) |
| `one-call` | 9/9 | 24/24 | 27/27 | 8.2 / 15.5 | 0.214 (9) |
| `two-call` | 8/9 | 24/24 | 36/37 | 11.9 / 16.2 | 0.230 (9) |

The verdict of the tenth case, `bolt-charge-sources-disagree`, is not scored. `one-call` and `two-call` answered `partially_correct` and cited both sides. `all-sources` cited both sides and still answered `correct`.

- `one-call` − `champion`, verdict right: 0.444 ± 0.176, n = 9, outside 2 SE.
- `one-call` − `all-sources`, verdict right: 0.222 ± 0.147, n = 9, inconclusive. The two cases that differ both have a wrong cause between true facts. `all-sources` answered `partially_correct` where `incorrect` was expected.
- `one-call` − `all-sources`, total time: 5.0 ± 0.7 s, outside 2 SE. The judge writes more.
- `two-call` caught nothing that `one-call` missed, and took 2.6 ± 0.9 s longer.

**Repeats.** Four cases, three times each, on `one-call` and `two-call`. Three cases got the same verdict every time. `electromagnet-always` changed: `one-call` said `incorrect` once in three, `two-call` twice in three. Its link was read as `overstated` all six times. The verdict changes with where the judge puts the word "always": in the link it gives `partially_correct`, in a fact it gives a contradicted fact and `incorrect`. The prompt has to settle this once the user has confirmed the rule for "always".

**A change made during the pilot.** `judgeSynthesis` read on with tools although a Source already contradicted the link, which doubled the cost of `shock-voltage-cause-many-sources`. It now stops when the verdict is already `incorrect`. That case was judged again for `one-call` and `two-call`, and the table holds the second judgment.

**Not tested by the pilot.** No judgment used a source tool, so reading on with tools has only been tested with a fake model.

## Report format

Every iteration reports the three tables and the paired differences that `eval.ts` prints, with the hypothesis, the dataset version, and the ledger label.
