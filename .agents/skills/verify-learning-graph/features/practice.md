# Practice

A node that has a note and is Marked Understood appears in the bottom `Practice` tab under `Ready for a challenge`. The user answers a challenge from memory, Claude grades it against the node's Wikipedia article, and the node's Mastery Stage moves. A ts-fsrs FSRS-7 card on the node's `mastery` row (`server/mastery.ts`) sets the next review date: a pass rates `Good`, a fail rates `Again`. When that date passes, the node is listed under `Due for review`.

## Sub-features

- `recall-fail` grades a wrong Recall answer `Not yet`. The stage stays `Untested`, Marked Understood is cleared, and the result reads `Stage: Untested. You can try again now.`
- `recall-pass` grades a right Recall answer `Passed`. The stage becomes `Recalled`, and the result reads `Stage: Untested → Recalled. Next review in N minutes|hours|days.`, the time until the card's `due_at`. Right after a failure FSRS-7 schedules minutes, not days.
- `review-date` keeps a passed node out of the queue until its `due_at`.
- `due-review` and the `articulate` / `apply` modes need a due date in the past or a stage held over two days. The journey does not reach them; `server/mastery.test.ts` covers them.

## How to get to it (user POV)

- Write a note on a node that has a Wikipedia article, then use `Check understanding` (or `Mark understood anyway` after the check) in the Selection tab.
- Click the `Practice (N)` tab, then the node under `Ready for a challenge`.
- Type in `Your answer, from memory`, click `Submit`, and use `Back to Practice` to return to the queue.

## Driving it with Playwright

Preconditions, arranged through the API so the run skips the `Check understanding` step. `POST /api/nodes/:id/notes` on a node with an article still starts a background understanding check (`prefetchUnderstandingCheck`), which calls Claude:

- `POST /api/nodes` with `{ term: 'Photosynthesis', articleTitle: 'Photosynthesis' }`, `POST /api/nodes/:id/notes` with a note, and `PUT /api/nodes/:id/understood`. Repeat the `PUT` after a failed challenge.

Steps (`journeys/practice.mjs`):

- `getByRole('button', { name: /^Practice/ })`, then `getByRole('button', { name: /Photosynthesis\s*Recall challenge/ })`.
- Fill `getByPlaceholder('Your answer, from memory')`, click `getByRole('button', { name: 'Submit', exact: true })`, and wait for `getByText(/^Stage: /)`.
- Read the card with `sqlite3 -json <run>/state/learning-graph.db "select * from mastery"` and the due date with `GET /api/practice` (`mastery[nodeId].dueAt`).

## Gotchas

- Each grade is a real Claude call (about 5 s each), plus Wikipedia fetches for the article. The note in the preconditions adds one background understanding check. A Qzxv node has no article, so it cannot be graded.
- The graph side of Practice (node colour per `NodeStatus`, the `Recalled` `StageBadge`) is checked without Claude by `journeys/graph-styles.mjs`. See [graph.md](./graph.md).
- The grader decides pass or fail. A clearly wrong answer and a textbook answer keep the journey stable.
- The card fields are only in SQLite. `GET /api/practice` exposes `stage`, `held` and `dueAt`.
