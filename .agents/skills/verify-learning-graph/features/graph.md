# Graph canvas

The right pane (the Graph screen on phone) draws concept nodes and edges. The user adds, selects, drags and deletes nodes, selects and deletes edges, pans and zooms, and switches between the `My edges` view and the read-only `Prerequisites` view. Each node is drawn in its `NodeStatus` colour, with a `StageBadge` once it has a Mastery card. These journeys exist so a change of graph renderer can be gated on the same checks: every renderer-specific selector is kept in `scripts/graph.mjs`, and the journeys call only that file.

## Sub-features

- `add-placement`: a new node goes at the visible graph centre minus (75, 20) in flow units, or the nearest free spot on a 190 × 70 grid (`freeSpotNear` in `shared/graphPlacement.ts`). The graph then centres on it at the current zoom, and the node is selected.
- `fit-view`: on a page load with no saved viewport and on each view switch, every node is inside the pane. A page load with a saved viewport (`lg:graphViewports`) restores it instead.
- `select-highlight`: a click (tap on phone) on a node gives it the focus ring, draws its edges lit (`rgb(59 130 246)`), and fades every other edge to opacity 0.15 with its label hidden.
- `edge-select`: a click on an edge selects it. The selected edge is drawn in the chosen colour (`rgb(29 78 216)`), the node it was reached from keeps the focus ring, and the node at the other end gets the partner outline. A faded edge can be clicked too; that clears the anchor node.
- `pane-deselect`: a click on the empty pane clears the selection. The panel shows `Select a node in the graph, or add one, to write notes and questions for it.`
- `drag` (desktop): dragging a node saves its new position (`PATCH /api/nodes/:id`), and its edges' ends follow it on its border.
- `pan-zoom`: `Zoom In`, `Zoom Out` and `Fit View` controls, the mouse wheel, and a drag on the empty pane. Minimum zoom 0.2 on desktop. On phone: one-finger pan and two-finger pinch, minimum zoom 0.05.
- `pan-to-selection`: selecting an off-screen node from a panel (for example an EdgePanel endpoint button) pans it into view at the same zoom.
- `show-node`: `Show in graph` in the reader's save panel selects the node and centres the graph on it (see [reader.md](./reader.md)).
- `open-node`: a double-click on a node opens its article in the reader, or looks one up when it has none. On desktop, one click on a node that has an article also opens it, unless a Web Source or a preview is open.
- `key-delete`: Delete or Backspace on a focused node opens `Delete "<term>"? Its notes and edges are deleted too.` and deletes the node and its edges; on a selected edge it deletes the edge with no dialog.
- `prerequisites-view`: confirmed prerequisites are drawn as arrows, each prerequisite in a row above what builds on it (`dagLayout`), learn-together pairs as dashed lines without an arrow, and user edges are hidden. Nodes with no prerequisite or learn-together pair stack in a column 160 px to the right of the hierarchy; when no pair exists at all, every node is in one row. The view is read-only and its layout is not saved; switching back to `My edges` draws the saved positions again.
- `node-style`: `No notes` (`unexplained`) has a dashed border, `Has notes` (`explained`) a solid one, `Understood` a green-600 border on green-100, and `Gaps found` (`needs_work`) an amber-500 border on amber-100 (`STATUS` in `src/components/GraphPane.tsx`). No legend is drawn. A Domain center is bold with a 2 px border. A boundary member shows `↔ <series>`.
- `stage-badge`: a node whose stage is above `Untested` shows a badge inside it, titled `<Stage>: pass it again on a later day to hold it`, then `<Stage>: passed on two different days` once held (`streak >= 2`). `<Stage>` is `Recalled`, `Articulated` or `Applied`.
- `keyboard`: Tab reaches graph nodes.

## How to get to it (user POV)

- Desktop: the graph is the top of the right column, above the node panel. The toolbar at its top left has the Domain switcher (once a Domain exists), `New concept`, `Add` and `Tidy`; the zoom controls are at its bottom left; the view tabs are at its bottom right.
- Phone: tap `Graph` in the bottom bar. `Add a concept` opens the `New concept` row. The view tabs are at the top right. A selected node opens the `ConceptSheet` above the bottom bar; a selected edge is shown in the `Selection` toolbar under the graph.

## Driving it with Playwright

Use `graph(page)` from `scripts/graph.mjs` for every node, edge and viewport access. Nodes are addressed by API id, or by `{ term }` when the journey created the node through the UI. Positions are screen px. Use `touch(page)` for pinch and one-finger pan in a `hasTouch` page.

Preconditions are arranged through the API (`POST /api/nodes` with `x`, `y`; `POST /api/edges`; `PUT /api/nodes/:id/understood`) and, where no route exists, by writing the run's SQLite file (`RUN_DIR/state/learning-graph.db`) with `sqlite3`: prerequisite rows, a `last_understanding_check` with a gap, a `mastery` row, and a cached `articles` row for the boundary. All terms start with `Qzxv`, so no journey here calls Claude.

- `journeys/graph-desktop.mjs` (1440×900): `fit-view`, `add-placement` (centre within 12 px, selected), `select-highlight`, `edge-select` (including a faded edge), `pane-deselect`, `drag` (the stored move × zoom equals the drawn move within 2 px; the edge end stays on the node border), `pan-zoom`, `pan-to-selection`, `open-node`, `key-delete`.
- `journeys/graph-prerequisites.mjs`: `prerequisites-view`, with rows A→B, B→C (confirmed) and D~E (learn together) inserted into SQLite, and F loose in the side column.
- `journeys/graph-styles.mjs`: `node-style` against probe elements given each `STATUS` swatch class string, `stage-badge`, the Domain center and boundary, and `keyboard`. It logs what Enter and the arrow keys do on a focused node without asserting it.
- `journeys/graph-phone.mjs` (412×915, touch): `add-placement` and the free-spot rule, tap highlight, edge tap targets (8 px beside a lit edge selects it; 8 px beside a faded edge misses), one-finger pan saves nothing, pinch doubles the zoom, minimum zoom 0.05, a finger drag on a node does not move it, `pane-deselect`. It logs whether a tap 14 px beside a lit edge selects it.
- `journeys/reader.mjs`: `show-node`. `journeys/domains.mjs`: the Domain tidy. `journeys/edges.mjs`: connect by handle drag.

## Gotchas

- Renderer selectors (`.react-flow__node`, `.react-flow__edge`, handles, the viewport transform, the `Zoom In` / `Zoom Out` / `Fit View` buttons) belong in `scripts/graph.mjs` only. A journey that needs a new one adds a function there.
- React Flow drops the first pointer-move step of a drag, and it auto-pans when a dragged node nears the pane edge. Drag toward the pane centre and compare the stored move with the drawn move, not with the pointer move.
- Nodes have `role="group"` and no accessible name, so `getByRole` cannot find one by its term. The adapter filters nodes by exact text.
- On phone a new node is centred on the pane as it was before the `New concept` row opened, so it sits about 26 px above the centre of the pane below the row. The bottom bar hides while the field has focus, which moves the centre too: blur the field before tapping `Add`. The added node then opens the `ConceptSheet`, which shrinks the pane.
- Prerequisite rows are only read on page load, after a node is deleted, and after the automatic suggestion run: reload after a SQLite insert.
- An edge's line is measured with `getPointAtLength` and `getScreenCTM` on its path; click its midpoint, not its bounding box centre.
