# Sources

A Source is a Wikipedia article, web page or PDF the learner saved. Saving one adds no node to the graph. The learner then binds the Source to existing Concept Nodes, or makes a new Concept Node named after it. A Concept Node lists its Bound Sources and marks one Wikipedia article as `Primary`: Notes and Source Claims are checked against that article.

## Sub-features

- `save-source`: the reader shows `Save source` while the open Wikipedia article is not a Source (desktop toolbar; on phone the pill in the `Domain` drawer). On desktop the button then reads `Saved` (icon only while the pane is narrow and `In graph` is shown), and a click reopens the toast. On phone the pill then reads `Add note`. A web page or PDF becomes a Source when it is saved (see [web-sources.md](./web-sources.md)).
- `saved-toast`: a `role="status"` toast reads `Saved <title>`, or `Bound to <terms>` once it is bound, with `Bind to concept…` and `New concept`. It closes after about 6 s, not while the concept picker is open.
- `bind-source`: `Bind to concept…` opens the `ConceptCombobox` (input `Search or create concept`). A pick binds, `Unlink <term>` unbinds, `Done` closes it.
- `new-concept`: `New concept` makes a node with the Source's title in the shown Domain, with the Source bound. Desktop also selects it. In the reader the toast changes to `Added to <Domain name | graph>`. Its label is a button titled `View this concept`; `Change` opens a popover (`Put “<term>” in`, the Domain rows, `No domain`, `New domain from <term>`). `New concept` is hidden while a concept with the Source's title is bound to it.
- `sources-page`: the `Sources` button opens the list of all Sources. Each row is a list item named by its title. Its `Concepts` list shows bound concepts as solid chips, and concepts that only have a Note on the Source as dashed chips. `All`, `No concept yet` and one pill per Domain filter the list.
- `bound-sources`: the node panel and the phone `ConceptSheet` have a collapsed `Sources (N)` row. It opens the list `Bound sources`: a click on a title opens the Source, and `Unbind <title>` removes it.
- `primary`: the first Wikipedia article bound to a node becomes its primary. When the primary is unbound, the earliest-bound remaining article takes its place. When none remains, the node has no article and `autoResolveWikipedia` is `false`, so no article is attached on the next load.

## How to get to it (user POV)

- Open an article in the reader and press `Save source`.
- Press `Sources` in the reader's top bar.
- Select a node and open `Sources (N)`.

## Driving it with Playwright

- `journeys/sources.mjs` runs on one fresh instance: desktop (1440×900) with `Ohm's law` and `Electric current`, then phone (390×844, touch) with `Hooke's law` and `Elastic modulus`. In each layout it saves an article and checks that no node was added, makes a concept from it on the `Sources` page, binds the second article from the toast, unbinds the primary, then unbinds the last Source and reloads.
- Read back: `GET /api/sources` (`nodeIds`), `GET /api/nodes/<id>/sources` (in binding order), `GET /api/graph` (`articleTitle`, `autoResolveWikipedia`).

Not driven: `New concept` and `Bind to concept…` on a web page or PDF, and the `Change` popover of the `Added to` toast.

## Gotchas

- The phone pass runs on the same instance, so the desktop pass's Sources and nodes are still there. Check one row, not the whole list.
- After `Unbind <title>` the `Primary` badge can move a moment before the unbound row disappears. Wait for the row to detach.
- `New concept`, and a binding that sets the primary, start Source Claim prefetches (Claude calls). The journey causes four or more.
