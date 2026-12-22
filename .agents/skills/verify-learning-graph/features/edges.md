# Edges and graph views

A user connects two concept nodes by dragging from one node's handle to another's. In the edge panel they write how the two relate, reverse the edge, or delete it. The graph has two views: `My edges` shows the user's own layout and edges, and `Prerequisites` shows a read-only layered DAG of confirmed prerequisites and learn-together pairs.

## Sub-features

- `edge-connect` creates an edge by dragging from the bottom handle of the source node to the target node. The new edge becomes selected.
- `edge-describe` saves a description with the `Save` button in the edge panel.
- `edge-reverse` flips the edge with the button titled `Reverse direction`.
- `edge-delete` deletes the edge with the button titled `Delete edge`. For a Wikipedia-suggested edge, the button is titled `Dismiss this suggestion` and the dialog reads `Dismiss this suggested edge? It will not be suggested again.`
- `edge-duplicate`: connecting two nodes that already have an edge, in either direction, adds nothing and shows the error `These nodes are already connected`.
- `view-switch` switches the graph with the `My edges` and `Prerequisites` tabs at the bottom right of the graph (top right on phone).
- `tidy` lays out the nodes with the `Tidy` button. It is shown only in the `My edges` view and is enabled when at least 2 nodes are shown. Choosing a Domain also tidies; choosing `All nodes` does not (see [domains.md](./domains.md)).
- `edge-key-delete`: Delete or Backspace on a selected edge deletes it with no confirm dialog.
- `prerequisites-view` draws confirmed prerequisites as arrows, each prerequisite in a row above what builds on it, and learn-together pairs as dashed lines. Nodes with no prerequisite or learn-together pair stack in a column beside the hierarchy. It is read-only: lines cannot be selected, nodes cannot be dragged, connected or deleted, and its layout is not saved. Nodes can still be selected. See [graph.md](./graph.md).

## How to get to it (user POV)

- Add two concepts through `New concept`, then drag between their handles.
- Desktop: click an existing edge. The edge panel replaces the node panel under the graph: `<source> → <target>`, a `Defined` / `Not defined yet` chip, `Reverse direction`, `Delete edge`, the description textarea and `Save`. Enter also saves, and `Save` is disabled until the text changes. An edge the user drew shows `You drew this edge.`
- Phone: tap an edge, then `Define connection` (`Edit definition` once it has a description) in the `Selection` toolbar under the graph. See [phone.md](./phone.md).

## Driving it with Playwright

Preconditions:

- A fresh run, and doctor reports no `FAIL`.
- Two article-less nodes, such as `Qzxv source` and `Qzxv target`, added through `New concept`.

Steps:

- **Connect.** `graph(page).connect({ term: 'Qzxv source' }, { term: 'Qzxv target' })` (`scripts/graph.mjs`). It pans the pair to the pane centre, then drags from the source node's bottom handle to the target node's top handle. An edge appears, and the edge panel shows the textarea with placeholder `How does Qzxv source relate to Qzxv target?`.
- **Describe.** Fill that textarea, then click `Save`. `GET /api/graph` shows the edge with that `description`.
- **Reverse and delete.** Click `Reverse direction` and verify `GET /api/graph` shows `sourceId` and `targetId` swapped. Register `page.once('dialog', (d) => d.accept())`, then click `Delete edge` (accepting `window.confirm('Delete this edge?')`); `GET /api/graph` then shows no edge.
- **Views.** `getByRole('tab', { name: 'Prerequisites', exact: true }).click()`. That tab gets `aria-selected=true`, and the `Tidy` button is hidden. Switch back with `getByRole('tab', { name: 'My edges', exact: true }).click()`.

Driven end to end by `journeys/edges.mjs`. `journeys/graph-desktop.mjs` drives edge click, key delete and the anchor highlight; `journeys/graph-prerequisites.mjs` drives the Prerequisites view.

## Gotchas

- The handle selectors are React Flow's and are kept in `scripts/graph.mjs`. If a drag does not create an edge, check them against an ARIA snapshot and a screenshot. A handle under the toolbar panel at the top left cannot be grabbed, which is why `connect` pans first.
- `journeys/edges.mjs` adds its nodes through the UI with fixed terms, so it needs a fresh database.
- `Delete edge` (and `Dismiss this suggestion` for Wikipedia edges) opens a `window.confirm` dialog. Playwright auto-dismisses confirm dialogs unless a `dialog` handler accepts them.
- Match the graph view tab with `{ name: 'Prerequisites', exact: true }`.
- Saving an edge description automatically triggers `POST /api/edges/:id/judge` (calling Claude on linked nodes, or returning HTTP `502` with `No source article to check against` on article-less `Qzxv` nodes). Clicking `Check` also calls Claude.
- No button starts prerequisite suggestions. When a node with a new article joins the graph, the UI calls `POST /api/prerequisites/suggest`, which fetches the Wikipedia articles, scores link counts (`server/prerequisiteHeuristic.ts`, no Claude) and writes `verdict: 'prerequisite'` rows. `PATCH /api/prerequisites/:id` dismisses or flips a row. On `Qzxv` nodes nothing is suggested. Learn-together rows (`verdict: 'mutual'`, `status: 'rejected'`) come only from older data or a direct SQL insert, which is how `journeys/graph-prerequisites.mjs` arranges them.
