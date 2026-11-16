# Plan: generate prerequisite edges

## Goal

Add a new kind of relationship between nodes, the **prerequisite edge**. "A is a prerequisite of B" means a learner cannot understand B without first understanding A. Example: `Electric potential` is a prerequisite of `Voltage`.

The server proposes prerequisite edges from three signals. All three use the Wikipedia articles that the `articles` table already caches:

1. **Reference asymmetry.** B's article refers to A much more than A's article refers to B.
2. **Definition dependency.** A appears in the sentences of B's article that define B.
3. **LLM judgment.** A model reads both articles and the facts from signals 1–2, decides the direction, and cites passages.

Signals 1 and 2 are cheap and deterministic, so they choose which pairs to look at. Signal 3 costs one model call per pair, so it only runs on pairs that signals 1–2 shortlisted.

## Why this is separate from `edges`

The existing `edges` table (`server/schema.ts`) holds relationships the user draws or accepts, and each row carries the user's own `description`. Those edges have no direction in meaning ("current is related to resistance"). A prerequisite edge is directional, the system proposes it, and it exists to order study (what to learn next). It would also double the edges drawn on the graph if stored there. Store prerequisite edges in their own table, `prerequisites`.

Later uses that this table enables, not part of this plan:

- PRD.md §3.6 "Spillover Ready": a node becomes ready once its prerequisites are solid.
- A "ready to learn" list: nodes whose prerequisites are all mastered but which are not mastered themselves. Knowledge Space Theory calls this list the **outer fringe**.
- Ordering challenges in `server/practice.ts`.

## Code that already exists

Read these before starting:

- `server/articleLinks.ts`: `articleLinks(html)` returns the body-paragraph links of a cached article, with the sentence around each link and a `redirect` flag. It keeps only the first link per target. Signal 1 also needs link *counts*, and signal 2 needs to know which paragraph each link sits in.
- `server/wikipedia.ts`: `getArticle(title)` (cached fetch), `resolveRedirects(titles)` (redirect title → article title, cached in the `redirects` table).
- `server/articleText.ts`: `articleParagraphs(html)` returns `{ id, section, text }` per paragraph. The lead paragraphs have `section === 'Introduction'`.
- `server/judge.ts`: `askAgent(systemPrompt, schema, prompt)` makes one structured-output call through `@anthropic-ai/claude-agent-sdk`. `loadSources`, `renderSource`, and `locatePassage` load articles, render them with paragraph ids, and check that a quoted passage really exists. Reuse all four. Per `AGENTS.md`, never use `@anthropic-ai/sdk` (the Messages API).
- `server/index.ts`, route `POST /edges/suggest`: the existing pass that matches a node's article links to other nodes, including the `byTitle` map keyed by `displayTitle(articleTitle)` and redirect resolution. The new pass follows the same shape.

## Step 1: schema

Add a `prerequisites` table in `server/schema.ts`, then run `npm run db:generate` to create the next migration in `server/migrations/`.

| column | type | meaning |
|---|---|---|
| `id` | text pk | |
| `prerequisite_id` | text → nodes.id, cascade | A |
| `dependent_id` | text → nodes.id, cascade | B |
| `pair_key` | text, unique | the two node ids sorted and joined with `:`. Enforces one row per unordered pair, whichever direction the row currently points |
| `refs_b_to_a` | integer | signal 1: references to A in B's article body (Step 2) |
| `refs_a_to_b` | integer | signal 1: references to B in A's article body |
| `definition_quote` | text, nullable | signal 2: the lead sentence of B's article that mentions A. Null when there is none |
| `verdict` | text, nullable | signal 3: `prerequisite`, `reversed`, `independent`, or `mutual`. Null until judged |
| `passages` | json, nullable | `JudgedPassage[]` the judge cited |
| `sources` | json, nullable | `[{ title, revision }]` of the two articles judged, so a pair is re-judged when either article changes |
| `model` | text, nullable | |
| `status` | text | `candidate`, `confirmed`, `implied`, `rejected`, or `dismissed` (see Steps 5–8) |
| `user_label` | text, nullable | `dismissed` or `flipped` when the user disagreed with the row. These are the labels Step 8 measures precision from. A row with a `user_label` is never re-judged or re-suggested |
| `created_at`, `judged_at` | text | |

