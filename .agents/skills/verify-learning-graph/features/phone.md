# Phone layout

Under 768px wide, or with a coarse pointer under 1024px, the app shows one pane at a time: `Read`, `Graph`, or the panel (`Selection`, `To do`, `Practice`), picked in the bottom bar (`navigation` named `Screens`). The three panes stay mounted; the hidden two are `inert`. The screen is stored in `location.hash` (`#read`, `#graph`, `#panel`), so Back returns to the previous screen.

## Sub-features

- `phone-nav` switches screens from the bottom bar. The current item has `aria-current="page"`. `Read` shows a lock icon while a challenge is open.
- `phone-selection-bar` appears under the graph (`toolbar` named `Selection`) for a selected node (`Read`, `Notes`, `Connect`) or edge (`Define`). Tapping a node selects it and stays on Graph.
- `phone-connect`: `Connect`, then tap the target node. The bar reads `Tap the node “<term>” points at` until then.
- `phone-add-concept`: the `Add a concept` button opens the `New concept` input row.
- `phone-reader-selection`: selecting text in the article fills a bar with `Add as node`.
- `touch-enter`: on a coarse pointer, Enter in a note, edge or answer box inserts a line break; `Save` saves.

## How to get to it (user POV)

- Open the app on a phone, or in a narrow window. The Mac's instance is reached over `tailscale serve` (see README).

## Driving it with Playwright

- `journeys/phone.mjs` opens a 412x915 page with `hasTouch: true, isMobile: true` (`session(run, feature, pageOptions)`) and uses `tap()`.
- Each screen check reads `[data-phone-screen]` slots: one without `inert`, the one at the screen's center, and `document.documentElement.scrollWidth <= innerWidth`.
- Back is `history.back()`.

## Gotchas

- `+ Node` on a real article starts a background Source Claim prefetch (a Claude call). The journey does this once, for `Ohm's law`.
- Hidden panes use `visibility`, not `display: none`, because React Flow and `addNode` need a laid-out graph. React Flow nodes set `visibility: visible` themselves, so the shown pane must be opaque and on top.
