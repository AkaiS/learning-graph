# Web Sources

A user reads a web article that is not on Wikipedia and writes Notes on it. Desktop and phone open it by pasting a link into the reader search. The first Note saves a copy of the page (a Web Source). Each Note is judged against that copy and can be linked to any number of Concept Nodes, new or existing. A linked Note makes the Web Source appear under the concept's `Articles`, and `Show verified sections` paints the quotes that correct Notes cite in the reader. A PDF is uploaded from `Sources` and then behaves like any other Web Source.

## Sub-features

- `preview`: a pasted link opens `?preview=<url>` with nothing saved. `GET /api/web-sources` stays `[]`.
- `wikipedia-link`: a pasted Wikipedia link offers `Open “<Title>”` (description `Wikipedia article`) and no `Preview web article` option.
- `first-note-saves`: the first Note on an unsaved page saves the Web Source (`server_fetch`) and then the Note. The URL changes from `?preview=` to `?src=<id>`.
- `save-stays-put`: a save (the `Save` button, a first Note, or the phone quick note) that ends after the reader left that preview does not navigate. The page is still saved.
- `link-concepts`: the Note's `ConceptCombobox` (placeholder `Link concepts…`, then `Add concept…` once one is linked; input `Search or create concept`) toggles existing Concept Nodes as options and creates a new one with the `Create “<term>”` option. Linked concepts show as chips with an `Unlink <term>` button. The new one has `articleTitle: null` and `autoResolveWikipedia: false`.
- `matching-articles`: a linked Note lists the Web Source under the concept's `Articles (N)` with `1 note`, whatever its verdict. A correct Judgment adds the verified count, and the row then opens the reader at `?src=<id>&verified=<nodeId>`; with 0 verified Notes it opens `?src=<id>`.
- `verified-highlight`: `CSS.highlights.get('lg-verified')` holds the cited ranges and the cited blocks carry `data-lg-verified="true"`. `Verified · N` shows under the title only while they are painted, and clears them. `Hide verified sections` and `Show verified sections` in the `Article options` menu clear and restore them.
- `phone-quick-note`: the `Add note` pill opens `QuickNoteComposer` in Web Source mode (`Note on this page`).
- `sources-page`: `Sources` in the reader's `Menu` (an icon button in the top bar on phone) opens `SourcesPage`, which lists every Source (see [sources.md](./sources.md)). An article whose Notes link no Concept Node is listed first with a `N unlinked note(s)` badge. The pills `All`, `No concept yet` and one per Domain filter the list. The row of a web page or PDF has `Delete <title>`, which asks for confirmation when the article has Notes.
- `pdf-upload`: `Upload PDF` in `Sources` (desktop and phone) reads `Reading PDF…` while it works, then opens the PDF at `?src=<id>`. In the `Article options` menu, `Open original` has the second line `PDF · <N> pages · text layer` or `· OCR` and opens the stored file (`/api/web-sources/<id>/pdf`). Uploading the same file again opens the saved PDF and adds no row. A refused file shows its reason in `Sources`, such as `The file is not a PDF`. Deleting the PDF also deletes its file and its search index.
- `pdf-parser`: a PDF with a usable text layer is parsed in the API. A scanned, two-column or math-heavy one goes to the OCR sidecar at `PDF_PARSER_URL` (`services/pdf-parser`; the rules are in `server/pdf/gate.ts`). When the sidecar is unset or fails, the reader shows the text layer with an amber warning that starts `The PDF needed the OCR sidecar`.
- `reading-position`: a Note on a saved Web Source stores `notes.reading_block_id`, the paragraph or list item nearest the middle of the reader when it is saved. With a PDF open, the node panel's `Questions` tab shows `Answered from: <title>`, and the Question stores `questions.source_doc_id` and the `source_section_id` of that block. An ordinary web page shows no chip there, and its Questions store neither.

## How to get to it (user POV)

- Desktop: paste a link into `Search Wikipedia or paste a link`, choose `Preview web article`. The reader toolbar has `Notes` (opens `Notes on this page` in the right panel). `Article options` at the end of the title row has `Open original` (second line: where and when it was captured) and, once a correct Note cites the page, `Show verified sections`. The composer placeholder is `Write what you understood from this page…`; Enter or `Save` saves.
- Desktop concept: select the node in the graph. Its panel shows `Articles (N)` with one row per article.
- Phone: on the Read screen, paste a link into `Search Wikipedia or paste a link` and tap `Preview web article`. The meta line under the title has `Notes on this page`, `Verified · N` while the sections are painted, and `Article options`. The `Add note` pill opens the docked composer, saved with `Save note`. `ConceptCombobox` is the same chips input as desktop, with 16px input text and 44px rows; Escape or a tap outside closes its list. Graph screen → tap the node → `ConceptSheet` → `Articles (N)`.

## Driving it with Playwright

Preconditions:

