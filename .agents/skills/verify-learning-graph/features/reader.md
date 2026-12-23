# Wikipedia reader

The left pane is a Wikipedia reader. A user searches for a title, opens the article (fetched from Wikipedia, then cached in SQLite), and moves back and forward through their history. On desktop they can add the open article as a node; on phone they add it with the `Add to graph` pill in the `Domain` drawer (see [phone.md](./phone.md)). The URL carries the article as `?article=<Title>`.

## Sub-features

- `search` suggests titles as the user types in the `Search Wikipedia` combobox. ArrowUp and ArrowDown move through the suggestions, and Enter opens one.
- `open-article` renders the article. Links inside it open other articles in the reader. An image opens its Wikipedia `File:` page in a new tab.
- `history` steps through opened articles with browser Back and Forward (`history.back()` / `history.forward()`). A switch from one article to a different one pushes an entry; the first open from the empty reader replaces it. There are no in-app Back or Forward buttons. [routing.md](./routing.md) lists everything else that pushes an entry.
- `article-node` (desktop) adds the open article as a node with the `Node` button (title `Add "<Title>" as a node`) to the shown Domain, selects it and centres the graph on it.
- `added-toast`: after an add, a `role="status"` toast reads `Added to <Domain name | graph>`. Its label is a button titled `View this concept`; `Change` opens a popover (`Put “<term>” in`, the Domain rows, `No domain`, `New domain from <term>`). The toast closes after about 6 s, not while the popover is open.
- `in-graph` (desktop): when a node has this article, or is article-less and its term matches the title (case-insensitive), the button reads `In graph` (title `Select this node`). Clicking it switches to a Domain that holds the node if the shown one does not (which also tidies), selects the node and centres the graph on it. On phone the pill reads `Add note` instead.
- `refresh` fetches the current revision again with the `Refresh` button (title `Fetch the current version from Wikipedia`, label `Refreshing…` while loading).

## How to get to it (user POV)

- Type in `Search Wikipedia` at the top of the left pane.
- On a node that has an article, click the article button in the node panel (title `Open “<Title>” in the reader`). On desktop, one click on that node in the graph also opens its article, unless a Web Source or a preview is open.

## Driving it with Playwright

Preconditions:

- A fresh run, and doctor reports no `FAIL`.
- Network access to `en.wikipedia.org`. Expect 429 responses if many searches run quickly. Search reports them as a rate-limit message; an article fetch shows `Wikipedia returned 429 for <title>`.

Steps:

- **Search.** Fill a known title into `getByRole('combobox', { name: 'Search Wikipedia' })`, then wait for `getByRole('option', { name: /<Title>/ })`.
- **Open.** Click the option. The article heading renders, and the empty-state text `Search for a Wikipedia article or paste a link to start reading.` is gone. `GET /api/articles/<encodeURIComponent(Title)>` returns the cached article.
- **In graph.** Arrange an article-less node whose term is the title through `POST /api/nodes` with `autoResolveWikipedia: false` before the page load. Without that flag, `POST /api/edges/suggest` on page load links the node to an article. Pan it out of view, click `getByRole('button', { name: 'In graph', exact: true })`, and check that the node's box centre is within 12 px of the graph pane's centre and the node panel shows `getByRole('heading', { name: <term>, level: 2 })`.
- **Image.** Click `article a[href^="./File:"] img`. A new tab requests `https://en.wikipedia.org/wiki/File:<name>`, and the reader keeps the article.
- **History.** Open a second article by clicking an internal `./` link in the first. Browser `page.goBack()` returns to the first article, and `page.goForward()` returns to the second.
- **Refresh.** Click `getByRole('button', { name: 'Refresh' })` and wait for `Already the latest revision` or `Updated to the latest revision`.

Driven end to end by `journeys/reader.mjs` (search, open, `In graph` centring, image click, internal link, Back/Forward, Refresh). The desktop `Node` button and its toast are not driven by `reader.mjs`; the phone `Add to graph` pill and toast are driven by `journeys/phone.mjs`.

`journeys/reader-races.mjs` drives overlapping requests: selecting nodes while a linked section loads, and a Refresh that ends after the reader moved to another article.

## Gotchas

- Clicking `Node` (or `Add to graph` on phone) creates a node with `articleTitle` set, which immediately starts Claude Source Claim extraction (`prefetchSourceClaims`) on `POST /api/nodes`. Drive `Node` only when the task is about that feature.
- An article is cached in the run's database after its first fetch. A second open of the same title proves the cache, not the fetch.
- The `Open on Wikipedia` link opens a new tab on the external site. Do not follow it.
