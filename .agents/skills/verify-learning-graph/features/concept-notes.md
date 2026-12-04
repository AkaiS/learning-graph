# Concepts and notes

A user adds a concept node to the graph, and it becomes selected in the bottom `Selection` tab. There the user writes Notes (their own explanation) and Questions on it, and can rename it. Entries persist across a reload.

## Sub-features

- `concept-add` adds a node from the graph toolbar and selects it.
- `note-save` saves a Note with the `Save` button or with Enter. Shift+Enter inserts a line break instead.
- `question-save` saves a Question in the `Questions` tab.
- `concept-rename` renames the node in the `Concept name` field. Enter or blur commits the new name.
- `entry-delete` deletes an entry with its `Delete` button (hover-revealed, behind a `window.confirm` dialog).
- `persist` shows the node and its entries again after a reload.
- `ai-state-persist`: a `Check understanding` in flight, a Note's automatic judge, and a Question's `Answering…` stay pending when the bottom tab goes `To do` → `Selection` (the node panel unmounts and remounts), and their results render in the remounted panel.

## How to get to it (user POV)

- Type in the `New concept` field at the top left of the graph, then click `Add` or press Enter. On phone, tap `Add a concept` first to open that field. The node is placed at the visible graph centre, or the nearest free spot (see [graph.md](./graph.md)). A node added while a Domain is shown joins that Domain.
- Alternatively, from the reader: the `Node` button (selects the new node), or `Add as node` on a text selection (adds the node without selecting it). See [reader.md](./reader.md).
- Click an existing node in the graph to select it.

## Driving it with Playwright

Preconditions:

- A fresh run, and doctor reports no `FAIL`.
- No node named `Qzxv verify concept` exists.

Steps:

- **Add concept.** `getByPlaceholder('New concept').fill('Qzxv verify concept')`, then `getByRole('button', { name: 'Add', exact: true }).click()`. A node with that text appears in the graph, and `getByRole('textbox', { name: 'Concept name' })` has that value.
- **Save note.** `getByRole('tab', { name: /^Notes/ }).click()`. Then fill `getByPlaceholder('Write what you understand about Qzxv verify concept in your own words…')` and click `getByRole('button', { name: 'Save', exact: true })`. The note text appears as a paragraph, and the tab is named `Notes 1`.
- **Persist.** `page.reload()`, then `graph(page).click({ term: 'Qzxv verify concept' })` (`scripts/graph.mjs`), then the `Notes` tab. The note is still shown.
- **Stored state.** `GET /api/graph` lists the node with `articleTitle: null`. `GET /api/nodes/<id>/notes` returns the one note.
- **Question.** Not scripted. Click `getByRole('tab', { name: /^Questions/ })`, fill `Ask a question about Qzxv verify concept…`, and click `Save` (or press Enter). The tab becomes `Questions 1`. Read it back with `GET /api/nodes/<id>/questions`.
- **Rename.** Not scripted. Fill `Concept name` and press Enter. The graph node text changes, and `GET /api/graph` shows the new `term`.

Driven end to end by `journeys/concept-notes.mjs` (add, Note, persist, stored state). The Question, rename and delete steps have not been driven yet.

`journeys/nodepanel-ai-persistence.mjs` drives `ai-state-persist`. It holds `/api/notes/*/judge`, `/api/nodes/*/check-understanding` and `/api/questions/*/answer` with `page.route`, so it calls no Claude.

## Gotchas

- The tab's accessible name includes its count (`Notes 0`, `Notes 1`). Match it with `/^Notes/`, or wait for `Notes 1` exactly. Reading `innerText` immediately after `Save` can return the old count.
- Saving a Note automatically calls `POST /api/notes/:id/judge` and saving a Question automatically calls `POST /api/questions/:id/answer`. On an article-less `Qzxv` node, both return HTTP `502` (`No source article to check against` / `No source article to answer from`) without calling Claude. Each still runs one Wikipedia search for the term, as does `POST /api/edges/suggest` on page load and after every add, so the journeys need network access.
- If a term matches a Wikipedia article, `POST /api/edges/suggest` links the node to that article in the background. After that, opening its Notes tab or saving a Note/Question starts Claude extraction, gap checks, judgment, or answering.
- Deleting an entry triggers `window.confirm`. Register `page.once('dialog', (d) => d.accept())` before clicking `Delete` (which is `opacity-0 group-hover:opacity-100`).
- The `To do (N)` count changes as nodes and notes are added. It read `To do (1)` after the journey. Do not assert a fixed count.
- `Check` under a Note, `Answer` / `Re-answer` under a Question, and `Check understanding` call Claude. They are outside this journey. `Check understanding` is disabled until the node has a Note.
