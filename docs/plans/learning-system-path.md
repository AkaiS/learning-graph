# Learning system path

This document defines the conceptual model, decision sequence, just-in-time reading list, evaluation gates, and engineering slices for Learning Graph. It aligns the 23-paper research synthesis with the existing codebase, [GLOSSARY.md](../../GLOSSARY.md), [AGENTS.md](../../AGENTS.md), and [BACKLOG.md](../BACKLOG.md).

## Conceptual model

Two axes organize how a learner uses the app.

1. **Freeform reading and structured curricula.** In freeform reading, you add an article, web page, or PDF to the app, take append-only Notes in your own words, have those Notes corroborated against the source and your wider library, and let the tutor elevate contrasts between sources once your reading pass ends. In a structured curriculum, you take a diagnostic on a well-mapped subject such as chemistry or electrical engineering, and the tutor drives a lesson plan of readings, Notes, and challenges.
2. **Performance now and durable understanding later.** The tutor builds capability in the moment by controlling reference locks, giving high-information feedback, framing how you read or explain, and retrieving high-value challenges. Practice turns short-term performance into durable, retrievable understanding over time through spaced recall and applied problem-solving.

### How the three app modes divide work

The codebase already separates reading from tutoring in [router.ts](../../src/lib/router.ts) (`AppMode = 'workspace' | 'tutor'`) and schedules spaced review in [practice.ts](../../server/practice.ts). Keeping these three spaces distinct prevents reading from becoming a locked quiz and gives interactive coaching its own room.

| Space | Role in learning | What belongs here | What stays out |
| :--- | :--- | :--- | :--- |
| `workspace` | Freeform encoding and capture | Open-book reading in `ReaderPane`, graph editing in `GraphPane`, append-only Notes in `NodePanel` and `SourceNotesPanel`, short grounded answers in `server/answer.ts`, passage-backed corroboration, optional reading coverage checks | Forced closed-book locks, delay timers, prose lectures, unsolicited chat, checklists during reading |
| `tutor` | In-the-moment performance and curriculum guidance | Reference locking via `LockPolicy` in `src/lib/tutorModel.ts`, teaching-expectancy framing, high-information feedback, post-reading contrast discussions, retrieving challenges from the bank, lesson-plan nudges | Writing tutor prose directly into `nodes`, `edges`, or `prerequisites`, or letting chat retract a verified judgment |
| `practice` | Durable understanding over time | Natural delay across days via `ts-fsrs` in `server/mastery.ts`, recall and applied challenges, past-question boomerang, Concept Edge synthesis | Open-book reference lookups |

### How the tutor appears during note-taking

During freeform reading in `workspace`, the tutor stays silent by default. It enters only on pull or at an explicit friction point:

- A **Work through this in Tutor** action on a partially corroborated or contradicted Note, or on an incomplete coverage check, that opens `tutor` mode seeded with that Concept Node and its cited Source Passages.
- A `tutor_suggestions` entry after a wall-hit on a Note or Challenge, proposing a bridging concept backed by a Source Passage that you can accept or dismiss.
- A clean exit from `tutor` mode that lets you record a new append-only Note in your own words, keeping user provenance intact.

### What understanding means

The current `Understanding Check` in [server/sourceClaims.ts](../../server/sourceClaims.ts) measures whether open-book Notes cover extracted `Core Knowledge` claims from one Wikipedia article. That measures reading coverage, not durable understanding.

Going forward, understanding is validated by two things:

1. **Recall of necessary facts.** Can you retrieve core definitions, units, and rules without looking at the source?
2. **Correct answers on multi-concept challenges.** Can you solve problems that exercise several Concept Nodes at once? A power calculation problem validates voltage, current, and watts together.

Prefer retrieving vetted challenges from a stored bank (starting with textbook exercises such as OpenStax) over generating synthetic ones. Generate a challenge only when no banked problem matches the target Concept Nodes. Demote [server/sourceClaims.ts](../../server/sourceClaims.ts) to an optional reading-coverage helper or a feeder for the recall fact pool, and compute the understanding score from recall and challenge outcomes in [server/mastery.ts](../../server/mastery.ts) and [server/practice.ts](../../server/practice.ts).

