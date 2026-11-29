---
name: verify-prerequisite-labels
description: Model-check the prerequisite rows (TLA+ model of suggestPrerequisites, labelPrerequisite, DELETE /nodes/:id and settleGraph) so a user's dismiss or flip is never lost to a suggest run, and the shown prerequisite graph stays acyclic. Use before and after any change to server/prerequisite.ts, the prerequisite or node-delete routes in server/index.ts, or the prerequisites table in server/schema.ts.
---

# Verify prerequisite labels

`verification/prerequisites/PrerequisiteLabels.tla` is a TLA+ model of every code path that writes the `prerequisites` table. TLC checks every order in which a suggest run's steps and the user's requests can interleave, within the bounds below. A test only checks the orders someone wrote down.

## The rules

| Invariant | Plain rule | Harm when broken |
|---|---|---|
| `LabelKept` | A pair the user dismissed or flipped keeps its `userLabel` while both nodes exist. | The user's correction is lost, and `npm run prereq:report` counts the pair as correct. |
| `DismissedStaysDismissed` | A dismissed pair keeps `status = 'dismissed'`. | A prerequisite the user removed is shown again. |
| `FlipKept` | A flipped pair keeps the user's direction, with status `confirmed`, `implied`, or `candidate` (when `settleGraph()` broke a cycle at it). | The user's direction is reversed again, or the pair is hidden as `rejected`. |
| `AcyclicWhenIdle` | When no suggest run is in progress, the `confirmed` and `implied` rows have no cycle. | `prerequisiteDepth()` and the practice order in `server/practice.ts` assume a DAG. |
| `ImpliedHasPathWhenIdle` | When no run is in progress, every `implied` row's ends are joined by a path of `confirmed` rows. | The UI hides `implied` rows, so an ordering disappears. |

## Known finding F1 (open at the sync commit)

`DismissedStaysDismissed` and `FlipKept` fail on the current code. The path, from `/statechart` on the model and replayed on the real code by `labelRace.replay.ts`:

1. A suggest run (`schedulePrerequisites()`) confirms "A before B".
2. A's article gets a new revision, so the next run queues the pair in Step 6.
3. While `judgePrerequisite()` for that pair awaits the Claude call, the user presses dismiss (or flip). `labelPrerequisite()` writes the label at once.
4. The judge returns. The `inBatches` callback writes `outcome` with `db.update(prerequisites).set(outcome)` without reading the row again. A dismissed row becomes `confirmed` again. A flipped row becomes `rejected` (verdict independent or mutual), or `confirmed` with a direction the user did not pick.

The cause: the Step 6 queue filter `!r.userLabel` runs once, before the awaits. The proposed fix is to re-read the row after `judgePrerequisite()` returns and skip the write when `userLabel` is set. The model variant `judge_rechecks_label` is that fix, and with it every invariant holds. Do not change product code for F1 unless the user asks.

## When to use

Run the check when a change touches any covered code (table below), or when it adds a new writer of `prerequisites` or a new caller of `suggestPrerequisites()`. To see what touches the covered files since the sync commit:

```sh
git diff --stat 2055334612a167de893545e0264099566de3fbc5 -- server/prerequisite.ts server/index.ts server/schema.ts server/db.ts
```

## Run

```sh
npm run verify:prerequisites                 # anchors, sync, TLC on the code, real-code replay (~40 s)
npm run verify:prerequisites -- --mutants    # also each broken code variant (~60 s total); run it after editing the model
npm run verify:prerequisites -- --changes no_settle_on_delete    # what-if: model variants applied instead of the baseline
```

`--changes` takes a comma-separated list of names from `Changes` in the model. It runs the invariants that hold on the code, which must still pass. Then it runs each F1 invariant on its own and reports it as `finding open` or `finding fixed`, which does not affect the exit code.

