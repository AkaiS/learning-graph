# Sources

A Source is a Wikipedia article, web page or PDF the learner saved. Saving one adds no node to the graph. The learner then binds the Source to existing Concept Nodes, or makes a new Concept Node named after it. A Concept Node lists its Bound Sources and marks one Wikipedia article as `Primary`: Notes and Source Claims are checked against that article.

## Sub-features

- `save-destination`: the reader names where one click saves the open Wikipedia article: `Sources`, or the concept that already stands for the article (its article, or its term equals the title). Desktop: a split button `Save to <place>` with an arrow named `Choose where to save`; once saved, one green button that shows the first concept and `+N`, with every concept and its Domains in its accessible name and tooltip (`Saved to Vector field (Vector calculus), Curl (Vector calculus)`, or `Saved to Sources`). Phone: the line under the title, `Saves to <place>` then `Saved to <place>` with `in <Domain>` for exactly one concept, and a bookmark in the top bar before `Sources`: `Save to <place>` saves there in one tap, then the green bookmark `Saved to <concepts with their Domains>` opens the panel. The line and the bookmark can have the same accessible name. A web page or PDF has no save control here (see [web-sources.md](./web-sources.md)).
- `save-not-loaded`: no control names a place until the graph and the Sources list have loaded. Until then the control is disabled and named `Loading where this article is saved`. When one of them failed, also in a reload after a save or a bind, the control reads `Could not load where this article is saved` with `Retry`, and nothing can be saved or bound. On phone the bookmark then opens the panel, which has the same `Retry`. The quick-note composer makes no concept for the article until the graph has loaded.
- `save-panel`: the arrow, the green button, the phone line and the phone bookmark of a saved article open one panel (`role="dialog"`, `Where this source is saved`). Before a save it has `Sources only`, `New concept “<title>”` with a `Domain for the new concept` select (the shown Domain by default, or `No domain`), and `Find a concept` over the list of concepts; any pick saves and closes. After a save, a concept row binds or unbinds (`aria-pressed`) and the panel stays open. `New concept` is hidden while a concept with the title exists.
- `saved-toast` (phone only): after the bookmark saves, a `role="status"` toast reads `Saved to <place>` with `Bind to concept…` and `New concept`. It closes after about 6 s, not while the concept picker is open. Another article, the note composer or another screen ends it.
- `bind-source`: `Bind to concept…` opens the `ConceptCombobox` (input `Search or create concept`). A pick binds, `Unlink <term>` unbinds, `Done` closes it.
- `new-concept`: `New concept` makes a node with the Source's title in the shown Domain, with the Source bound. Desktop also selects it. In the reader a toast reads `Added to <Domain name | graph>`. Its label is a button titled `View this concept`; `Change` opens a popover (`Put “<term>” in`, the Domain rows, `No domain`, `New domain from <term>`). `New concept` is hidden while a concept with the Source's title is bound to it.
- `sources-page`: `Sources` (in the desktop `Menu`, an icon button on phone) opens the list of all Sources. Each row is a list item named by its title. Its `Concepts` list shows bound concepts as solid chips, and concepts that only have a Note on the Source as dashed chips. `All`, `No concept yet` and one pill per Domain filter the list.
- `bound-sources`: the node panel and the phone `ConceptSheet` have a collapsed `Sources (N)` row. It opens the list `Bound sources`: a click on a title opens the Source, and `Unbind <title>` removes it.
- `primary`: the first Wikipedia article bound to a node becomes its primary. When the primary is unbound, the earliest-bound remaining article takes its place. When none remains, the node has no article and `autoResolveWikipedia` is `false`, so no article is attached on the next load.

## How to get to it (user POV)

- Open an article in the reader. Desktop: press `Save to <place>`, or the arrow to choose. Phone: tap the bookmark `Save to <place>`, or the button after `Saves to` to choose.
- Desktop: `Menu`, then `Sources`. Phone: the `Sources` icon in the reader's top bar.
- Select a node and open `Sources (N)`.

## Driving it with Playwright

- `journeys/sources.mjs` runs on one fresh instance: desktop (1440×900) with `Ohm's law` and `Electric current`, then phone (390×844, touch) with `Hooke's law` and `Elastic modulus`. In each layout it saves an article and checks that no node was added, makes a concept from it on the `Sources` page, binds the second article (from the panel on desktop, from the toast on phone), unbinds the primary, then unbinds the last Source and reloads.
- `journeys/save-destination.mjs` runs on one fresh instance: desktop (1512×900), phone (390×844, touch), a slow or failing `GET /api/graph` and `GET /api/sources` in both layouts, then the panel with over 400 concepts. It covers a failed save, a double click, a new concept in a Domain that is not shown and in no Domain, a second concept bound with the keyboard, `Show in graph`, `Practice` opened from the `Menu` and after a reload, a 480px bar, 44px rows and 16px margins on phone, where focus goes when the panel closes, what ends the phone toast, and a note on an article that is not saved. It logs the width of the title field.
- Read back: `GET /api/sources` (`nodeIds`), `GET /api/nodes/<id>/sources` (in binding order), `GET /api/graph` (`articleTitle`, `autoResolveWikipedia`).

Not driven: `New concept` and `Bind to concept…` on a web page or PDF, and the `Change` popover of the `Added to` toast.

## Gotchas

- The phone pass runs on the same instance, so the desktop pass's Sources and nodes are still there. Check one row, not the whole list.
- After `Unbind <title>` the `Primary` badge can move a moment before the unbound row disappears. Wait for the row to detach.
- `New concept`, and a binding that sets the primary, start Source Claim prefetches (Claude calls). `journeys/sources.mjs` causes four or more. Launch with `ANTHROPIC_BASE_URL=http://127.0.0.1:9` so that none reaches a model.
