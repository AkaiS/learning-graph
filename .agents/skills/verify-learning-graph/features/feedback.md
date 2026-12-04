# Feedback issues

The header's `Feedback` button opens a box where a user describes a problem. Saving the issue stores the text together with the current context: the selected node or edge, the reader article, the domain, the graph view, and the bottom tab. Agents read these issues later from the `feedback` table.

## Sub-features

- `feedback-save` saves an issue with the `Save issue` button or with Cmd/Ctrl+Enter. The header then shows `Issue saved` for 2.5 s.
- `feedback-context` stores `nodeId`, `nodeTerm`, `edgeId`, `edgeLabel`, `readerTitle`, `domainId`, `domainName`, `graphView` and `bottomTab` with the issue.
- `feedback-list` shows earlier issues after `Show saved issues (N)` is clicked.
- `feedback-dismiss` closes the box with Escape, a click outside it, or a second click on `Feedback`.

## How to get to it (user POV)

- Click `Feedback` at the top right of the header.

## Driving it with Playwright

Preconditions:

- A fresh run, and doctor reports no `FAIL`.
- A selected node, so that the stored context is non-empty. The journey creates `Qzxv feedback concept` through the `New concept` field for this.

Steps:

- **Open.** `getByRole('button', { name: 'Feedback' }).click()`. A textarea with placeholder `Describe the issue` appears and has focus.
- **Save.** Fill that textarea, then click `getByRole('button', { name: 'Save issue' })`. The box closes, and the text `Issue saved` appears.
- **List.** Click `Feedback` again, then `getByRole('button', { name: /^Show saved issues/ })`. The issue text appears, followed by a metadata line containing the timestamp and ` · Qzxv feedback concept`.
- **Stored state.** `GET /api/feedback` returns the issue with `nodeTerm: "Qzxv feedback concept"` and `graphView: "edges"`; the journey asserts both and logs `bottomTab`.

Driven end to end by `journeys/feedback.mjs`. The Cmd+Enter save, the Escape dismiss and the edge context (`edgeId`, `edgeLabel`) have not been driven yet.

## Gotchas

- `Issue saved` disappears after 2.5 s. Wait for it immediately after the click.
- `Save issue` is disabled while the text is empty.
- The `feedback` table is in the run's own database, not in `data/learning-graph.db`. `stop.sh` deletes it, and the saved `api_feedback.json` is the proof that remains.
