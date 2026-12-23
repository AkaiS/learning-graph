# URL routing and reload

The URL holds the reading state (`src/lib/router.ts`). On phone the screen is the hash (`#read`, `#graph`, `#panel`); desktop URLs have no hash.

| Param | Meaning | Adds a history entry |
| --- | --- | --- |
| `article`, `src`, `preview` | The reader's article, Web Source or unsaved page. Only one is set. | On a switch from one to a different one; the first open replaces |
| `sources=1` | `Saved articles` is open | On opening |
| `notes=1` | `Notes on this page` is open (with `src` or `preview`) | On opening, phone only |
| `mode=tutor` | The Tutor workspace, desktop only (see [tutor.md](./tutor.md)) | On entering and on leaving |
| `challenge=node:<id>` or `edge:<id>` | The open challenge; forces `tab=practice` | On opening, phone only |
| `verified` | The concept id whose cited quotes are painted, or `all` | No |
| `node`, `edge` | The selection; an id that no longer exists is dropped | No |
| `tab=practice` | Practice is open; left out for the default | No |
| `view=prerequisites` | The `Prerequisites` graph view | No |
| `write=notes` or `questions`, `entry=<id>` | The phone notes pager and its entry (with `node`) | No |

A reload restores the article (or the last one from `lg:lastArticle` when the URL has no `article`, `src` or `preview`), the reader scroll for that article, the graph viewport, open drafts, and whether the phone quick-note composer is open.

## Sub-features

- `article-history`: Back and Forward move between articles. Desktop takes the popped article and Practice state and keeps the current node and view: the Practice popover is open exactly when the URL has `tab=practice`, so Back and Forward close or reopen it. On phone, a change of article shows the reader. Phone screen and tab changes never add entries, so a phone Back from any screen goes to the previous article, unless `Saved articles`, `Notes on this page` or a challenge was opened since.
- `sources-history`: opening `Saved articles` pushes an entry; Back closes it.
- `challenge-history`: on phone, opening a challenge pushes an entry. Browser Back and the in-app `Back to Practice` button both return to the entry before it. After a reload with `challenge=` in the URL, or after grading (which removes `challenge=` from the URL at once), the in-app button replaces the current entry instead. It also replaces after another article was opened during the challenge, so the article stays open. On desktop, opening and closing both replace. Journey: `journeys/challenge-history.mjs`.
- `scroll-restore`: the reader's `scrollTop` is saved per article in `lg:articleScrolls` and restored only on a reload or Back/Forward; a followed link opens at the top.
- `draft-restore`: drafts are kept under `lg:draft:<key>`: `quickNote` (phone reader composer), `nodePanel` (desktop, one draft for both Notes and Questions), `concept:<notes|questions>:<id>` (phone `ConceptSheet`), `edge:<id>` (an edge description), `challenge:<node|edge>:<id>` (a Practice answer). A draft in `Notes on this page` and the Tutor's reply are not kept.
- `ui-restore`: `lg:ui:quickNoteOpen`, `lg:ui:quickNoteTarget`, `lg:ui:nodePanelTab` (desktop Notes/Questions), `lg:ui:verifiedHighlights`, `lg:ui:tutorLayout`, `lg:graphViewports` (per Domain and view), and `learning-graph.domain`.

## How to get to it (user POV)

- Open an article from `Search Wikipedia`, follow an internal link, then use the browser Back and Forward buttons, or reload the page.
- On phone, switch screens with `Read`, `Graph` and `Practice` in the bottom bar.

## Driving it with Playwright

Journey: `journeys/reload-routing.mjs`, a desktop pass (1440×900) and a phone pass (412×915, touch).

- Desktop: read `new URL(page.url()).searchParams` and check `hash === ''`. Open an article, scroll it, follow an internal link, select a node, write a draft in the node panel composer (`Write what you understand about <term> in your own words…`), and open `Practice` (it sets `tab=practice`; Escape closes the popover and clears `tab=`). With the popover open again, Back restores the first article's scroll, keeps `node=` and closes the popover; Forward reopens it; reload keeps the second article, the open popover, the node and the draft.
- Phone: check `location.hash` and the `[data-phone-screen]` slot without `inert`. The reader pill reads `Add to graph` until the article has a node; the journey taps it, and the pill then reads `Add note`, which opens the quick-note composer (placeholder `Write what you understand about <name> in your own words…`, close with `Hide note composer`). A reload keeps the composer open with its draft. A tapped node opens the `ConceptSheet`; `Ask a question` shows the Questions draft. The URL then carries `write=questions` (`write=notes` for a note), so a reload brings the sheet back on the question composer with the kept draft; `Back to concept` returns to the overview and removes `write=`.
- Use `page.reload()`, `page.goBack()` and `page.goForward()`.

## Gotchas

- The reader scroller is the `article` element's `.overflow-y-auto` ancestor; the journey reaches it with that class.
- The first article load replaces the entry, so Back from the first article leaves the app.
- Opening a real article fetches Wikipedia. `Add to graph` creates a node with `articleTitle` set, which starts one Source Claim prefetch (a Claude call).
