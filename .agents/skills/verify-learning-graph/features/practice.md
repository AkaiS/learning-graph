# Practice

A node that has a note and is Marked Understood appears in the Practice list under `Ready for a challenge`. So does an edge whose latest Judgment is `correct`. On desktop the list is in a popover opened by `Practice` in the reader's `Menu`; on phone it is the `Practice` screen in the bottom bar. The same list holds the To do sections (`Define these connections`, `Write more about these`, `Revise these definitions`). The user answers a challenge from memory, Claude grades it against the node's Wikipedia article (for an edge, the articles of both its nodes), and the Mastery Stage moves. The list and its count hold only the shown Domain's items. A ts-fsrs FSRS-7 card on the node's `mastery` row (`server/mastery.ts`) sets the next review date: a pass rates `Good`, a fail rates `Again`. When that date passes, the node is listed under `Due for review`.

## Sub-features

- `recall-fail` grades a wrong Recall answer `Not yet`. The stage stays `Untested`, Marked Understood is cleared, and the result reads `Stage: Untested. You can try again now.` The node then moves to `Write more about these` until it is marked understood again.
- `recall-pass` grades a right Recall answer `Passed`. The stage becomes `Recalled`, and the result reads `Stage: Untested → Recalled. Next review in N minutes|hours|days.`, the time until the card's `due_at`. Right after a failure FSRS-7 schedules minutes, not days.
- `review-date` keeps a passed node out of the queue until its `due_at`.
- `open-close`: while an unanswered challenge is open, `The reader is hidden while you answer a challenge.` covers the reader and the phone `Read` tab shows a lock. Closing or grading the challenge uncovers it. `journeys/challenge-history.mjs` checks this on phone and desktop with stubbed challenges; the history rules are in [routing.md](./routing.md).
- `due-review` and the `articulate` / `apply` modes need a due date in the past or a held stage (two passes at least 20 h apart, `streak >= 2`). The journey does not reach them; `server/mastery.test.ts` covers them.

## How to get to it (user POV)

- Write a note on a node that has a Wikipedia article, then use `Check understanding` (or `Mark understood anyway` after the check) in the node panel (desktop) or the `ConceptSheet` (phone). `Check understanding` appears only once the node has a Note.
- Desktop: click `Menu` at the right of the reader's top bar, then `Practice <count>`. Phone: tap `Practice <count>` in the bottom bar. The count includes To do items. Then click the node under `Ready for a challenge (N)`.
- Type in `Your answer, from memory`, click `Submit`, and use `Back to Practice` to return to the queue: an icon button with that title in the challenge header, and a text button after grading.

## Driving it with Playwright

Preconditions, arranged through the API so the run skips the `Check understanding` step. `POST /api/nodes/:id/notes` on a node with an article still starts a background understanding check (`prefetchUnderstandingCheck`), which calls Claude:

- `POST /api/nodes` with `{ term: 'Photosynthesis', articleTitle: 'Photosynthesis' }`, `POST /api/nodes/:id/notes` with a note, and `PUT /api/nodes/:id/understood`. Repeat the `PUT` after a failed challenge.

Steps (`journeys/practice.mjs`):

- Open the popover with `openMenuItem(page, 'Practice')` from `scripts/lib.mjs`; it is `getByRole('dialog', { name: 'Practice' })`. `waitForPracticeCount(page, n)` reads the count in the Menu. Then `getByRole('button', { name: /Photosynthesis\s*Recall challenge/ })`.
- Fill `getByPlaceholder('Your answer, from memory')`, click `getByRole('button', { name: 'Submit', exact: true })`, and wait for `getByText(/^Stage: /)`.
- Read the card with `sqlite3 -json <run>/state/learning-graph.db "select * from mastery"` and the due date with `GET /api/practice` (`mastery[nodeId].dueAt`).

Without Claude (`journeys/challenge-history.mjs`): a `Qzxv` node with a note and Marked Understood is listed under `Ready for a challenge`. The journey answers `POST /api/challenges` and `POST /api/challenges/:id/answer` with `page.route`, and reads the history position from `navigation.currentEntry.index`.

## Gotchas

- Each grade is a real Claude call (about 5 s each), plus Wikipedia fetches for the article. The preconditions add Source Claim extraction (from `POST /api/nodes` with an `articleTitle`) and one background understanding check. The journey does not challenge an edge. A Qzxv node has no article, so it cannot be graded by the real API.
- The graph side of Practice (node colour per `NodeStatus`, the `Recalled` `StageBadge`) is checked without Claude by `journeys/graph-styles.mjs`. See [graph.md](./graph.md).
- The grader decides pass or fail. A clearly wrong answer and a textbook answer keep the journey stable.
- The card fields are only in SQLite. `GET /api/practice` returns `items`, `nodeStatus`, and `mastery[nodeId]` with `stage`, `held` and `dueAt`.
