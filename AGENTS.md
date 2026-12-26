# AGENTS.md

## Decisions

- **AI runtime:** use `@anthropic-ai/claude-agent-sdk` with the local Claude Code subscription. Do not use the Messages API (`@anthropic-ai/sdk`). Its API-key billing costs too much for this project.
- **Eval-gated iteration:** never promote a prompt or model change to production without running its eval suite first and reporting the standardized metrics against the current champion on the same golden-set version. Every iteration must state a hypothesis (why we are iterating), log the run, and present the required metrics report. When a golden set changes, version it and re-baseline the current champion before hill-climbing.
- **New agentic features ship with an eval:** every new feature whose output comes from a model (a prompt, a judge, an agent with tools) needs its own eval suite in the PR that adds it: a versioned dataset, an `npm run eval:*` command, an `EVAL.md`, and a live baseline logged to that suite's `experiments.jsonl`. A mock or `--dry-run` result is not a baseline. The logged baseline is the first champion, and later changes follow the eval-gated iteration rule above.
- **Article extraction changes are shown on the PR:** after any change to what text the app takes from an article, run `npm run test:extraction`. It runs the old and new versions of the app on 20 fixed Wikipedia pages and writes what differs to `data/extraction-report/`. Read the report, and explain in the PR any removed or changed text you did not intend. The `Article extraction` workflow posts the same report as a PR comment on every PR that changes a file in its `paths` filter. `scripts/extraction-paths.test.ts` fails when extraction loads a file the filter misses. Add that file's folder to the filter. A difference never fails the check. A crash or a missed file does.
- **Architectural fitness & deep modules:** run `npm run arch:check` alongside `typecheck`, `lint`, and `test`. Keep top-level feature components as thin coordinator shells, extract cohesive stateful or DOM-heavy concerns into deep submodules, and avoid shallow pass-through wrappers. Never import another feature's internal subfolder directly; promote shared state or helpers to `src/hooks/`, `src/lib/`, or `shared/`. Treat the structural metrics in `arch:check` as tripwires for review, not definitions of depth. After refactoring a ratcheted hotspot, lock in the improvement with `npm run arch:check -- --tighten`.

## Docs

- `GLOSSARY.md` — shared domain vocabulary for the project.
- `docs/ARCHITECTURE_GOVERNANCE.md` — supervisory architectural governance workflow: periodic hotspot acceptance sampling (`npm run arch:sample`), deep-module rules, and fitness tripwires/ratchets (`npm run arch:check`).
- `docs/DECOMPOSITION_PRINCIPLES.md` — canonical principles for **Core Knowledge**, **Atomic Knowledge**, `boundary` classification, and linked Concept Nodes (used for both Golden Set curation and extraction prompts).
- `docs/BACKLOG.md` — open learning-design threads and planned work.
- `docs/TRIAGE.md` — priority and complexity of each backlog item.
- `docs/plans/` — detailed design and implementation plans.
- Eval suites. Read the subsystem's `EVAL.md` (harness, dataset, commands, required report format) before you change any prompt, model, or retrieval step it covers:
  - `evals/source-claims/EVAL.md` — Source Claim extraction.
  - `evals/note-judgment/EVAL.md` — Note Judgment on long sources and PDF Sources.
  - `evals/question-answering/EVAL.md` — answers to Questions about a PDF Source.
  - `evals/retrieval/EVAL.md` — source block search (0 LLM calls).
  - `evals/pdf-parsing/EVAL.md` — PDF text extraction and the MinerU gate (0 LLM calls).
  - `evals/textbook/EVAL.md` — finding a Note's passages in a whole textbook, with the word index and without.
