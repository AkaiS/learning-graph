# Learning Graph

v0: a Wikipedia reader pane and a concept graph. You add nodes and write your own explanations on them. See `PRD.md` for the longer-term plan.

## Run

Requires Node 24 (`.nvmrc`). `npm install` refuses older versions.

```bash
nvm use
npm install
npm run dev
```

Open http://localhost:5173. The API server runs on port 3001 (`API_PORT` to change it). Data is stored in `data/learning-graph.db` (SQLite).

Both servers listen on `127.0.0.1` only (`API_HOST` overrides the API's). To open the app from a phone on your tailnet, run `tailscale serve --bg http://127.0.0.1:5173` once and open the `https://<machine>.<tailnet>.ts.net/` address it prints. Vite accepts `*.ts.net` hosts. Do not use `tailscale funnel`: the API has no login.

The API server sends traces to Logfire as service `learning-graph-api`. `server/instrumentation.ts` configures it, and the `dev:api` script preloads that file. The write token is read from `.logfire/logfire_credentials.json` (gitignored), or from `LOGFIRE_TOKEN` when set.

## Chrome side panel

An unpacked Chrome extension opens Learning Graph beside the page you are reading. Use it for pages the server cannot fetch, such as a course portal behind a login.

1. Run `npm run build:extension`. It writes `dist-extension/`.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked**, and choose `dist-extension/`.
3. If Learning Graph does not run at `http://127.0.0.1:5173`, open the extension's **Details** → **Extension options** and set its address. `http://localhost:5173` and `https://*.ts.net` also work. For any other address, add it to `frame-src` in `extension/manifest.json` and build again.
4. Open the page and click the **Learning Graph** button in Chrome's toolbar. The panel opens and reads the page. Nothing is stored until you click **Save page** or save the first Note.

The click gives access to that tab until it leaves the site. **Always allow on …** asks Chrome for lasting access to that one site, so its pages are read in any tab without a click. Remove it in the extension's **Details** → **Site access**.

By default the app answers any extension that frames it. To allow only yours, copy its ID from `chrome://extensions` and start the app with `LG_EXTENSION_IDS=<id> npm run dev`.

## Layout

- `src/` — React client. `ReaderPane`, `GraphPane`, `NodePanel` in `src/components/`.
- `server/` — Hono API, Drizzle schema (`server/schema.ts`), Wikipedia fetch + cache (`server/wikipedia.ts`).
- `shared/types.ts` — types used by both.
- `extension/` — the Chrome extension. `shared/embedBridge.ts` holds the messages between it and the app.

After changing `server/schema.ts`, run `npm run db:generate`. Migrations apply on server start.
