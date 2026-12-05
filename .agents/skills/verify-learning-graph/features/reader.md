# Wikipedia reader

The left pane is a Wikipedia reader. A user searches for a title, opens the article (fetched from Wikipedia, then cached in SQLite), and moves back and forward through their history. They can add the open article as a node, or select a phrase and add it as a node.

## Sub-features

- `search` suggests titles as the user types in the `Search Wikipedia` combobox. ArrowUp and ArrowDown move through the suggestions, and Enter opens one.
- `open-article` renders the article. Links inside it open other articles in the reader.
- `history` steps through opened articles with the `Back` and `Forward` buttons.
- `article-node` adds the open article as a node with the `Node` button (title `Add "<Title>" as a node`), selects it and centres the graph on it.
- `in-graph`: when a node has this article, or is article-less and its term matches the title (case-insensitive), the button reads `In graph` (title `Select this node`). Clicking it switches to a Domain that holds the node if the shown one does not (which also tidies), selects the node, centres the graph on it, and on phone goes to the Graph screen.
- `selection-node` adds a selected phrase of 80 characters or fewer as a node with `Add as node`. The node is centred but not selected.
- `refresh` fetches the current revision again with the `Refresh` button (title `Fetch the current version from Wikipedia`, label `Refreshing…` while loading).

## How to get to it (user POV)

- Type in `Search Wikipedia` at the top of the left pane.
- On a node that has an article, click the article button in the node panel (title `Open “<Title>” in the reader`).

## Driving it with Playwright

Preconditions:

- A fresh run, and doctor reports no `FAIL`.
- Network access to `en.wikipedia.org`. Expect 429 responses if many searches run quickly. The UI reports them as rate-limit messages.

Steps:

- **Search.** Fill a known title into `getByRole('combobox', { name: 'Search Wikipedia' })`, then wait for `getByRole('option', { name: /<Title>/ })`. Pass the name: once a Domain exists, a bare `getByRole('combobox')` also matches the header `Domain` select.
- **Open.** Click the option. The article heading renders, and the empty-state text `Search for a Wikipedia article to start reading.` is gone. `GET /api/articles/<encodeURIComponent(Title)>` returns the cached article.
- **In graph.** Arrange an article-less node whose term is the title through `POST /api/nodes` before the page load. Pan it out of view, click `getByRole('button', { name: 'In graph', exact: true })`, and check that the node's box centre is within 12 px of the graph pane's centre and `Concept name` shows the term.
- **History.** Open a second article by clicking an internal `./` link in the first. Then `getByRole('button', { name: 'Back', exact: true })` returns to the first article, and `getByRole('button', { name: 'Forward', exact: true })` returns to the second.
- **Refresh.** Click `getByRole('button', { name: 'Refresh' })` and wait for `Already the latest revision` or `Updated to the latest revision`.

Driven end to end by `journeys/reader.mjs` (search, open, `In graph` centring, internal link, Back/Forward, Refresh). `Node` and `Add as node` are not driven by `reader.mjs`.

## Gotchas

- Always pass `{ exact: true }` when locating the `Back` button (`getByRole('button', { name: 'Back', exact: true })`). Without `exact: true`, Playwright's substring matching also matches the header's `Feedback` button and fails strict mode.
- Clicking `Node` creates a node with `articleTitle` set, which immediately starts Claude Source Claim extraction (`prefetchSourceClaims`) on `POST /api/nodes`. Drive `Node` only when the task is about that feature.
- `Add as node` creates the node with `articleTitle: null`, but the `POST /api/edges/suggest` that follows every add writes the top Wikipedia search result into `articleTitle`. A real phrase is usually linked within seconds. That write does not start `prefetchSourceClaims`, so it calls no Claude; opening the node's Notes later does.
- An article is cached in the run's database after its first fetch. A second open of the same title proves the cache, not the fetch.
- The `Open on Wikipedia` link opens a new tab on the external site. Do not follow it.
