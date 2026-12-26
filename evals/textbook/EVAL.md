# T1: Finding a Note's Passages in a Whole Textbook

T1 answers one question. Given a Note, how well, how fast, and at what cost does the app find the passages in a whole textbook that support or contradict it?

It compares two ways to find them, with the same Notes, the same judge model, the same system prompt, and the same tool budgets:

- `app`: `judgePdfNote` as production runs it, with the word index and the `outline`, `search`, and `read` tools.
- `plain-search`: the same judge with no index. It has two read-only tools, `grep` and `read`, over one text file of the book.

Run it before changing PDF parsing, section detection, the block index, `searchBlocks`, `sectionWindow`, the source tools, the judge prompt, or `JUDGE_MODEL`.

## Hypothesis

Written before the first live run:

1. On `verbatim` and `wrong` Notes, both variants give the right verdict and find at least one marked passage on most Notes, because the Note and the book share words.
2. On `paraphrase` Notes with no section, `app` finds fewer marked passages than on `verbatim` Notes, because the word index can only match words that both texts use.
3. `plain-search` is slower and costs more than `app`, because it needs several tool calls where the first pass of `app` needs none.

What would change the recommendation: if `plain-search` matches `app` on verdicts and marks found at a similar time and cost, the word index is not earning its place. If `app` with no section misses marked passages on `paraphrase` Notes that `plain-search` finds, the index needs more than words.

## Files

- `dataset.json`: the versioned Notes and marks. `signedOff` is `false` until the user has approved the Golden Set.
- `book.ts`: fetches the pinned book, checks its hash, and uploads it through `capturePdfSource`.
- `bookFile.ts`: the `plain-search` variant.
- `score.ts`: scoring, tested by `scripts/eval-textbook.test.ts`.
- `eval.ts`: the harness, `npm run eval:textbook`. It uses a temporary database (`LG_DB_PATH`) and deletes it.
- `experiments.jsonl`: the ledger. Append-only, live runs only.
- `cache/` and `runs/`: git-ignored. `cache/` holds the book. `runs/` holds one line for each live judgment, with its quotes and tool inputs.

## The book

*Fields and Circuits*, Benjamin Crowell, rev. May 3, 2021, 453 pages. Copyright 2018 Benjamin Crowell. Home page: https://www.lightandmatter.com/fac.

- **File:** `https://archive.org/download/fac_20220102/fac.pdf`, 42,256,258 bytes, sha256 `9c38aaf10c581e3a4aa7b64866df5b7c8e2f8edeea69949b8298ac172637ac4d`. `book.ts` stops when the hash differs.
- **License:** the PDF's copyright page says CC BY-SA 3.0, except for the photographs and drawings its photo credits list. The Internet Archive item page says CC BY-SA 4.0. This repository holds no copy of the book. It holds block ids, page numbers, and quotes of a few words.
- **Why this book:** it covers electricity and magnetism at the level of the learner's own Notes, its license allows this use, and its file is under the app's 50 MB upload limit.
- **Rejected:** OpenStax *University Physics Volume 2*. Its web page says that the book may not be "ingested into large language models or generative AI offerings" without OpenStax's written permission, and its PDF is 63.8 MB. *Light and Matter*, by the same author as this book, is 85.9 MB.

### Why the PDF and not the source files

The book goes in as a PDF, through the same function that handles a PDF upload, because `judgePdfNote` only judges PDF Sources and its result depends on the parser. The numbers therefore include the parser's mistakes.

What this shows about a real upload: parsing, block and section detection, indexing, and judging all run the production code on a real 453-page file.

What it does not show: a scanned book, a book with two text columns, a book with a PDF outline that the parser can use (this file has none, so sections come from detected headings), or the MinerU parser, which needs `PDF_PARSER_URL`. One book is one sample of each. The `plain-search` file is also written from the parsed blocks, so both variants read the same text with the same mistakes.

## The Notes

| Kind | n | Expected verdict | What it tests |
|---|---:|---|---|
| `verbatim` | 6 | `correct` | A sentence copied from the book |
| `paraphrase` | 16 | `correct` | An idea the book states, in words the book mostly does not use |
| `wrong` | 10 | `incorrect` (8) or `partially_correct` (2) | Close to the book, but wrong |
| `not_in_book` | 8 | `not_addressed` | On topic, but the book does not say it |

On average, 31% of the content words of a `paraphrase` Note are also in the marked passage that shares the most words with it (range 18% to 50%). For `wrong` Notes it is 65%, and for `verbatim` Notes 100%.

The Notes are new. They copy the length and style of the learner's own Notes (short, one plain fact) and none of their content.

### Marks

A mark is one passage of the book that bears on the Note. Every such passage is marked, in every chapter.

- `stance`: `supports` or `contradicts`.
- `grade`: `states` when the passage settles the Note on its own. `partly` when it gives a material part, a special case, or a direct consequence.
- `blocks`: the block that holds it, or several when the parser split one sentence. Citing any one of them finds the passage.
- `home`: the block the learner was reading. For `not_in_book` it is the closest topic.
- `rejected`: blocks that a variant cited and a reader judged not to bear on the Note.

