# Domains

The Domain switcher shows one Domain's members in the graph. Choosing a Domain there runs Tidy once its nodes are drawn: the nodes are saved in rings around the Domain's center and the graph fits them in view. On desktop the switcher is the first item in the graph toolbar; on phone it is in the top bar on the Graph and Practice screens and in the bottom drawer on the Read screen.

## Sub-features

- Switching Domain tidies the graph around the Domain's center. Every path that chooses a Domain tidies: a row in the switcher, `Show` in the `Domains` dialog, `Make “…” a domain`, `New domain from <term>` in the `Added to` toast, `Remove` of the shown Domain when another is left, and the reader's `Show in graph` or the desktop toast's `View this concept` when it switches Domain. Choosing `All nodes` does not tidy, and neither does the Domain restored on page load.
- `restore`: the chosen Domain is stored in localStorage (`learning-graph.domain`). After a reload with no stored Domain (or after `All nodes`), the app falls back to the first Domain when any exist.
- `domain-center`: the center node is drawn bold with a thicker border.
- `boundary`: a member whose cached article's sidebar names another series shows `↔ <series>` under its term.
- `manage`: `Manage domains…` opens the `Domains` dialog. Each row reads `<name> (<count>)`, with `Show` (when it is not the shown Domain) and `Remove` (behind `window.confirm`). `Make “<term>” a domain` shows when a node is selected and is not already a center.
- `membership`: `Node settings` lists every Domain as a chip titled `Add to <name>` or `Remove from <name>`; the chip of the node's own Domain is disabled when the node is its center.
- A switch made in the `Prerequisites` view tidies when the user returns to `My edges`.

## How to get to it (user POV)

- Desktop: the button `Domain: <name>` at the top left of the graph, before `New concept`. It appears once at least one Domain exists; before that, create one with `Change` in the `Added to` toast. It opens a popover (`role="dialog"`) whose rows are buttons named `<name> <count>`, then `All nodes <count>`, then `Manage domains…`.
- Phone, Graph and Practice screens: the button `Domain: <name>` in the top bar opens a `Domains` panel. Rows read `<name>` / `<n> concepts`.
- Phone, Read screen: the drawer `region` named `Domain` at the bottom; its button reads `Domain: <name>. Show domains` (or `Hide domains`).

## Driving it with Playwright

Journey: `journeys/domains.mjs`. The journey arranges its precondition through the API: two Domains (`Qzxv Alpha`, `Qzxv Beta`) created with `POST /api/domains`, members added with `PUT /api/domains/:id/members/:nodeId`, and Beta's nodes stored far from Alpha's. It then picks Alpha and Beta in the desktop switcher (`getByRole('button', { name: /^Domain: / })`, then the row `getByRole('dialog').getByRole('button', { name: 'Qzxv Beta 5', exact: true })`), checks that every Beta node's box is inside the graph pane, and reads `GET /api/graph` to check that the Beta nodes' stored positions changed and that the four members sit on one ring around the center (`radialLayout` puts one-hop members at least `RING_GAP` = 190 out).

The same journey then checks the rest of the active-Domain behavior: the node, edge and Practice counts per Domain and for `All nodes`; the fallback to the first Domain with no stored id and with a stale one (neither writes localStorage nor tidies); `Make “…” a domain`; restore after a reload; and `Remove` with a dismissed confirm, on a Domain that is not shown, on the shown one, and on the last one.

`journeys/graph-styles.mjs` checks `domain-center` and `boundary`. It arranges the boundary by inserting a fake cached `articles` row into the run's SQLite file.

`journeys/domains-phone.mjs` (412×915, touch) drives both phone switchers. It arranges the two Domains through the API, each with one node that has a Note and is marked understood, so that each Domain has one Practice item.

- Top bar: `getByRole('banner').getByRole('button', { name: 'Domain: Qzxv Beta', exact: true })`, then the row `getByRole('dialog', { name: 'Domains' }).getByRole('button', { name: 'Qzxv Beta 4 concepts', exact: true })`. It checks the nodes shown, the tidied ring, the Practice list for each Domain, a tap outside the panel, `All nodes` (stored positions unchanged), and the chosen Domain after a reload.
- Read screen: `getByRole('region', { name: 'Domain', exact: true })`, its button `Domain: Qzxv Alpha. Show domains`, then the Beta row. The Graph screen then shows Beta.

  A swipe up and down on the drawer's button (`touch(page).pan`) also opens and closes it.

`journeys/domains-dialog.mjs` drives `manage` in two passes on one instance: desktop (1440×900), then phone (412×915, touch).

- Both passes: `Show`, `Make “…” a domain` on a node tapped or clicked in `All nodes`, and `Remove` down to no Domains, with `GET /api/graph` checked for the Domains left and for every node kept.
- Desktop only: the ring after `Show`, a dismissed `Remove`, Escape, and a reload with no Domains.
- Phone only: the dialog fits the screen, opened from the top bar on Graph and from the drawer on Read.

## Gotchas

- There is no `<select>` and no desktop `<header>`. Locate the switcher by the button name `Domain: <name>`; the popover is `role="dialog"`.
- Desktop row names have a bare count (`Qzxv Beta 5`); only the `Domains` dialog uses `(5)`.
- On first load with Domains and no stored choice, the first Domain is shown, not `All nodes`. A journey that arranges a Domain sees only that Domain's members after a reload.
- Each fixture run needs a fresh database: the journey creates fixed terms, and `POST /api/domains` refuses a node that is already a Domain's center.
- The dialog stays open after `Show`, `Make “…” a domain` and `Remove`. On desktop and the phone Graph and Practice screens, removing the last Domain takes the switcher away and the dialog with it; in the phone drawer the dialog stays and reads `No domains yet.`
- On phone the top bar panel and the `Domains` dialog are both `role="dialog"` named `Domains`; tell them apart by the dialog's description.
- Each page load sends `POST /api/edges/suggest`, and its response replaces every node in the page. If it arrives after a Tidy, the graph draws the old positions until the next reload, although the tidied ones are stored. The journey loads with `waitUntil: 'networkidle'` so that it does not race that response.
- `Remove` opens a `window.confirm`; accept it with a `dialog` handler.
- `Tidy` is disabled when fewer than 2 nodes are shown.
