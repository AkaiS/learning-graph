---
name: verify-learning-graph
description: Launch an isolated Learning Graph instance (Vite React web UI + Hono API on a fresh SQLite file), drive user journeys in a headless browser, and keep screenshot, ARIA and API evidence. Use to confirm a change to the reader, graph, or node panel works in the real app, not only in typecheck or evals.
---

# Verify Learning Graph

Learning Graph is a web UI. The browser page at the Vite port is the primary interface. The Hono API under `/api` is the secondary interface, and you use it only to read back stored state as proof. There is no CLI.

Every run gets its own directory `.verify-runs/<RUN_ID>/` (gitignored):

- `state/` holds the SQLite file, PIDs, logs and `instance.env`. `scripts/stop.sh` deletes it.
- `evidence/` holds screenshots, ARIA snapshots, API JSON and journey logs. Nothing deletes it.

All paths below are relative to the repository root. `S=.agents/skills/verify-learning-graph`.

## Never touch the user's instance

The user's own `npm run dev` listens on 5173 (web) and 3001 (API) and writes `data/learning-graph.db`. Do not drive it, stop it, or read or write that database. Verification runs default to web 5273 and API 3101 and set `LG_DB_PATH` to the run's own file. If you need a second concurrent run, set `VERIFY_WEB_PORT` and `VERIFY_API_PORT` to other free ports.

## One-time setup

```bash
nvm use            # .nvmrc pins Node 24; package.json requires node >= 24
node -v            # must print v24 or later
npm ci             # a fresh worktree has no node_modules
$S/scripts/setup-browser.sh
```

If `node -v` still prints an older version after `nvm use`, another `node` comes first on `PATH`. Run `export PATH="$NVM_BIN:$PATH"`.

Every later command (`launch.sh`, the journeys) must run under that Node: `launch.sh` starts the API and Vite with the `npx` on `PATH`.

This installs `playwright-core@1.65.1` into `.verify-runs/.tools/`. It does not change `package.json`. The journeys drive the installed Google Chrome (`channel: 'chrome'`, headless), so no browser download is needed. The script fails if Chrome is missing (`/Applications/Google Chrome.app`, or `/opt/google/chrome/chrome` on Linux). The exception is `journeys/web-sources-sidepanel.mjs`: Chrome stable ignores `--load-extension`, so it needs Playwright's own Chromium. Install it once with `node .verify-runs/.tools/node_modules/playwright-core/cli.js install chromium`.

## Launch

```bash
$S/scripts/launch.sh verify-$(date +%s)
```

The script:

1. Refuses to start if the web or API port is already listening.
2. Starts the API with the same loader and instrumentation flags as `npm run dev:api`, but without `watch`, and with `LG_DB_PATH=<run>/state/learning-graph.db`, `API_PORT`, and `LOGFIRE_ENVIRONMENT=verify`. That environment name keeps the run's traces separate in Logfire.
3. Starts `vite --port <web> --strictPort` with `API_PORT` set, so the `/api` proxy in `vite.config.ts` targets this run's API.
4. Waits up to 60 s for readiness. Readiness means `GET /api/graph` answers on the API port, answers again through the web proxy, and the web port serves `index.html`. The migrations in `server/db.ts` run before the API listens, so the first `/api/graph` response means the schema is ready.
5. Prints the run directory on its last line. Pass it to every later command as `RUN_DIR`.

For the Web Source journeys, launch with `LG_ALLOW_LOCAL_FETCH=1 $S/scripts/launch.sh <RUN_ID>`. The API then fetches pages on 127.0.0.1, so `scripts/webFixture.mjs` can serve the article; `instance.env` records the value. Leave it unset for every other run, and never set it on an instance other people can reach.

For `journeys/pdf-upload.mjs`, launch with `PDF_PARSER_URL=http://127.0.0.1:<free port> $S/scripts/launch.sh <RUN_ID>`. The journey starts a stub OCR sidecar on that port; `instance.env` records the value.