### Notes and Syntheses

A Note and a **Synthesis** ask for different work.

- **Note.** You extract what one Source says. Every Note belongs to the Source it was written on, and that Source is what it is checked against. A Note on a blog post is right when it captures what the post says, even if another Source disagrees.
- **Synthesis.** You link things you already understand and say how they relate. The things linked can be Concept Nodes, or what several Sources say about one Concept Node. The linking makes it a Synthesis: restating one Source, or explaining one Concept Node on its own, is not one. It does not have to cite a Source.

What the app does today:

- Notes on Web Sources and PDF Sources belong to their Source. Notes written on a Wikipedia article store only the Concept Node, not the article.
- A defined Concept Edge is a Synthesis of exactly two Concept Nodes. Nothing yet holds a Synthesis of three or more Concept Nodes, or of several Sources on one Concept Node.
- A defined Concept Edge is checked against every Bound Source of its two Concept Nodes and its evidence article ([EVAL.md](../../evals/synthesis/EVAL.md)).

Still open:

- How the check of a Synthesis reports Sources that disagree (`conflicting_sources`, Stage 2). Today it gives `partially_correct` with the passages of both Sources.
- When the app prompts for a Synthesis, and whether Sources and Notes are hidden while it is written (Stages 2 and 4).
- Whether a Challenge that needs several Concept Nodes (Stage 3) should ask for a Synthesis.

## Five-stage path

Read each paper when its decision point is active rather than up front. Every stage ends with a concrete evaluation gate so each design choice is tested by measurement.

### Stage 1. Ingestion and block indexing

