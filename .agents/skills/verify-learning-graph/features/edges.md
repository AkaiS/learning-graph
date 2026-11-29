# Edges and graph views

A user connects two concept nodes by dragging from one node's handle to another's. In the edge panel they write how the two relate, reverse the edge, or delete it. The graph has two views: `My edges` shows the user's own layout and edges, and `Prerequisites` shows a layered layout of prerequisite suggestions.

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

Steps (not yet driven):

- **Connect.** `page.dragAndDrop()` from `.react-flow__node:has-text("Qzxv source") .react-flow__handle.source` to `.react-flow__node:has-text("Qzxv target") .react-flow__handle.target`. An edge appears, and the edge panel shows the textarea with placeholder `How does Qzxv source relate to Qzxv target?`.
- **Describe.** Fill that textarea, then click `Save`. `GET /api/graph` shows the edge with that `description`.
- **Reverse and delete.** Click the buttons titled `Reverse direction` and `Delete edge`. `GET /api/graph` shows `sourceId` and `targetId` swapped, and then shows no edge.
- **Views.** `getByRole('tab', { name: 'Prerequisites' }).click()`. That tab gets `aria-selected=true`, and the `Tidy` button is hidden.

## Gotchas

- The handle class names above come from React Flow, not from this app. If a drag does not create an edge, check them against an ARIA snapshot and a screenshot.
- `Check` in the edge panel calls Claude.
- `Suggest prerequisites` in the `Prerequisites` node tab calls Claude.
