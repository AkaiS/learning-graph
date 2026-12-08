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
