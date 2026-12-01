# Edges and graph views

A user connects two concept nodes by dragging from one node's handle to another's. In the edge panel they write how the two relate, reverse the edge, or delete it. The graph has two views: `My edges` shows the user's own layout and edges, and `Prerequisites` shows a read-only layered DAG of confirmed prerequisites and learn-together pairs.

## Sub-features

- `edge-connect` creates an edge by dragging from the bottom handle of the source node to the target node. The new edge becomes selected.
- `edge-describe` saves a description with the `Save` button in the edge panel.
- `edge-reverse` flips the edge with the button titled `Reverse direction`.
- `edge-delete` deletes the edge with the button titled `Delete edge`. For a Wikipedia-suggested edge, the button is titled `Dismiss this suggestion`.
- `view-switch` switches the graph with the `My edges` and `Prerequisites` tabs at the top right of the graph.
- `tidy` lays out the nodes with the `Tidy` button. It is enabled when there are at least 2 nodes and the `My edges` view is shown.

## How to get to it (user POV)

- Add two concepts through `New concept`, then drag between their handles.
- Click an existing edge to open it in the `Selection` tab.

## Driving it with Playwright

Preconditions:

- A fresh run, and doctor reports no `FAIL`.
- Two article-less nodes, such as `Qzxv source` and `Qzxv target`, added through `New concept`.

Steps:

- **Connect.** Drag from `.react-flow__node:has-text("Qzxv source") .react-flow__handle.source` to `.react-flow__node:has-text("Qzxv target") .react-flow__handle.target` (e.g. `sourceHandle.dragTo(targetHandle)`). An edge appears, and the edge panel shows the textarea with placeholder `How does Qzxv source relate to Qzxv target?`.
- **Describe.** Fill that textarea, then click `Save`. `GET /api/graph` shows the edge with that `description`.
- **Reverse and delete.** Click `Reverse direction` and verify `GET /api/graph` shows `sourceId` and `targetId` swapped. Register `page.once('dialog', (d) => d.accept())`, then click `Delete edge` (accepting `window.confirm('Delete this edge?')`); `GET /api/graph` then shows no edge.
- **Views.** `getByRole('tab', { name: 'Prerequisites', exact: true }).click()`. That tab gets `aria-selected=true`, and the `Tidy` button is hidden. Switch back with `getByRole('tab', { name: 'My edges', exact: true }).click()`.

Driven end to end by `journeys/edges.mjs`.

## Gotchas

- The handle class names above come from React Flow, not from this app. If a drag does not create an edge, check them against an ARIA snapshot and a screenshot.
- `Delete edge` (and `Dismiss this suggestion` for Wikipedia edges) opens a `window.confirm` dialog. Playwright auto-dismisses confirm dialogs unless a `dialog` handler accepts them.
- Match the graph view tab with `{ name: 'Prerequisites', exact: true }` so it does not collide with the node panel's `Prerequisites N` tab when a node is selected.
- Saving an edge description automatically triggers `POST /api/edges/:id/judge` (calling Claude on linked nodes, or returning HTTP `502` with `No source article to check against` on article-less `Qzxv` nodes). Clicking `Check` also calls Claude.
- `Find prerequisites` in the `Prerequisites` / `Leads to` node tabs calls Claude.