It needs [mise](https://mise.jdx.dev). On first run `check.ts` installs Java `temurin-21.0.13+9.0.LTS` and `tla2tools.jar` 1.7.4 (sha256-pinned) through mise. TLC output goes to `verification/prerequisites/out/` (gitignored), one `.out` file per run.

Exit 0 means every result matches its expectation in `check.ts`. A KNOWN FINDING line is expected. Read every line marked UNEXPECTED or MISSING.

Read every TLC result with the `/statechart` skill: give it `PrerequisiteLabels.tla` and a config copied from `out/<run>.cfg` with smaller bounds (for example `Nodes = {n1, n2}`, `MaxRuns = 1`, `MaxUserActs = 1`). It prints each violated invariant's shortest path in plain words, and charts the states when the check passes. Work in a scratch folder outside the repo.

## Bounds and assumptions

- 3 nodes, 2 suggest runs, 3 user requests (dismiss, flip, or delete a node). About 2.5 million distinct states.
- One suggest run at a time. `schedulePrerequisites()` ensures this, and `POST /prerequisites/suggest` is the only caller (anchor). Two server processes on one DB file are not modeled.
- Each action is one synchronous block of Node code between two `await`s. better-sqlite3 calls are synchronous.
- Article text, link counts, domains, revisions and verdicts are nondeterministic choices. The Step 6 queue is any subset of the rows that pass its filter, which also covers `JUDGE_LIMIT`.
- Cycle breaking may pick any lowest-weight row on any cycle. The model assumes `confidence()` stays below 1e6, so a `userLabel` row always outweighs an unlabeled one.
- Flip and dismiss are allowed on any existing row (the API allows this). The UI shows them only on confirmed rows and on the "learned together" (mutual, rejected) rows.
- Not modeled: node creation, `server/practice.ts` reads, edges, and the content of verdicts beyond the row's status and direction. If a node is deleted during `loadFacts()`, the FK check makes Step 5 throw. The model covers that case only up to "the run ends with some Step 5 writes applied and no `settleGraph()`".

## Coverage

| Model action | Code |
|---|---|
| `StartRun` | `schedulePrerequisites()`, `loadFacts()` in `server/prerequisite.ts` |
| `Step5AndQueue`, `Step5Row` | Step 5 loop and Step 6 `queue` in `suggestPrerequisites()` |
| `JudgeWrite` | `inBatches(queue, ...)` callback and `judgePrerequisite()` |
| `EndRun` | `settleGraph()` at the end of `suggestPrerequisites()` |
| `Flip`, `Dismiss` | `labelPrerequisite()`; `PATCH /prerequisites/:id` in `server/index.ts` |
| `DeleteNode` | `DELETE /nodes/:id` in `server/index.ts`; `onDelete: 'cascade'` on `prerequisites` in `server/schema.ts`; `foreign_keys = ON` in `server/db.ts` |
| `Settle`, `BreakCycles`, `Weakest`, `Reduce` | `settleGraph()`, `weight()`, `findCycle()`, `reachable()` |

**Sync commit: `2055334612a167de893545e0264099566de3fbc5`.** The model was last confirmed to describe the covered code at this commit. The same SHA is `SYNC_COMMIT` in `verification/prerequisites/check.ts`. Move both forward only after you have read the covered code at the new commit and confirmed that the model still describes it. Passing `check.ts` alone is not enough.

`check.ts` also checks these anchors: the exact code lines each action mirrors (`ANCHORS`), the count of `db.update/insert/delete(prerequisites)` calls per file (`WRITERS`), and the callers of `suggestPrerequisites()` (`SUGGEST_CALLS`).

## Tell a real bug from a modeling error

When an invariant fails unexpectedly:

1. Get the shortest path with `/statechart`.
2. Map each step to code with the Coverage table. Check that each step is one synchronous block in the code, and that the values the step writes match the `db.update(...).set(...)` in the code.
3. Replay the path on the real code. Copy the pattern in `labelRace.replay.ts`: a scratch `LG_DB_PATH`, seeded `articles` rows instead of Wikipedia, and a stubbed `askAgent` held on a promise. Use it to place a user request between two awaits.
4. If the real code shows the bug, it is a finding. Report it with the path in the code's words, and add it to `FINDINGS` in `check.ts`. Never weaken the invariant. If the real code does not show the bug, the model is wrong. Fix the model and say what was wrong.

## When the code changes on purpose

- **An anchor is MISSING.** The model mirrors that line. Read the new code. Update the model action and the `ANCHORS` entry together. If the change matches a variant in `Changes`, make that behavior the model's default and keep the old behavior as a variant, so `--mutants` can still show the invariant failing.
- **F1 is fixed.** Make the re-read in `JudgeWrite` unconditional. Rename the variant to one that removes the re-read, and move it from `FINDINGS` into `MUTANTS` with `expect: 'fail'`. Update the `JudgeWrite` anchor. The replay tests then pass, and `check.ts` expects them to pass once `FINDINGS` is empty.
- **A new writer of `prerequisites`, or a new await inside a covered block.** Add a model action, or split one at the await. Then add a mutant that shows the new invariant, or the changed one, failing.
- Finally, run `--mutants`, confirm the model against the code, and move the sync commit.

For audits after changes that skipped this check, use `/maintain-formal-verification-skill`.
