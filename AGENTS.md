# AGENTS.md

## Decisions

- **AI runtime:** use `@anthropic-ai/claude-agent-sdk` with the local Claude Code subscription. Do not use the Messages API (`@anthropic-ai/sdk`). Its API-key billing costs too much for this project.
- **Eval-gated iteration:** never promote a prompt or model change to production without running its eval suite first and reporting the standardized metrics against the current champion on the same golden-set version. Every iteration must state a hypothesis (why we are iterating), log the run, and present the required metrics report. When a golden set changes, version it and re-baseline the current champion before hill-climbing.

## Docs

- `GLOSSARY.md` — shared domain vocabulary for the project.
- `docs/DECOMPOSITION_PRINCIPLES.md` — canonical principles for **Core Knowledge**, **Atomic Knowledge**, `boundary` classification, and linked Concept Nodes (used for both Golden Set curation and extraction prompts).
- `docs/BACKLOG.md` — open learning-design threads and planned work.
- `docs/plans/` — detailed design and implementation plans.
- `evals/source-claims/EVAL.md` — eval harness, dataset, commands, and required report format for Source Claim extraction (check the relevant subsystem's `EVAL.md` before iterating on any evaluated prompt or model).
- Feedback issues — the user saves them from the header's Feedback button into the `feedback` table of `data/learning-graph.db`, with the selected node or edge, reader article, Domain, graph view and bottom tab at save time. Read them with `sqlite3 -header data/learning-graph.db "select * from feedback order by created_at"` or `GET http://localhost:3001/api/feedback`. Do not act on an issue unless the user asks.
