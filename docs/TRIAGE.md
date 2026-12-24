# Triage

Priority and complexity for the items in [BACKLOG.md](BACKLOG.md). Last triaged 2026-12-23. After rating an item here, check its `Triaged` box in `BACKLOG.md`.

Priority is importance to the kernel: the code that decides what a learner knows (`judge.ts`, `sourceClaims.ts`, `challenge.ts`, `practice.ts` and `mastery.ts` in `server/`). Complexity is the size of the remaining work.

| # | Item | Priority | Complexity | Why |
|---|---|---|---|---|
| 14 | Read all Bound Sources in the knowledge pipeline | High | High | Source Claims, Challenges and Understanding Checks read only `nodes.article_title`. |
| 11 | Automatic article retrieval | High | Low | `resolveNodeArticles` attaches the top Wikipedia hit without asking. A wrong hit gives wrong Source Claims and Challenges. |
| 5 | OpenStax questions | High | High | `docs/plans/learning-system-path.md` bases the understanding score on banked Challenges. |
| 8 | Orphaned practice rows | Medium | Low | The answer route in `server/practice.ts` also saves `mastery` without checking that the target still exists. |
| 13 | Retrieval telemetry and evals | Medium | Medium | Retrieval latency and escalation rate are not recorded, and J1 needs harder cases. |
| 10 | Remove articles from a Concept Node | Medium | Low | Unbinding a Bound Source is done. A Web Source listed only because of a Note still has no remove action. |
| 1 | Source Claims phase 2 | Medium | Medium | Aiming Challenges at gaps is the part that matters. `server/challenge.ts` has no eval suite yet. |
| 2 | Past-question boomerang | Medium | Medium | Questions have no resolved state and never reach Practice. |
| 3 | Outer Fringe and failure diagnostics | Medium | Medium | Decide first whether Marked Understood counts, because few Concept Nodes have Mastery. |
| 4 | Concept Edge completeness | Medium | High | Needs new extraction and its own eval. Few Concept Edges are defined so far. |
| 6 | Subdomains | Low | Medium | Organizes the graph. Does not change what is judged. |
| 9 | Canvas graph renderer | Low | High | Rendering only. Measure on a real phone at the current graph size first. |
| 12 | Native PDF reader | Low | High | Display only. No PDF Sources are saved yet. |
| 7 | Remove anchor quotes | n/a | n/a | Done. |
