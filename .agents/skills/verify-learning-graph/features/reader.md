# Wikipedia reader

The left pane is a Wikipedia reader. A user searches for a title, opens the article (fetched from Wikipedia, then cached in SQLite), and moves back and forward through their history. They can add the open article as a node, or select a phrase and either add it as a node or attach it as a source passage to the next Note.

## Sub-features

- `search` suggests titles as the user types in the `Search Wikipedia` combobox. ArrowUp and ArrowDown move through the suggestions, and Enter opens one.
- `open-article` renders the article. Links inside it open other articles in the reader.
- `history` steps through opened articles with the `Back` and `Forward` buttons.
- `article-node` adds the open article as a node with the `Node` button (title `Add "<Title>" as a node`). If the node already exists, the button reads `In graph` and selects that node.
- `selection-node` adds a selected phrase of 80 characters or fewer as a node with `Add as node`.
- `refresh` fetches the current revision again with the button titled `Fetch the current version from Wikipedia`.

## How to get to it (user POV)

- Type in `Search Wikipedia` at the top of the left pane.
- On a node that has an article, click the article button in the node panel (title `Open “<Title>” in the reader`).

## Driving it with Playwright

Preconditions:

- A fresh run, and doctor reports no `FAIL`.
- Network access to `en.wikipedia.org`. Expect 429 responses if many searches run quickly. The UI reports them as rate-limit messages.

Steps (not yet driven):

- **Search.** `getByRole('combobox')` (placeholder `Search Wikipedia`): fill a known title. Wait for `getByRole('option', { name: /<Title>/ })`.
- **Open.** Click the option. The article heading renders, and the empty-state text `Search for a Wikipedia article to start reading.` is gone. `GET /api/articles/<Title>` returns the cached article.
- **History.** Open a second article by clicking a link in the first. Then `getByRole('button', { name: 'Back' })` (title `Back`) returns to the first article.

## Gotchas

- An article node starts Claude component extraction (`prefetchComponents`) as soon as its Notes are listed. Adding a node with `Node` or `Add as node` on a real article therefore uses the user's Claude subscription. Drive those two steps only when the task is about them.
- An article is cached in the run's database after its first fetch. A second open of the same title proves the cache, not the fetch.
- The `Open on Wikipedia` link opens a new tab on the external site. Do not follow it.
