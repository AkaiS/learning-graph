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

The API server sends traces to Logfire as service `learning-graph-api`. `server/instrumentation.ts` configures it, and the `dev:api` script preloads that file. The write token is read from `.logfire/logfire_credentials.json` (gitignored), or from `LOGFIRE_TOKEN` when set.

## Layout

- `src/` — React client. `ReaderPane`, `GraphPane`, `NodePanel` in `src/components/`.
- `server/` — Hono API, Drizzle schema (`server/schema.ts`), Wikipedia fetch + cache (`server/wikipedia.ts`).
- `shared/types.ts` — types used by both.

After changing `server/schema.ts`, run `npm run db:generate`. Migrations apply on server start.