A block id is a hash of the block's own text, so it needs no second hash. `anchor` is a quote of a few words. When a parser change gives a block a new id, the harness finds the mark by its anchor on the same page or one beside it, and says how many it found that way. When it finds none, the run stops.

### How the marks were made

1. The first reader read the chapters the Notes come from and searched the parsed text with regular expressions for synonyms. The app's search was not used.
2. A second reader (`claude-opus-5-6`, effort `medium`) marked the same Notes from the book text and the marking rules. It did not see the first reader's marks, the kinds, or the expected verdicts.
3. Each difference was settled by reading the block again. See [Differences between the readers](#differences-between-the-readers).

For `not_in_book`, `absence` records the search terms and what their hits were about.

### Differences between the readers

Both readers gave the same verdict on all 40 Notes. They differed on marks. 125 passages were marked by both. A block is named here by its page and the first four characters after `pb-`.

**Marked only by the second reader: 61. 59 accepted, 2 refused.** The first reader had mostly missed later chapters and exercises that repeat a fact.

| Note | Accepted as `states` | Accepted as `partly` |
|---|---|---|
| v1 | p441 `6fec` | p117 `314a`, p212 `cd75` |
| v2 | p259 `935d`, p267 `4267` | p58 `01c3`, p84 `e13b`, p261 `bc85`, p261 `b8be` |
| v4 | – | p161 `7ac5` |
| v5 | – | p122 `f8aa`, p376 `6758`, p378 `0db6` |
| v6 | p103 `41d3` | – |
| p1 | p386 `9dd6`, p388 `51ca`, p394 `1ae4`, p404 `13a0` | p16 `564b`, p185 `d048`, p185 `fb27`, p390 `71fc`, p395 `d5f8`, p396 `23cb`, p397 `1ea3`, p409 `adae`, p412 `b002` |
| p5 | p211 `7866`, p228 `c6ee` | p200 `6306`, p211 `4716` |
| p6 | – | p110 `c7f5` |
| p7 | – | p288 `9490`, p359 `e990` |
| p8 | – | p340 `191d` |
| p9 | – | p315 `c1d3`, p326 `bc59`, p336 `7dcc`, p359 `e990` |
| p13 | p181 `c3e0` | p160 `ec40`, p181 `578e`, p401 `7245`, p424 `d88b` |
| p14 | – | p215 `444e`, p221 `f5b3`, p437 `9da6` |
| w2 | – | p193 `7664`, p228 `ca2a` |
| w3 | – | p208 `fd8d` |
| w5 | p143 `ce5b`, p250 `5eb4` | – |
| w6 | p215 `ebc9`, p219 `c98c` | p215 `444e`, p268 `1eae` |
| w9 | p159 `6fa5` | p179 `274f`, p437 `ed28` |

Refused, and kept in `rejected`:

- p1, p387 `ff62`: the numbers describe what would happen "if this had been the only effect", and the paragraph does not say that a moving clock runs slow.
- p5, p93 `e480`: it says what a conductor is, not that its voltage is the same everywhere.

**Marked only by the first reader: 3. All kept.**

- p6, p116 `3fcd`, `states`: "the charge density should be high near the sharp corners".
- p14, p213 `8128`: the worked example of two lamps in parallel. It is now one passage with the next block, which holds the answer.
- w4, p79 `6cc4`, `partly`: it says what experiment Thomson did do.

**Same passage, different grade: 20 blocks.** The second reader's grade was taken for 13:

- Raised to `states`, because the block says it outright: v1 p212 `d1a6`; v2 p221 `f5b3` and p152 `76bb`; v6 p55 `0938`; p5 p95 `2f36`; p8 p340 `4b6f`; p13 p157 `7a1d`; w2 p152 `76bb`; w5 p123 `12fa` and `74c6`.
- Lowered to `partly`: p4 p78 `591d` (charges are integer multiples of e, but not that nobody found an exception); p14 p212 `cb0a` (more current is drawn, but not that resistance falls); p15 p220 `5a48` (gives the efficiency, but the reader has to work out the effect of voltage).

The first reader's grade, `states`, was kept for 7: v3 p316 `e55a` ("series configurations give addition"); p1 p184 `1d1c` (time dilation measured at 10 m/s); p4 p57 `9c4c` and p58 `6fc9` (charge comes only in multiples of e); p14 p212 `4f4c` ("a single resistor with a smaller resistance value"); w3 p201 `0356` (a breaker is switched back, a fuse is replaced); w10 p375 `f2b8` (the first half of a sentence that the parser split).

Four pairs of blocks that hold one statement were joined into one passage each. The result, `t1-v1`, is 183 passages, 111 of them `states`.

**`t1-v2`, after the pilot.** The pilot cited four passages that nobody had marked. A third reader graded them without the name of the variant, mixed with four pairs whose answer was already settled. p2 p202 `4a7b`, p7 p123 `74c6`, and w2 p208 `fd8d` became `partly` marks. p12 p175 `6006` went to `rejected`, because it asks what two films do and does not answer. On the settled pairs the reader agreed with three. It called the fourth, p1 p387 `ff62`, `partly` but borderline, and it stays refused. `t1-v2` has 186 passages, 111 of them `states`.

The first reader wrote the Notes and settled the differences, and all three readers are Claude models. The user's sign-off is the only check by a person.

## With and without a section

Each Note runs twice. `given` passes the section of its `home` block, as the app does when the learner writes the Note while reading there. `none` passes no section.

`judgePdfNote` always tries one call without tools first, and only an answer of `not_addressed` starts the second pass, an agent with the source tools.

- `app`, `given`: the first call sees up to 24,000 characters of the section and up to 12,000 characters of search hits from the same chapter.
- `app`, `none`: the first call is **not** skipped. `sectionWindow` falls back to a 36,000-character window: the opening of the first section, then the blocks that a search of the whole book for the Note's words ranks highest, with one block on each side. So with no section, the first call already depends on the word index.
- `plain-search`, `given`: the prompt names the section and its first and last line.
- `plain-search`, `none`: the prompt names the file and its number of lines.

## Commands

```bash
npm run eval:textbook -- --check-marks                 # every mark is found in this branch's parse, 0 model calls
npm run eval:textbook -- --mock                        # the whole harness with a mock judge, 0 model calls
npm run eval:textbook -- --notes v3,p2,w3,n1           # live: these Notes, both variants, both section settings
npm run eval:textbook -- --limit 2 --variant app       # live: 2 Notes of each kind, one variant
npm run eval:textbook -- --log <label>                 # live: everything, appended to experiments.jsonl
npm run eval:textbook -- --from evals/textbook/runs/<file>.jsonl --log <label>
```

`--from` reuses saved judgments and runs only the missing ones, which it adds to the same file. Use it to continue a run that stopped, or to score saved judgments again after the marks change. A judgment is reused only for the same Note text, `home`, section setting, variant, judge model, and parse. To finish sooner, start one process for each variant and section setting, give each its own empty file with `--from`, then join the files and score them with `--from`. Every process then runs under the same load, so the variants stay comparable. `--from` does not notice a change to a prompt, a tool, or the search, so never use `--from` with judgments from another branch.

### On another branch

The suite adds files in `evals/textbook/` and `scripts/eval-textbook.test.ts`, and one optional callback in `server/judge.ts` (`AgentExtraOptions.onMessage`). Merge or cherry-pick them, run `--check-marks`, then run the same Notes with `--log`. Compare the two ledger rows: `commit`, `book.parserVersion`, and `book.parseHash` say what each one measured.

## Metrics

Every rate shows its counts. Percentiles are nearest-rank, so a p95 over fewer than 20 judgments is the maximum.

- **Verdict right**: the verdict equals the expected one.
- **Flagged wrong**: the verdict is `incorrect` or `partially_correct`. On `wrong` Notes this is the share where the learner is told that something is wrong. On the other kinds it is a false alarm.
- **Marks found per Note**: the share of a Note's marked passages that the answer cites, averaged over Notes. The judge prompt asks for 1 to 3 passages, so a Note with 10 marks can reach 0.30 at most. **Marks found** gives the raw counts, and **Of those that state it** counts `states` marks only.
- **Any mark found**: the share of Notes where at least one cited passage is marked.
- **Marks shown**: the share of marked passages whose text was in a prompt or a tool result. It separates what the search reached from what the judge chose to cite.
- **Cited right**: the share of cited passages that are marked. `not_in_book` is left out, because the prompt asks for the closest passage there. **Cited, unmarked** counts cited passages that no reader has judged yet. They count against **Cited right** until they are judged.
- **Total s**: wall-clock time of one judgment. **Search s** is the time a tool call was open, plus the app's own work outside its model calls. **Model s** is the rest, with the start of the Claude Code process in it. Tool time is measured from the message that asks for a tool to the message that holds its result, so it includes the trip through the SDK and is an upper bound.
- **Agent calls**: calls to `askAgentWithUsage`. **Turns** and **Tool calls** are inside them.
- **Paired difference**: the mean difference over the same Notes, ± its paired standard error. A difference inside 2 standard errors is inconclusive.

## Rules

1. State a hypothesis and a label before a live run.
2. After a live run, every unmarked citation goes to a reader without the name of the variant that cited it. The reader's answer becomes a mark or a `rejected` entry, the dataset gets a new version, and every variant is scored again on it with `--from`.
3. Never compare rows from two dataset versions.
4. Report the tables that `eval.ts` prints, with n, in this file and in the PR.
5. `--mock` checks the harness. Its verdicts are right whenever a marked block is within reach, so they say nothing about the model. The harness refuses `--mock --log`.

## Mock run

`npm run eval:textbook -- --mock` judges 40 Notes × 2 variants × 2 section settings in about 7 seconds with 0 errors. The mock judge returns the expected verdict when a marked block is within its reach, so its 1.00 rates only show that every mark can be reached and scored.

## Pilot

Not run yet.