- Launch with `LG_ALLOW_LOCAL_FETCH=1 $S/scripts/launch.sh <RUN_ID>`. The API then fetches pages on 127.0.0.1 (and nothing else private). `instance.env` records the value, and `startFixture(run)` refuses to start without it. Never set it on an instance other people can reach.
- `scripts/webFixture.mjs` `startFixture(run)` serves the `Harness Engineering` article on `http://127.0.0.1:<free port>/posts/harness-engineering` (`url`) and the same body titled `Golden Set Upkeep` on `/posts/golden-set-upkeep` (`secondUrl`). `QUOTES` are two verbatim sentences of both.
- `stubNoteJudge(context, run, step)` routes `POST /api/notes/*/judge` for every page and frame in the context, so no journey calls Claude. For each call it inserts a `correct` `judgments` row into the run's SQLite file with verdict `stub.verdict` (default `correct`) citing `stub.quotes` in the Note's Web Source (`paragraphId` `lgp-<n>`, `sectionTitle` as `server/articleText.ts` names it, `webSourceId`), and answers with that Judgment. A Note with no Web Source gets a `not_addressed` row that cites nothing, so saving a Note on a Concept Node logs no console error. This is a named precondition: the judge verdict is arranged, everything else is driven through the UI.
- Phone: the existing concept `Qzxv harness checks` is arranged with `POST /api/nodes` (`articleTitle: null`, `autoResolveWikipedia: false`). Desktop adds it with `New concept`.

Journeys (one fresh instance each):

- `journeys/web-sources-desktop.mjs` (1280×800): preview, unlinked Note, link one existing and one created concept, `Articles (1)` row, reader with `?verified=<nodeId>` painted, verified sections off and on, Wikipedia link option.
- `journeys/web-sources-regressions.mjs` (1280×800): arranges 4 concepts in one Domain and an edge through the API, then drives the regression fixes: `Sources` order and `No concept yet` / Domain filters; two concepts picked while the first `PATCH /api/notes/*` is held 250 ms both persist (Finding 7); `Notes` replaces a selected edge's `EdgePanel` (Finding 10); an `Articles` row with 0 verified Notes keeps `?verified=` off its node and `Show verified sections` with `1 cited by your correct notes` in the `Article options` menu (Finding 13); deleting a Concept Node moves its article under `No concept yet` without a reload (Finding 9); deleting the open Web Source from `Sources` drops `?src=`, the Note, the `Articles` row and the `Checked against:` chip, and the next Node note saves (Finding 8). It fails on any browser console error.
- `journeys/web-sources-phone.mjs` (390×844, touch): pasted-link preview, first Note from the `Add note` pill saves the page, `ConceptCombobox` chips, Graph screen `ConceptSheet` row, Read screen painted, meta-line toggle.
- `journeys/web-source-save-races.mjs` (1280×800, then 390×844 touch): holds each save response, moves to another page, and checks the reader stays there; also checks that a save with no move opens `?src=`.
- `journeys/reading-position.mjs` (1280×800, then 390×844 touch): uploads an 80,000-character PDF with 10 sections built by `server/testPdf.ts`, wheels to a different section before each save, and compares the stored block and section with what is on screen: a Note from `Notes on this page`, a Note and a Question from the node panel, a Question with an ordinary web page open, and a Note from the phone `Add note` pill. It also calls `sectionWindow` on the run's database with and without the saved block. It stubs `POST /api/questions/*/answer` too.
- `journeys/pdf-upload.mjs` (1280×800): launch with `PDF_PARSER_URL=http://127.0.0.1:<free port> $S/scripts/launch.sh <RUN_ID>`; `LG_ALLOW_LOCAL_FETCH` is not needed. The journey starts a stub sidecar on that port that answers `POST /parse` with fixed Markdown, so it proves the upload, the reader and the delete, not the OCR itself. It uploads a PDF with no text layer, checks the KaTeX formulas, `Open original`, the search index rows, a judged Note, a second upload of the same file, a refused file, and that the delete leaves no row and no file. A phone pass (412×915, touch) then uploads a refused file and the PDF from `Sources`, and checks that the reader opens it.

Not driven: a password-protected PDF, and the fallback warning.

Read back: `GET /api/web-sources` (`linkedNodeIds`, `unlinkedNoteCount`), `GET /api/nodes/<id>/notes`, `GET /api/web-sources/<id>/notes` (`nodeIds`), `GET /api/web-sources/<id>` (saved HTML), `GET /api/graph` (`autoResolveWikipedia`, `articleTitle`), `GET /api/nodes/<id>/articles`.

## Gotchas

- Desktop: a node selected by `Add` stays selected, so clicking it again does not close `Notes on this page`. Close the panel (`Close notes on this page`) first. Fit the view (`.react-flow__controls-fitview`): the reader narrows the graph and the node can sit off-screen.
- The fixture's `<title>` is the stored Web Source title; keep it equal to `ARTICLE_TITLE`.
- The `Checked · Correct` chip from the phone composer was still over the reader after Graph → Read in the phone run, so it can cover text in later screenshots.