Store each unordered pair once, enforced by the unique index on `pair_key`. A unique index on (`prerequisite_id`, `dependent_id`) would not do this: after a `reversed` verdict swaps the two columns, the next suggest pass could insert the original direction as a second row. The row's direction starts as the one signals 1–2 favor, and a `reversed` verdict swaps `prerequisite_id` and `dependent_id` (and the `refs_*` and `definition_quote` values with them).

Add `Prerequisite` to `shared/types.ts`.

## Step 2: link counts per article

Extend `server/articleLinks.ts` with a function that returns, for one article:

- `counts: Map<target, number>`: every body-paragraph link, not only the first, with targets after redirect resolution.
- `leadTargets: Map<target, sentence>`: links that appear in the first two sentences of the first `Introduction` paragraph.

Keep `articleLinks()` unchanged, since `POST /edges/suggest` depends on its output.

Also count plain-text mentions, but only of multi-word names. Wikipedia usually links a term only the first time it appears, so a bare link count understates how often B uses A. But many node names in this domain are ordinary English words: "work", "energy", "force", "current", "displacement". Whole-word matches on those count every "the work done by" as a reference to `Work (physics)`, and "current" also matches inside "Alternating current".

So for each node A, the mention terms are A's `term` and A's article title, each with any parenthetical removed (`Work (physics)` → `Work`), kept only when the result has two or more words (`Electric potential`, not `Work`). Count case-insensitive whole-phrase matches of those terms in B's `articleParagraphs` text.

A linked occurrence is also a plain-text match, so do not add the two counts. The reference count is `refs(B→A) = max(link count, mention count)`. Single-word nodes are counted by links only; an undercount is a smaller error than counting every common-word match.

## Step 3: signal 1, reference asymmetry

Signal 1 is the direct asymmetry between `refs_b_to_a` and `refs_a_to_b` from Step 2.

RefD (Liang et al., "Measuring Prerequisite Relations Among Concepts", EMNLP 2015) is left out of the first version. RefD weights the asymmetry through the concepts each article refers to, restricted here to nodes in the graph. It is noisy below about 30 nodes, and the graph has 25 nodes with articles. Its only job in Step 5 was tie-breaking and ordering, which the direct counts do without a weighted formula. Add RefD when the graph is large enough that it beats the direct counts on the Step 8 labels.

## Step 4: signal 2, definition dependency

For each pair, set `definition_quote` when A's article title is in B's `leadTargets` or one of A's mention terms appears in that lead sentence. "Voltage … is the difference in electric potential between two points" gives `Electric potential → Voltage`.

## Step 5: choose candidates

Look at every unordered pair of nodes that both have an `articleTitle`. Make the pair a candidate when either of these holds:

- `definition_quote` is set in one direction, or
- the direct asymmetry is clear: `links_b_to_a + mentions_b_to_a ≥ 2` and that total is at least 3 times the reverse total.

When `definition_quote` is set in both directions, the direction is the one with more references. Order candidates by confidence: pairs with a definition quote first, then by `refs_b_to_a / (refs_a_to_b + 1)`. Insert or update candidate rows with `status = 'candidate'`. Skip pairs whose row has a `user_label`. Treat these thresholds as starting values and tune them in Step 8.

## Step 6: signal 3, the judge

Create `server/prerequisite.ts` with `judgePrerequisite(a, b, signals)`. It:

