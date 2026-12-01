# Wikipedia reader

The left pane is a Wikipedia reader. A user searches for a title, opens the article (fetched from Wikipedia, then cached in SQLite), and moves back and forward through their history. They can add the open article as a node, or select a phrase and either add it as a node or attach it as a source passage to the next Note.

## Sub-features

- `search` suggests titles as the user types in the `Search Wikipedia` combobox. ArrowUp and ArrowDown move through the suggestions, and Enter opens one.
- `open-article` renders the article. Links inside it open other articles in the reader.
- `history` steps through opened articles with the `Back` and `Forward` buttons.
- `article-node` adds the open article as a node with the `Node` button (title `Add "<Title>" as a node`). If the node already exists, the button reads `In graph` and selects that node.
- `selection-node` adds a selected phrase of 80 characters or fewer as a node with `Add as node` (unlinked, `articleTitle: null`).
- `attach-passage` attaches a selected passage to the next Note with `Attach to note`.
- `refresh` fetches the current revision again with the `Refresh` button (title `Fetch the current version from Wikipedia`, label `Refreshing…` while loading).

## How to get to it (user POV)

- Type in `Search Wikipedia` at the top of the left pane.
- On a node that has an article, click the article button in the node panel (title `Open “<Title>” in the reader`).

## Driving it with Playwright

Preconditions:

- A fresh run, and doctor reports no `FAIL`.
- Network access to `en.wikipedia.org`. Expect 429 responses if many searches run quickly. The UI reports them as rate-limit messages.

Steps:

- **Search.** `getByRole('combobox')` (placeholder `Search Wikipedia`): fill a known title. Wait for `getByRole('option', { name: /<Title>/ })`.
- **Open.** Click the option. The article heading renders, and the empty-state text `Search for a Wikipedia article to start reading.` is gone. `GET /api/articles/<encodeURIComponent(Title)>` returns the cached article.
- **History.** Open a second article by clicking an internal `./` link in the first. Then `getByRole('button', { name: 'Back', exact: true })` returns to the first article, and `getByRole('button', { name: 'Forward', exact: true })` returns to the second.
- **Refresh.** Click `getByRole('button', { name: 'Refresh' })` and wait for `Already the latest revision` or `Updated to the latest revision`.

Driven end to end by `journeys/reader.mjs` (search, open, internal link, Back/Forward, Refresh). `Node`, `Add as node`, and `Attach to note` are not driven by `reader.mjs`.

## Gotchas

- Always pass `{ exact: true }` when locating the `Back` button (`getByRole('button', { name: 'Back', exact: true })`). Without `exact: true`, Playwright's substring matching also matches the header's `Feedback` button and fails strict mode.
- Clicking `Node` creates a node with `articleTitle` set, which immediately starts Claude component extraction (`prefetchComponents`) on `POST /api/nodes` (and again on Notes load). Drive `Node` only when the task is about that feature. By contrast, `Add as node` on a text selection creates an unlinked node (`articleTitle: null`) and does not trigger Claude unless an article is linked later.
- An article is cached in the run's database after its first fetch. A second open of the same title proves the cache, not the fetch.
- The `Open on Wikipedia` link opens a new tab on the external site. Do not follow it.