A fresh database has 0 nodes, 0 edges and 0 domains. There is no seed data and no login. Each journey creates its own fixtures.

## Doctor

```bash
$S/scripts/doctor.sh "$RUN_DIR"
```

This check is read-only. It prints the run id, git revision and database path. It then checks that both recorded PIDs are alive, that the process listening on each port descends from this run's PID, that the API log names this run's port, that `/api/graph` answers directly and through the proxy with identical bodies, and it prints the node, edge and domain counts. Run it before driving, and again whenever behavior surprises you. A `FAIL` line means stop and read `state/api.log` and `state/web.log`.

## Drive

The required capability is a browser control that can navigate, fill fields, click by accessible role and name, take screenshots, and dump ARIA snapshots. The proven control is Playwright (`scripts/lib.mjs`). Journeys are Node scripts that take `RUN_DIR`:

```bash
node $S/journeys/concept-notes.mjs "$RUN_DIR"
node $S/journeys/phone.mjs "$RUN_DIR"
```

`phone.mjs` drives the phone layout. Pass page options such as a touch viewport as the third argument to `session()` in `scripts/lib.mjs`.

To gate a change to the graph renderer, run the four `graph-*.mjs` journeys plus `edges.mjs`, `domains.mjs`, `reader.mjs` and `phone.mjs` (see `features/graph.md`).

Journeys interfere through shared state: `domains.mjs` creates Domains, and after a reload the app shows the first Domain, which hides nodes that other journeys add. To run several journeys, give each its own instance (launch, doctor, journey, stop).

Each journey creates fixed `Qzxv` terms. Different journeys can share one instance, but running the same journey twice on one instance fails on duplicate terms: launch a fresh instance to re-run one.

Exit code 0 means every expectation held. `evidence/<feature>/journey.log` ends with `RESULT pass` or `RESULT fail`. On a failure the script saves `NN-failure.png` and `NN-failure.aria.yml`.

For a bug that depends on the order in which replies arrive, use `src/App.sync.test.tsx` first. It mounts the real `App` against the real server, holds every reply, and checks that the screen ends equal to a fresh load. `npm test` runs its named scenarios and `npm run test:sync` adds random runs. It covers desktop Notes, Questions and Tidy. The side panel, the phone layout and model replies need a journey.

For a journey that has no script yet, follow the feature file in `features/` and write a script in `journeys/` on the model of `concept-notes.mjs`. Use `getByRole`, `getByPlaceholder` and `getByText` with the strings listed in the feature file. The one exception is the graph: reach nodes, edges and the viewport only through `graph(page)` and `touch(page)` in `scripts/graph.mjs`. Tidy, Fit View and centring animate the viewport for about a second; call `graph(page).settle()` before measuring node boxes after one of them (`connect` does this itself). That file holds every renderer-specific selector, so a renderer swap rewrites it and leaves the journeys alone. When a journey needs a new graph action, add a function there.

An alternative control is the T3 Code `preview_*` tools on `http://localhost:<web port>`. `preview_evaluate` works on a hidden tab. `preview_snapshot` and `preview_act` fail with "not producing screenshot frames" unless the T3 Code window is visible. Do not use the T3 preview tools unless the window is visible.

Read `features/README.md` before driving. It holds the feature index and its conventions.

## Evidence

Each journey writes to `RUN_DIR/evidence/<feature>/`:

- `NN-<step>.png` and `NN-<step>.aria.yml`: one pair per captured state, numbered in order.
- `api_<route>.json`: the stored state read back through the API after the UI journey. Every journey must read back what the UI wrote. A visible toast is not enough proof.
- `journey.log`: the steps, browser console errors, page errors, and the result.

`stop.sh` copies `api.log` and `web.log` into `evidence/`.

Do not create state through `POST /api/...` and then claim that a UI journey works. Use the API only to read state back, or to arrange a precondition that the feature file names as such.

## External calls a journey can trigger

