# Domains

The `Domain` select in the header shows one Domain's members in the graph. Choosing a Domain there runs Tidy once its nodes are drawn: the nodes are saved in rings around the Domain's center and the graph fits them in view.

## Sub-features

- Switching Domain tidies the graph around the Domain's center. Every path that chooses a Domain tidies: the `Domain` select, `Manage domains` → `Show`, `Make “…” a domain`, `Remove` of the shown Domain when another is left, and the reader's `In graph` when it switches Domain. Choosing `All nodes` does not tidy, and neither does the Domain restored on page load.
- `domain-center`: the center node is drawn bold with a thicker border.
- `boundary`: a member whose cached article's sidebar names another series shows `↔ <series>` under its term.
- A switch made in the `Prerequisites` view tidies when the user returns to `My edges`.

## How to get to it (user POV)

Pick a Domain in the `Domain` select at the top left of the header. The select appears once at least one Domain exists.

## Driving it with Playwright

Journey: `journeys/domains.mjs`. The journey arranges its precondition through the API: two Domains (`Qzxv Alpha`, `Qzxv Beta`) created with `POST /api/domains`, members added with `PUT /api/domains/:id/members/:nodeId`, and Beta's nodes stored far from Alpha's. It then switches the select to Alpha and to Beta, checks that every Beta node's box is inside the graph pane, and reads `GET /api/graph` to check that the Beta nodes' stored positions changed and that the four members sit on one ring around the center (`radialLayout` puts one-hop members at least `RING_GAP` = 190 out).

`journeys/graph-styles.mjs` checks `domain-center` and `boundary`. It arranges the boundary by inserting a fake cached `articles` row into the run's SQLite file.

## Gotchas

- Locate the select with `header select`. `getByLabel('Domain')` also matches the `Manage domains` button, and `getByRole('combobox')` also matches `Search Wikipedia`.
- Each option's label includes the member count, for example `Qzxv Beta (5)`.
- Each fixture run needs a fresh database: the journey creates fixed terms, and `POST /api/domains` refuses a node that is already a Domain's center.
- `Tidy` is disabled when fewer than 2 nodes are shown.