Status on 2026-12-25: the code is merged (PR #42), `R1` has a logged baseline, and the `eval:pdf` Golden Set is signed off with a logged baseline. The parser is good enough for prose. Formulas, tables, page crops and the re-parse audit moved to Backlog item 15. Still open: how grading treats inline citations, and more paraphrase cases for `R1`.

- **Decisions.** Lock parser fidelity on multi-column text, tables, and equations. Decide when text-only parsing is sufficient and when raw page crops must stay available for visual verification. Confirm inline citation handling in parser output versus grading.
- **Papers to read.** OHR-Bench (Zhang et al., ICCV 2025) and OmniDocBench (Ouyang et al., CVPR 2025).
- **Eval gate.** The 32-quote `eval:pdf` Golden Set (`evals/pdf-parsing/`), plus `R1` (`evals/retrieval/`, zero LLM calls) measuring `Recall@8`, `Recall@20`, `MRR`, and p95 latency across lexical, paraphrase, and symbolic strata.
- **Agent engineering.**
  - Lock the signed-off 32-quote manifest and rerun `npm run eval:pdf` with MinerU.
  - Commit `docs/plans/pdf-parser-contract.md`, `docs/plans/indexing-strategy.md`, and the updated `docs/BACKLOG.md` on `t3/resource-chunking-indexing`, then stack onto `t3/research-pdf-parsing-options`.
  - Ship Indexing P0 (`0022_source_index`, `0023_source_index_fts.sql`, `server/sourceIndex.ts`, and unit tests for query sanitization, trigger sync, cascade deletes, `integrity-check`, and block splitting).
  - Inspect MinerU `--format middle_json` on one sample PDF, then build PDF Slice 3 (`ParsedPdf` structured blocks, content-derived `PdfBlock.id`, `pdf_block_geometry`, and the seven-location re-parse audit).

### Stage 2. Freeform corroboration and cross-source contrasts

This stage removes the 60,000-character truncation ceiling in [server/judge.ts](../../server/judge.ts), clarifies the corroboration vocabulary, and lets the tutor elevate disagreements across sources after freeform reading.

- **Decisions.**
  - Choose the verdict vocabulary for [server/judge.ts](../../server/judge.ts) and [shared/types.ts](../../shared/types.ts), distinguishing corroboration, partial corroboration, contradiction, silence (`uncorroborated`), and active disagreement (`conflicting_sources`).
  - Set the latency and cost budget for Path (b) escalation, where the agent uses the three read-only MCP tools (`search`, `read`, `outline`).
  - Define when cross-source checking runs after a freeform reading pass and how disagreements hand off to `tutor` mode.
- **Papers to read.** VeriScore (Song, Kim, and Iyyer, EMNLP 2024) and EvidentialRAG (Hossain et al., 2026). Read MiniCheck (Tang et al., EMNLP 2024) and FActScore (Min et al., EMNLP 2023) only if single-call verification latency or cost becomes a bottleneck.
- **Eval gate.** `J1` (`evals/note-judgment/`) comparing windowed retrieval against the current truncation Champion on long Wikipedia articles, long Web Sources, in-section PDFs, and cross-chapter PDFs. Add a contrast check verifying that off-topic sources stay `uncorroborated` while disagreeing sources flag a contrast.
- **Agent engineering.**
  - Ship Indexing P1 (PDF Note Judgment paths (a) and (b) plus whole-book questions) and Indexing P2 (windowed retrieval for Wikipedia and Web Sources over 60,000 characters, gated on a byte-identical snapshot test for smaller sources).
  - Add retrieval latency and cost telemetry (Backlog item 11).
  - Update the verdict contract in `shared/types.ts` and `server/judge.ts`, and add the post-reading cross-source contrast pass.
  - Build the native PDF reader with `pdf_block_geometry` highlighting (Backlog item 10) to remove the temporary `web_sources.html` bridge for PDFs.

### Stage 3. Understanding score and retrieved challenge bank

This stage implements your definition of understanding: recall of core facts plus correct answers on retrieved multi-concept challenges.

- **Decisions.**
  - Define the `challenge_bank` schema and how each banked problem tags the Concept Nodes it exercises.
  - Define how recall results and multi-concept challenge outcomes combine into a per-node understanding score.
  - Decide whether [server/sourceClaims.ts](../../server/sourceClaims.ts) stays as an optional reading-coverage check, feeds the recall fact pool, or both.
- **Papers to read.** Preparation for Future Learning (Bransford and Schwartz, 1999), Taxonomy for Far Transfer (Barnett and Ceci, 2002), Importance-Aware Factual Recall (Jafari, Allan, and Iyyer), Kruger and Dunning (1999), and SOLO Taxonomy (Biggs and Collis, 1982).
- **Eval gate.** Challenge retrieval precision for target Concept Node sets, plus grading agreement against human-verified answers on OpenStax problems.
- **Agent engineering.**
  - Build a `challenge_bank` ingestion pipeline starting with cached OpenStax exercises (Backlog item 5) and many-to-many Concept Node tags.
  - Update [server/challenge.ts](../../server/challenge.ts) to retrieve matching banked challenges first and generate only on a miss.
  - Update [server/mastery.ts](../../server/mastery.ts) and [server/practice.ts](../../server/practice.ts) so recall and multi-concept challenge results drive the understanding score.
  - Add Backlog item 2 (past-question boomerang) and Backlog item 4 (Concept Edge completeness checks) on top of the same challenge loop.

### Stage 4. Tutor workspace: performance now, framing, and locking

This stage turns the prototype in [TutorWorkspace.tsx](../../src/components/TutorWorkspace.tsx) into a real Socratic companion backed by the graph, the `source_blocks` index, and the challenge bank.

- **Decisions.**
  - Define how the tutor uses `LockPolicy` (`none`, `toolkit`, `articles`, `both`) during explanation and problem-solving.
  - Define how the tutor frames reading and answers, including asking you to read or explain as if teaching another learner.
  - Define the high-information feedback structure (goal, diagnosis, next repair step) without drafting answers for the learner.
  - Lock the anti-sycophancy boundary: the conversational tutor has no authority to retract a verified contradiction, and pushback triggers a fresh retrieval check against stored sources.
- **Papers to read.** High-Information Formative Feedback (Wisniewski et al., 2020; Hattie and Timperley, 2007; Shute, 2008), Illusion of Explanatory Depth (Rozenblit and Keil, 2002), ICAP (Chi and Wylie, 2014), Self-Explanation and iSTART (Bisra et al., 2018), AI Crutches and Tutor Sycophancy (Bastani et al., 2024; Fan et al., 2025; 2026 Tutoring Safety Benchmark), and the teaching-expectancy study referenced in the dashboard.
- **Eval gate.** A multi-turn pushback eval measuring whether the tutor holds verified contradictions across three pushback turns, plus a feedback rubric eval checking that repair guidance does not give away the answer.
- **Agent engineering.**
  - Wire [TutorWorkspace.tsx](../../src/components/TutorWorkspace.tsx) to a real backend endpoint connected to `source_blocks`, `challenge_bank`, and the decoupled verifier in [server/judge.ts](../../server/judge.ts).
  - Add tutor-controlled `LockPolicy` transitions, post-reading contrast sessions, and a clean handoff to save an append-only Note.
  - Enforce via `scripts/arch-check.ts` that `server/tutor.ts` imports no write helpers for `nodes`, `edges`, `prerequisites`, or `domain_members`.

### Stage 5. Curricula, diagnostics, and durable understanding

This stage adds structured lesson plans on top of domains and prerequisites, and closes the loop between tutor nudges and spaced practice.

- **Decisions.**
  - Define how a subject diagnostic places you on a prerequisite graph and generates a lesson plan of readings, Notes, and challenges.
  - Decide whether to keep one `Concept Prerequisite` relation in `prerequisites` or split `depends_on` from `part_of`.
  - Decide whether multi-concept challenge outcomes update node mastery through a deterministic graph and `ts-fsrs` rule, or require a latent knowledge-tracing model later.
- **Papers to read.** InstructKG and Course-KG Validity Audit (2026), KLAP and Knowledge Space Theory (Papakostas et al., 2026; Doignon and Falmagne), Testing Effect and Delayed Retention (Roediger and Karpicke, 2006; Rowland, 2014), Delayed Metacomprehension (Thiede et al., 2003), and LLMKT (Scarlatos, Baker, and Lan, LAK 2025).
- **Eval gate.** `T1` (`evals/tutor-bridging/`) measuring precision, recall, and 100% Source Passage grounding for tutor suggestions, plus delayed retention pass rates on `Practice` challenges after `ts-fsrs` intervals.
- **Agent engineering.**
  - Ship Indexing P3 (SQL-only `Outer Fringe` reading pointers and `tutor_suggestions`) and Backlog item 3 (Outer Fringe highlight on `GraphPane` and failure diagnostics).
  - Add a `curricula` and lesson-plan model over `domains` and `prerequisites`, plus an initial subject diagnostic flow.
  - Connect tutor nudges to due `Practice` reviews and next curriculum readings.

## Parked items and explicit triggers

Keep these four items out of the active build until their measured trigger fires:

- **Local embeddings.** Keep deferred behind the `R1` and `J1` trigger in `indexing-strategy.md` section 8 (`paraphrase` `Recall@20 < 0.85` or `J1` oracle gap above noise floor, plus a local ONNX lift of at least 8 percentage points on holdout).
- **MiniCheck-FT5 sidecar.** [AGENTS.md](../../AGENTS.md) standardizes on `@anthropic-ai/claude-agent-sdk` over the local Claude Code subscription. Revisit a separate NLI sidecar only if `J1` telemetry shows latency or throughput limits that block study flow.
- **Dempster-Shafer fusion weights (`lambda = 0.6`, `tau1 = 0.35`, `tau2 = 0.65`).** Revisit numerical belief fusion only after real cross-source contrast data shows that explicit `uncorroborated` versus `conflicting_sources` verdicts in `server/judge.ts` fail to separate silence from disagreement.
- **Fine-tuned neural knowledge tracing (`LLMKT`, `DKT-Sem`).** The cited paper reports that zero-shot LLM knowledge tracing performs poorly without fine-tuning. Keep `ts-fsrs` plus multi-concept challenge outcomes until longitudinal `Practice` logs show systematic miscalibration.

## Division of work

- **You own** product decisions, just-in-time paper reading, Golden Set sign-off, eval thresholds, and judging whether a workflow helps during real study.
- **The coordinator owns** keeping specs aligned with `GLOSSARY.md` and `AGENTS.md`, decomposing decisions into narrow agent briefs, and reviewing diffs.
- **Worker agents own** isolated worktree implementations, migrations, unit tests, eval runs, and `npm run arch:check`, `typecheck`, `lint`, and `test` gates.
