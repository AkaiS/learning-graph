# AGENTS.md

## Decisions

- **AI runtime:** use `@anthropic-ai/claude-agent-sdk` with the local Claude Code subscription. Do not use the Messages API (`@anthropic-ai/sdk`). Its API-key billing costs too much for this project.
- **Eval-gated iteration:** never promote a prompt or model change to production without running its eval suite first and reporting the standardized metrics against the current champion on the same golden-set version. Every iteration must state a hypothesis (why we are iterating), log the run, and present the required metrics report. When a golden set changes, version it and re-baseline the current champion before hill-climbing.
- **Architectural fitness & deep modules:** run `npm run arch:check` alongside `typecheck`, `lint`, and `test`. Keep top-level feature components as thin coordinator shells, extract cohesive stateful or DOM-heavy concerns into deep submodules, and avoid shallow pass-through wrappers. Never import another feature's internal subfolder directly; promote shared state or helpers to `src/hooks/`, `src/lib/`, or `shared/`. Treat the structural metrics in `arch:check` as tripwires for review, not definitions of depth. After refactoring a ratcheted hotspot, lock in the improvement with `npm run arch:check -- --tighten`.

## Docs

- `GLOSSARY.md` — shared domain vocabulary for the project.
- `docs/ARCHITECTURE_GOVERNANCE.md` — supervisory architectural governance workflow: periodic hotspot acceptance sampling (`npm run arch:sample`), deep-module rules, and fitness tripwires/ratchets (`npm run arch:check`).
- `docs/DECOMPOSITION_PRINCIPLES.md` — canonical principles for **Core Knowledge**, **Atomic Knowledge**, `boundary` classification, and linked Concept Nodes (used for both Golden Set curation and extraction prompts).
- `docs/BACKLOG.md` — open learning-design threads and planned work.
- `docs/plans/` — detailed design and implementation plans.
- `evals/source-claims/EVAL.md` — eval harness, dataset, commands, and required report format for Source Claim extraction (check the relevant subsystem's `EVAL.md` before iterating on any evaluated prompt or model).