- **Wikipedia.** Wikipedia search, article fetch and redirect resolution are real requests to `en.wikipedia.org`. Adding any node runs `POST /api/edges/suggest`, which searches Wikipedia for every node that has no article and was not created with `autoResolveWikipedia: false`.
- **Claude Agent SDK (the user's subscription).** These actions start Claude calls:
  - creating or linking a node with an `articleTitle` (`prefetchSourceClaims`), which includes `New concept` on a Wikipedia Source and binding one to a concept that has no article. Saving to Sources alone starts no Claude call
  - saving a Note (`prefetchGapCheck` + automatic `judge`), saving an Edge description (automatic `judge`), or saving a Question (automatic `answer`) on a node that has or matches a Wikipedia article
  - saving a Note through `POST /api/nodes/:id/notes` on a node with an article starts a background understanding check (`prefetchUnderstandingCheck`)
  - `Check`, `Check understanding`, `Answer` / `Re-answer`, and Practice grading

  The Web Source journeys route `POST /api/notes/*/judge` to `stubNoteJudge` in `scripts/webFixture.mjs`, which writes a `correct` `judgments` row instead of calling Claude.

  To run a journey that only starts prefetches without using the subscription, launch with `ANTHROPIC_BASE_URL=http://127.0.0.1:9 $S/scripts/launch.sh <RUN_ID>`. The Claude process then retries an address nothing listens on, and no Source Claims are stored. Do not use it for a journey that waits for a Claude answer.

  Use concept terms with no Wikipedia match (the journeys use terms that start with `Qzxv`). With such a term, the node keeps `articleTitle: null` and no Claude call starts (automatic `judge`/`answer` calls return HTTP `502` with no source article). Run a journey that calls Claude only when the task is about that feature.

## Cleanup

```bash
$S/scripts/stop.sh "$RUN_DIR"
ls "$RUN_DIR/evidence"
```

`stop.sh` kills only the process trees of the two PIDs recorded in `state/`, copies the logs to `evidence/`, and deletes `state/`, including the SQLite file. That database is the only place fixtures exist, so deleting it is the fixture cleanup. Confirm with `lsof -nP -iTCP:<port> -sTCP:LISTEN` that both ports are free and that 5173 and 3001 are still in use if they were before. Then confirm that the evidence files you report still exist. Remove `.verify-runs/<RUN_ID>/` only when the user no longer needs the evidence. `.verify-runs/.tools/` stays for the next run.

## Helpers

| Script | Invocation | Exercised |
| --- | --- | --- |
| `scripts/setup-browser.sh` | once per machine | yes |
| `scripts/launch.sh [RUN_ID]` | env `VERIFY_WEB_PORT`, `VERIFY_API_PORT`, `LG_ALLOW_LOCAL_FETCH`, `PDF_PARSER_URL` | yes |
| `scripts/doctor.sh RUN_DIR` | read-only | yes |
| `scripts/stop.sh RUN_DIR` | | yes |
| `scripts/ci.sh` | runs the journeys that CI runs on every PR, each on its own instance; no model calls | yes |
| `scripts/lib.mjs` | imported by journeys: `session()` gives `capture`, `api` (read back) and `arrange` (an API precondition); `openMenuItem` and `waitForPracticeCount` for the desktop `Menu`; `articleOption(page, name)` opens the reader's `Article options` menu and returns an item | yes |
| `scripts/graph.mjs` | imported by journeys: `graph(page)` (including `settle()`), `touch(page)` | yes |
| `journeys/concept-notes.mjs RUN_DIR` | | yes |
| `journeys/concept-sheet.mjs RUN_DIR` | touch viewport; arranges a node through the API | yes |
| `journeys/edges.mjs RUN_DIR` | | yes |
| `journeys/reader.mjs RUN_DIR` | one Claude prefetch | yes |
| `journeys/sources.mjs RUN_DIR` | desktop, then touch viewport; four or more Claude prefetches | yes |
| `journeys/save-destination.mjs RUN_DIR` | desktop, then touch viewport; arranges Domains and 400 nodes through the API; launch with `ANTHROPIC_BASE_URL=http://127.0.0.1:9` | yes |
| `journeys/reader-races.mjs RUN_DIR` | stubs article responses to control when each arrives; arranges nodes through the API | yes |
| `journeys/nodepanel-ai-persistence.mjs RUN_DIR` | intercepts AI routes | yes |
| `journeys/domains.mjs RUN_DIR` | arranges domains through the API | yes |
| `journeys/domains-phone.mjs RUN_DIR` | touch viewport; arranges domains through the API | yes |
| `journeys/domains-dialog.mjs RUN_DIR` | desktop, then touch viewport; arranges domains through the API | yes |
| `journeys/practice.mjs RUN_DIR` | calls Claude and Wikipedia | yes |
| `journeys/challenge-history.mjs RUN_DIR` | touch and desktop viewports; challenge, search and article requests stubbed; no Claude or Wikipedia | yes |
| `journeys/phone.mjs RUN_DIR` | touch viewport; one Claude prefetch | yes |
| `journeys/phone-connect-define.mjs RUN_DIR` | touch viewport; arranges nodes, Notes and an edge through the API | yes |
| `journeys/reload-routing.mjs RUN_DIR` | desktop and touch viewports; one Claude prefetch | yes |
| `journeys/graph-desktop.mjs RUN_DIR` | arranges nodes and edges through the API; one Wikipedia search | yes |
| `journeys/graph-prerequisites.mjs RUN_DIR` | inserts prerequisite rows with `sqlite3` | yes |
| `journeys/graph-styles.mjs RUN_DIR` | writes the run's SQLite file with `sqlite3` | yes |
| `journeys/graph-phone.mjs RUN_DIR` | touch viewport; CDP multi-touch | yes |
| `journeys/tutor.mjs RUN_DIR` | no Claude, no Wikipedia | yes |
| `scripts/webFixture.mjs` | imported by journeys: `startFixture(run)`, `stubNoteJudge(context, run, step)`, `storeJudgment(run, judgment)`, `sqliteRows` | yes |
| `journeys/verdict-wording.mjs RUN_DIR` | needs `LG_ALLOW_LOCAL_FETCH=1`; desktop, then 390 and 360 px touch viewports; arranges Notes and an edge through the API and their Judgments with `sqlite3`; judge and Challenge answer stubbed | yes |
| `journeys/web-sources-desktop.mjs RUN_DIR` | needs `LG_ALLOW_LOCAL_FETCH=1`; judge stubbed | yes |
| `journeys/web-sources-regressions.mjs RUN_DIR` | needs `LG_ALLOW_LOCAL_FETCH=1`; arranges nodes, a Domain and an edge through the API; judge stubbed; fails on any console error | yes |
| `journeys/web-sources-phone.mjs RUN_DIR` | needs `LG_ALLOW_LOCAL_FETCH=1`; touch viewport; judge stubbed | yes |
| `journeys/web-source-save-races.mjs RUN_DIR` | needs `LG_ALLOW_LOCAL_FETCH=1`; holds save responses; desktop and touch viewports; judge stubbed | yes |
| `scripts/extension.mjs` | imported by journeys: `extensionBrowser(run, dir)` loads `dist-extension/` in Playwright's Chromium and clicks its toolbar button | yes |
| `scripts/portalFixture.mjs` | imported by journeys: `servePortal(context)` answers every `nasm.org` request with an invented course page | yes |
| `journeys/web-sources-sidepanel.mjs RUN_DIR` | needs `npm run build:extension`; the built extension in Chrome's real side panel; judge stubbed | yes |
| `journeys/pdf-upload.mjs RUN_DIR` | needs `PDF_PARSER_URL` on a free local port; starts a stub OCR sidecar there; judge stubbed | yes |
| `journeys/reading-position.mjs RUN_DIR` | needs `LG_ALLOW_LOCAL_FETCH=1`; uploads a generated PDF; desktop and touch viewports; judge and answer stubbed | yes |

Upkeep: when the UI or the routes change, run the `maintain-verification-skill` workflow against this skill.
