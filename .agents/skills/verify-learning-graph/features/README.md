# Learning Graph verification map

This directory is the maintained list of Learning Graph's user-facing features and how to verify each one. Read this index before you drive the app. Then use the matching feature file as the recipe.

## Baseline preconditions

- A run launched with `scripts/launch.sh`. The app is at `WEB_URL` (default `http://localhost:5273`) and the API at `API_URL` (default `http://localhost:3101/api`). Both values are in `RUN_DIR/state/instance.env`.
- `scripts/doctor.sh RUN_DIR` prints no `FAIL` line.
- The database starts empty: 0 nodes, 0 edges, 0 domains. There is no login.
- Never drive the user's instance on 5173 or 3001.

## Driving conventions

- Start each journey from the page load at `WEB_URL`.
- Locate elements by role and accessible name, placeholder, or visible text, using the strings in the feature files. Graph nodes, edges and the viewport are the exception: graph nodes have `role="group"` and no accessible name, so reach them only through `graph(page)` in `scripts/graph.mjs`. No journey uses a renderer class name directly.
- Concept terms for fixtures start with `Qzxv`. Wikipedia has no match for them, so nodes stay article-less and no Claude call starts.
- Copy quoted UI strings exactly. Some contain typographic characters: `…`, `“ ”`.

## Proof and skip reporting

- Capture a screenshot and an ARIA snapshot after each user action that changes state.
- Read the stored result back through a `GET` on the API and save the JSON. The UI alone is not proof.
- Record which entry point you used. Do not report an entry point as verified when you drove a different one.
- If you skip a path because it calls Claude or Wikipedia, report it as skipped and give that reason.

## Feature entry contract

Each feature file starts with an H1 and one paragraph that describes the behavior. It then has exactly four H2 sections, in this order: `Sub-features`, `How to get to it (user POV)`, `Driving it with Playwright`, `Gotchas`.

## Features

- [Concepts and notes](./concept-notes.md): add a concept from the graph toolbar, write Notes and Questions, delete an entry, rename it from `Node settings`, and check that they persist; pending AI results survive a node panel remount. Journeys: `journeys/concept-notes.mjs`, `journeys/concept-sheet.mjs` (phone), `journeys/nodepanel-ai-persistence.mjs`. **Verified.**
- [Wikipedia reader](./reader.md): search, open an article, show its node with `Show in graph`, navigate back and forward, refresh. Journeys: `journeys/reader.mjs`, `journeys/reader-races.mjs`. **Verified.**
- [Sources](./sources.md): save an article as a Source, make a concept from it, bind several Sources to one concept, unbind the primary; the reader names where the article is saved and lets the learner change it (a panel on desktop, a concept field on phone). Journeys: `journeys/sources.mjs`, `journeys/save-destination.mjs` (each desktop, then phone). **Verified.**
- [Edges and graph views](./edges.md): connect two concepts, describe, reverse and delete the edge, switch between `My edges` and `Prerequisites`. Journey: `journeys/edges.mjs`. **Verified.**
- [Practice](./practice.md): fail then pass a Recall challenge, and check the ts-fsrs card and review date it stores. Calls Claude and Wikipedia. Journey: `journeys/practice.mjs`. Opening, closing, reloading and grading with stubbed challenges, on phone and desktop: `journeys/challenge-history.mjs`. **Verified.**
- [Domains](./domains.md): pick a Domain in the `Domain: <name>` switcher and check that the graph is tidied around the Domain's center. Journeys: `journeys/domains.mjs`, `journeys/domains-phone.mjs`, `journeys/domains-dialog.mjs`. **Verified.**
- [Graph canvas](./graph.md): add placement, select and edge highlight, drag, delete keys, pan and zoom, pinch, fit, the Prerequisites view, node status styles and Mastery badges. Journeys: `journeys/graph-desktop.mjs`, `journeys/graph-prerequisites.mjs`, `journeys/graph-styles.mjs`, `journeys/graph-phone.mjs`. **Verified.**
- [Phone layout](./phone.md): one screen at a time in a touch viewport, bottom bar, bookmark in the reader's top bar, `Note` pill, `ConceptSheet`, Connect, edge define sheet, Back between articles. Journeys: `journeys/phone.mjs`, `journeys/phone-connect-define.mjs`. **Verified.**
- [Web Sources](./web-sources.md): preview a pasted link, write and link Notes, `Articles` on a concept, `Verified` highlights, the Chrome side panel and course pages, PDF upload, and the reading position saved with Notes and PDF Questions. Journeys: `journeys/web-sources-desktop.mjs`, `journeys/web-sources-phone.mjs`, `journeys/web-sources-regressions.mjs`, `journeys/web-source-save-races.mjs`, `journeys/web-sources-sidepanel.mjs`, `journeys/pdf-upload.mjs`, `journeys/reading-position.mjs`. **Verified** (judge, answer and OCR sidecar stubbed).
- [Tutor workspace](./tutor.md): the desktop prototype at `?mode=tutor`: experiment, chat with canned replies, reference sidebar and lock. Journey: `journeys/tutor.mjs`. **Verified.**
- [URL routing and reload](./routing.md): URL params and hash, Back/Forward through articles only, and what a reload restores (scroll, selection, tab, drafts) on desktop and phone. Journeys: `journeys/reload-routing.mjs`, `journeys/challenge-history.mjs`. **Verified.**

Not driven by any journey: the To do sections of the Practice list, Practice due reviews, edge challenges and the articulate and apply modes, real PDF OCR, automatic prerequisite suggestions, the `Check` judgment, `Check understanding` and its gap checks with real Claude, and Question answering. The `Check` judgment, `Check understanding`, Question answering and Practice grading call the Claude Agent SDK. Prerequisite suggestions (`POST /api/prerequisites/suggest`) fetch Wikipedia articles and call no Claude.
