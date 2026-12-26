# Wikipedia reader

The left pane is a Wikipedia reader. A user searches for a title, opens the article (fetched from Wikipedia, then cached in SQLite), and moves back and forward through their history. They can save the open article as a Source (see [sources.md](./sources.md)). The URL carries the article as `?article=<Title>`.

## Sub-features

- `search` suggests titles as the user types in the `Search Wikipedia` combobox. ArrowUp and ArrowDown move through the suggestions, and Enter opens one.
- `open-article` renders the article. Links inside it open other articles in the reader. An image opens its Wikipedia `File:` page in a new tab.
- `history` steps through opened articles with browser Back and Forward (`history.back()` / `history.forward()`). A switch from one article to a different one pushes an entry; the first open from the empty reader replaces it. There are no in-app Back or Forward buttons. [routing.md](./routing.md) lists everything else that pushes an entry.
- `show-in-graph`: in the desktop save panel and the phone concept field (see [sources.md](./sources.md)), each concept the article is bound to has `Show in graph` (accessible name `Show in graph: <term>`). On desktop it switches to a Domain that holds the node if the shown one does not (which also tidies), selects the node and centres the graph on it. On phone it opens the Graph screen with the node's `ConceptSheet`.
- `menu` (desktop): the button `Menu` at the right of the top bar lists `Sources`, `Tutor` and `Practice <count>`. Under a 640px-wide reader the word `Menu` and the brand name are hidden.
- `article-options`: the `⋯` button `Article options` opens a menu with `Open on Wikipedia` and `Refresh` (second line `Fetched <when>`), or `Open original` for a web page or PDF. `Show verified sections` / `Hide verified sections` appears once a Substantiated Note cites the article. On desktop the button is at the end of the title row; on phone it is at the end of the line under the title.
- `refresh` fetches the current revision again with `Refresh` in that menu. `Refreshing…`, then the result or the failure, shows under the title.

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
- **Show in graph.** Arrange an article-less node whose term is the title through `POST /api/nodes` with `autoResolveWikipedia: false` before the page load. Without that flag, `POST /api/edges/suggest` on page load links the node to an article. Click `Save to <term>`, pan the node out of view, click `Saved to <term>`, then `getByRole('button', { name: 'Show in graph: <term>' })`. Check that the node's box centre is within 12 px of the graph pane's centre and the node panel shows `getByRole('heading', { name: <term>, level: 2 })`.
- **Image.** Click `article a[href^="./File:"] img`. A new tab requests `https://en.wikipedia.org/wiki/File:<name>`, and the reader keeps the article.
- **History.** Open a second article by clicking an internal `./` link in the first. Browser `page.goBack()` returns to the first article, and `page.goForward()` returns to the second.
- **Refresh.** Click `await articleOption(page, 'Refresh')` (`scripts/lib.mjs`) and wait for `Already the latest revision` or `Updated to the latest revision`.

Driven end to end by `journeys/reader.mjs` (search, open, `Show in graph` centring, image click, internal link, Back/Forward, Refresh). Saving is driven by `journeys/sources.mjs` and `journeys/save-destination.mjs`.

`journeys/reader-races.mjs` drives overlapping requests: selecting nodes while a linked section loads, and a Refresh that ends after the reader moved to another article.

## Gotchas

- `journeys/reader.mjs` saves the article to a node, which starts one Source Claim prefetch (a Claude call). Launch with `ANTHROPIC_BASE_URL=http://127.0.0.1:9` to keep it from reaching a model.
- An article is cached in the run's database after its first fetch. A second open of the same title proves the cache, not the fetch.
- `Open on Wikipedia` in the `Article options` menu opens a new tab on the external site. Do not follow it.
