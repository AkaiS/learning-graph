# AGENTS.md

## Decisions

- **AI runtime:** use `@anthropic-ai/claude-agent-sdk` with the local Claude Code subscription. Do not use the Messages API (`@anthropic-ai/sdk`). Its API-key billing costs too much for this project.

## Docs

- `CONTEXT.md` — glossary of domain terms used in the codebase.
- `docs/BACKLOG.md` — open learning-design threads and planned work.
- `docs/plans/` — detailed design and implementation plans.
- Feedback issues — the user saves them from the header's Feedback button into the `feedback` table of `data/learning-graph.db`, with the selected node or edge, reader article, Domain, graph view and bottom tab at save time. Read them with `sqlite3 -header data/learning-graph.db "select * from feedback order by created_at"` or `GET http://localhost:3001/api/feedback`. Do not act on an issue unless the user asks.
