# Concepts and notes

A user adds a concept node to the graph, and it becomes selected. On desktop the selected node opens in the node panel under the graph (`NodePanel`); on phone it opens in the `ConceptSheet` above the bottom bar on the Graph screen. There the user writes Notes (their own explanation) and Questions on it, and can rename it. Entries persist across a reload.

## Sub-features

- `concept-add` adds a node from the graph toolbar and selects it.
- `note-save` saves a Note with the `Save` button or with Enter (desktop). Shift+Enter inserts a line break instead.
- `question-save` saves a Question in the `Questions` tab of the composer.
- `concept-rename` renames the node in the `Concept name` field inside the `Node settings` popover. Enter or blur commits the new name.
- `entry-delete` deletes an entry with its `Delete` button (hover-revealed on desktop, always visible on a coarse pointer, behind a `window.confirm` dialog). In the phone pager the button is named `Delete note` or `Delete question`.
- `persist` shows the node and its entries again after a reload.
- `ai-state-persist`: a `Check understanding` in flight, a Note's automatic judge, and a Question's `Answering…` stay pending when the node panel unmounts and remounts (deselect by clicking the empty pane, then select the node again), and their results render in the remounted panel.

## How to get to it (user POV)

- Desktop: type in the `New concept` field at the top left of the graph, then click `Add` or press Enter. The node is placed at the visible graph centre, or the nearest free spot (see [graph.md](./graph.md)). A node added while a Domain is shown joins that Domain.
- Desktop node panel: the term is a level-2 heading. Under it, `N notes · M questions`, the entry list, then the composer: an `Entry kind` tablist with `Notes N` / `Questions N`, a textarea and `Save`. `Check understanding` appears only once the node has a Note. The button beside the term opens the node's article (`<Title>`), or looks one up (`Find Wikipedia article`). The `Node settings` button opens a popover with the `Concept name` field, `Use “<Title>”` (only when the reader shows a different article), Domains and `Delete node`.
- Phone: tap `Add a concept` to open the `New concept` row. The selected node opens the `ConceptSheet`: heading, `Node settings`, `Close concept`, `Write a note`, `Ask a question` and `Connect to another concept`. `Write a note` / `Ask a question` open the notes pager (`write=notes` or `write=questions` in the URL): `Previous` and `Next` step through the entries (`Note · 1 of 1`), `Back to concept` returns to the overview, and the composer at the bottom has a switch button (`Writing a note. Switch to a question` / `Asking a question. Switch to a note`), a textarea (`Write a note…` / `Ask a question…`) and the icon button `Save note` / `Ask question`. Plain Enter inserts a line break there; Cmd/Ctrl+Enter saves.
- From a Source: `New concept` in the reader's save panel (desktop) or on the `Sources` page, or `New “<title>”` in the phone's concept field, adds a node named after the Source. See [sources.md](./sources.md).
- Click an existing node in the graph to select it.

## Driving it with Playwright

Preconditions:

- A fresh run, and doctor reports no `FAIL`.
- No node named `Qzxv verify concept` exists.

Steps (desktop, 1440×900):

- **Add concept.** `getByPlaceholder('New concept').fill('Qzxv verify concept')`, then `getByRole('button', { name: 'Add', exact: true }).click()`. A node with that text appears in the graph, and `getByRole('heading', { name: 'Qzxv verify concept', level: 2 })` is shown in the node panel.
- **Save note.** `getByRole('tab', { name: /^Notes/ }).click()`. Then fill `getByPlaceholder('Write what you understand about Qzxv verify concept in your own words…')` and click `getByRole('button', { name: 'Save', exact: true })`. The note text appears as a paragraph, and the tab is named `Notes 1`.
- **Question.** Click `getByRole('tab', { name: /^Questions/ })`, fill `Ask a question about Qzxv verify concept…`, and press Enter. The tab becomes `Questions 1`. Read it back with `GET /api/nodes/<id>/questions`.
- **Delete entry.** Register `page.once('dialog', (d) => d.accept())` (`Delete this question?`), hover the entry, and click `getByRole('button', { name: 'Delete', exact: true })`. The tab returns to `Questions 0`.
- **Rename.** Click `getByRole('button', { name: 'Node settings' })`, fill `getByRole('textbox', { name: 'Concept name' })` and press Enter. The heading and the graph node text change, and `GET /api/graph` shows the new `term`.
- **Persist.** `page.reload()`, then `graph(page).click({ term })` (`scripts/graph.mjs`), then the `Notes` tab. The note is still shown.
- **Stored state.** `GET /api/graph` lists the node with `articleTitle: null`. `GET /api/nodes/<id>/notes` returns the one note.

Driven end to end by `journeys/concept-notes.mjs` (add, Note, Question, delete, rename, persist, stored state). `journeys/concept-sheet.mjs` drives the phone `ConceptSheet` (412×915, touch): the overview counts, a saved Note, `write=notes` in the URL, a Question draft that survives a reload, `Back to concept` and `Close concept`. `journeys/phone.mjs` drives the Note path too, with Enter as a line break.

`journeys/nodepanel-ai-persistence.mjs` drives `ai-state-persist`. It holds `/api/notes/*/judge`, `/api/nodes/*/check-understanding` and `/api/questions/*/answer` with `page.route`, so it calls no Claude. The judge stub stores its Judgment with `storeJudgment` (`scripts/webFixture.mjs`), because the panel fetches the Notes again after each Judgment and a verdict that is only in the response disappears. It remounts the panel by clicking the empty pane (`graph(page).clickEmpty()`) and then the node.

## Gotchas

- The tab's accessible name includes its count (`Notes 0`, `Notes 1`). Match it with `/^Notes/`, or wait for `Notes 1` exactly. Reading `innerText` immediately after `Save` can return the old count.
- The desktop composer keeps one draft for both tabs. The selected tab (Notes or Questions) persists in localStorage across reloads.
- Saving a Note automatically calls `POST /api/notes/:id/judge` and saving a Question automatically calls `POST /api/questions/:id/answer`. On an article-less `Qzxv` node, both return HTTP `502` (`No source article to check against` / `No source article to answer from`) without calling Claude. Each still runs one Wikipedia search for the term, as does `POST /api/edges/suggest` on page load and after every add, so the journeys need network access.
- If a term matches a Wikipedia article, `POST /api/edges/suggest` links the node to that article in the background. After that, selecting the node (which loads its Notes and Questions, whichever tab is open) or saving a Note/Question starts Claude extraction, gap checks, judgment, or answering.
- Match the entry button with `{ name: 'Delete', exact: true }`: `Delete node` in the `Node settings` popover also matches a loose name.
- There is no `Selection` or `To do` tab any more. To do items are listed with Practice (see [practice.md](./practice.md)); do not assert a fixed `Practice N` count.
- `Check` under a Note, `Answer` / `Re-answer` under a Question, and `Check understanding` call Claude. They are outside `concept-notes.mjs`.