1. Loads both articles with `loadSources([a.articleTitle, b.articleTitle])`.
2. Presents the two nodes as **X** and **Y** in random order, so the model can't take the direction from the order shown. Map the answer back to A and B afterwards.
3. Includes the signal 1–2 facts as plain text: reference counts each way and the definition sentence if there is one. If the user has defined an edge between the two nodes in `edges`, include its `description` too (for example "Voltage is the work per unit charge"). Label all of these as hints.
4. Calls `askAgent` with this schema:

```json
{
  "learn_first": "X | Y | together | independent",
  "passages": [{ "paragraphId": "…", "quote": "…" }]
}
```

The system prompt should say:

- The question is whether a learner can understand one concept without the other, at the level of the article's introduction.
- `mutual` means each is usually taught through the other (for example, current and charge flow). `independent` means neither is needed.
- Cite 1–2 passages, copied exactly: preferably the dependent article using the prerequisite concept without explaining it.
- Base the decision on the articles. Use the hints, but override them when the text disagrees.

Validate passages with `locatePassage`, and retry once on failed quotes, the same way `judge()` does in `server/judge.ts`. A verdict with no valid passage stays unjudged.

Judge each pair twice, each time in a fresh random X/Y order. When the two answers disagree, the direction is unstable: record the pair as `mutual` ("learn together"). Otherwise write the shared answer to the row:

- `X` / `Y` → `confirmed`, with the direction fixed
- `independent` → `rejected`
- `together` → `rejected`, with `verdict = 'mutual'` kept, so the UI can show "learn together"

Skip a pair whose stored `sources` revisions match the current cached revisions, and any pair with a `user_label` (the user has already decided it). Limit each run to 20 pairs (40 judge calls), highest-confidence candidates first, since each call uses the Claude Code subscription.

## Step 7: cycles and redundant edges

After judging, build a directed graph from the `confirmed` rows.

- **Cycles:** for each cycle, set the edge with the weakest signals (no definition quote, then smallest asymmetry) back to `candidate` and log it. Don't drop it silently.
- **Transitive reduction:** if A→B, B→C, and A→C are all confirmed, mark A→C as `implied`. Keep the row, because it is still true and still has evidence. Only show `confirmed` edges by default.

## Step 8: route, UI, and measuring accuracy

Routes in `server/index.ts`:

- `POST /prerequisites/suggest` runs Steps 2–7 and returns the rows.
- `GET /prerequisites` lists the rows.
- `PATCH /prerequisites/:id` dismisses the row (the user disagrees) or flips its direction, and sets `user_label` to `dismissed` or `flipped`. Rows with a `user_label` are never suggested or judged again, matching the `dismissed` flag on `edges`.

UI, kept minimal for a first version. In `src/components/NodePanel.tsx`, add a "Builds on" list (prerequisites) and an "Leads to" list (dependents). Each entry shows the judge's passages and a dismiss button. Drawing prerequisite edges on the graph canvas can wait.

**Measuring accuracy:** the user does not hand-label pairs. The labels come from reviewing what the system proposes, which the dismiss and flip buttons already record in `user_label`.

- **Precision** is the share of `confirmed` and `implied` rows that the user neither dismissed nor flipped. `npm run prereq:report` prints it overall and split by which signal produced the candidate (definition quote, reference asymmetry, or both).
- **Recall** cannot be measured: nothing records which true prerequisites the system missed. The report does not claim a recall number.
- Tune the Step 5 thresholds only after enough labeled rows exist that one dismissal does not swing the numbers.

## Out of scope

- Ordering from other curricula (textbook tables of contents, Khan Academy, OpenStax). That is a fourth signal for later.
- Correcting edges from learner results: an edge A→B is suspect when learners pass B's challenges while failing A's.
- Spillover and outer-fringe features that read the table.

## Glossary entries to add

There is no `CONTEXT.md` yet. When this lands, add:

- **Prerequisite edge:** a directed relationship stored in `prerequisites`. "A is a prerequisite of B" means B cannot be understood without A. It is separate from `edges`, which hold relationships the user describes in their own words.
- **Outer fringe:** the nodes whose prerequisites are all mastered but which are not mastered themselves.
