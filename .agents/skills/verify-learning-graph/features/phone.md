# Phone layout

Under 768px wide, or with a coarse pointer under 1024px (`usePhoneLayout`), the app shows one screen at a time: `Read`, `Graph`, or `Practice` (the `panel` slot, which holds the Practice and To do list), picked in the bottom bar (`navigation` named `Screens`). The three slots stay mounted; the hidden two are `inert`. A selected node opens the `ConceptSheet` above the bottom bar on the Graph screen. The screen is kept in `location.hash` (`#read`, `#graph`, `#panel`) with `replaceState`. Switching screens adds no history entry; for what Back and Forward move through, see [routing.md](./routing.md).

## Sub-features

- `phone-nav` switches screens from the bottom bar: `Read`, `Graph`, `Practice <count>`. The current item has `aria-current="page"`. `Read` shows a lock icon while a challenge is open (driven by `journeys/challenge-history.mjs`). The bar is hidden while a text field has focus on a coarse pointer.
- `concept-sheet`: tapping a node selects it, stays on Graph, and opens the `ConceptSheet`: the term as a heading that is also the article button (named `<term>. Open “<Title>” in the reader`, or `<term>. Find its Wikipedia article` when the node has none), `Node settings`, `Close concept`, `Write a note`, `Ask a question`, and `Connect to another concept` (only in the `My edges` view). `Write a note` / `Ask a question` open the notes pager (`write=notes` or `write=questions` in the URL): `Previous` and `Next` step through the entries (`Note · 1 of 1`), `Back to concept` returns to the overview, and the composer at the bottom has a switch button (`Writing a note. Switch to a question` / `Asking a question. Switch to a note`), a textarea (`Write a note…` / `Ask a question…`) and the icon button `Save note` / `Ask question`.
- `phone-connect`: `Connect to another concept`, then tap the target node. The `Selection` toolbar under the graph reads `Tap the node “<term>” points at` with `Cancel` until then, also after you leave Graph and return. The new edge becomes selected. Opening an edge's define sheet from Practice ends Connect, so the next node tap only selects that node.
- `edge-define`: for a selected edge, the `Selection` toolbar shows `<source> → <target>` and a button named `Define connection` (`Edit definition` once the edge has a description). It opens the define sheet: placeholder `How does <source> relate to <target>?`, `Save definition`, and `Hide define sheet`. After a save the sheet reads `Edit the connection`.
- `phone-add-concept`: the `Add a concept` button opens the `New concept` input row (focused).
- `reader-add`: the reader top bar holds the brand, `Search Wikipedia`, a bookmark on Wikipedia articles, and the `Sources` icon button (see [web-sources.md](./web-sources.md)). The bookmark `Save to <place>` saves in one tap to the place that `Saves to <place>` names under the title. Then both read `Saved to <place>`, and both open the save panel (see [sources.md](./sources.md)). The pill in the `Domain` drawer at the bottom is `Add note`, or `Resume draft note` when a quick-note draft exists; it opens the quick-note composer, also on an article that is not saved. The save adds no node; its toast reads `Saved to <place>` and offers `Bind to concept…` and `New concept` (see [sources.md](./sources.md)). `New concept` adds the node without selecting it and shows the toast `Added to <Domain | graph>` (`role="status"`).
- `touch-enter`: on a coarse pointer, Enter in a note, edge or answer box inserts a line break. In the `ConceptSheet`, the define sheet and the quick-note composer, plain Enter never saves on any pointer; Cmd/Ctrl+Enter or the save button saves.
- `phone-graph`: one finger pans, two fingers pinch-zoom (minimum zoom 0.05), nodes cannot be dragged or connected by handle, a tap on the empty pane clears the selection, and a tapped node lights its edges and fades the rest. See [graph.md](./graph.md).
- `phone-header`: on the Graph and Practice screens the top bar shows the Domain switcher (`Domain: <name>`), or `Search Wikipedia` when no Domain exists. See [domains.md](./domains.md).

## How to get to it (user POV)

- Open the app on a phone, or in a narrow window. The Mac's instance is reached over `tailscale serve` (see README).

## Driving it with Playwright

- `journeys/phone.mjs` opens a 412x915 page with `hasTouch: true, isMobile: true` (`session(run, feature, pageOptions)`) and uses `tap()`. It finds nodes through `graph(page).node({ term })` (`scripts/graph.mjs`).
- `journeys/phone-connect-define.mjs` starts Connect, opens an undefined edge from Practice, then taps a third node. It checks that the node is selected and that no edge was created.
- `journeys/graph-phone.mjs` drives `phone-graph` in the same viewport. Pinch and pan go through `touch(page)` in `scripts/graph.mjs`, which sends CDP `Input.dispatchTouchEvent`.
- `journeys/domains-phone.mjs` drives the Domain switchers in the top bar and in the `Domain` drawer (see [domains.md](./domains.md)). `journeys/pdf-upload.mjs` ends with a phone pass for `Upload PDF`.
- Each screen check reads `[data-phone-screen]` slots: exactly one without `inert`, and `document.documentElement.scrollWidth <= innerWidth`. Close the `ConceptSheet` before a check that uses `elementFromPoint`: the sheet sits outside the slots.
- Blur a focused text field (`document.activeElement.blur()`) before tapping the bottom bar; it is hidden while the field has focus.
- Back is `history.back()`.

## Gotchas

- `New concept` on a real article starts a background Source Claim prefetch (a Claude call). The journey does this once, for `Ohm's law`.
- Tapping a node only selects it. Its article opens from the heading button in the `ConceptSheet`.
- Hidden slots use `visibility`, not `display: none`, because React Flow and `addNode` need a laid-out graph. React Flow nodes set `visibility: visible` themselves, so the shown slot must be opaque and on top.
- There is no `Selection` or `To do` screen any more, and no `Read` / `Notes` / `Connect` buttons in the `Selection` toolbar.
