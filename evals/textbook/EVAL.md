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
| `paraphrase` | 16 | `correct` | An idea the book states. The Note names its subject as the book does, and says the rest in other words |
| `wrong` | 10 | `incorrect` (8) or `partially_correct` (2) | Close to the book, but wrong |
| `not_in_book` | 8 | `not_addressed` | On topic, but the book does not say it |

Every Note names its subject, so that a reader who sees only the Note knows what it is about. The learner's own Notes do this, and in a whole textbook nothing else says which topic a Note belongs to.

On average, 42% of the content words of a `paraphrase` Note are also in the marked passage that shares the most words with it (range 22% to 75%). For `wrong` Notes it is about 65%, and for `verbatim` Notes 100%.

The Notes are new. They copy the length and style of the learner's own Notes (short, one plain fact) and none of their content.

### Marks

A mark is one passage of the book that settles the Note, or one of its claims. Every such passage is marked, in every chapter.

- `claims`, on a Note: its claims, when it makes more than one. p3, p4, w3, and w4 do. A Note without `claims` makes one claim.
- `stance`: `supports` or `contradicts`.
- `grade`: `states` when the passage settles the whole Note. `partly` when the Note makes several claims and the passage settles at least one, but not all. `claims` on the passage says which. A Note with one claim cannot have a `partly` passage.
- `blocks`: the block that holds the passage, or several. A passage that does not say what it is about is joined with the block near it that does, if the two together settle the Note. A sentence that the parser split is joined too. Citing any one of the blocks finds the passage.
- `home`: the block the learner was reading. For `not_in_book` it is the closest topic.

Two lists hold blocks that are not marks:

- `related`: a special case, an example, or a consequence. It is about the topic, but does not settle the Note or any claim in it. A variant does not have to find it. A citation of it counts neither as right nor as wrong, and has its own column.
- `rejected`: a block that a variant cited or a reader proposed, and that does not help to decide. A citation of it counts as wrong.

An example is `states` when it shows everything the Note says and gives the reason, because the reason holds for every case. An example without the reason is `related`. For a Note that says something "can" happen (p7), one example is enough. For a `wrong` Note, one counterexample is enough. "X, not Y" is one claim when Y only denies X, and so is "X because Y".

A block id is a hash of the block's own text, so it needs no second hash. `anchor` is a quote of a few words. When a parser change gives a block a new id, the harness finds the mark by its anchor on the same page or one beside it, and says how many it found that way. When it finds none, the run stops.

### How the marks were made

1. The first reader read the chapters the Notes come from and searched the parsed text with regular expressions for synonyms. The app's search was not used.
2. A second reader (`claude-opus-5-6`, effort `medium`) marked the same Notes from the book text and the marking rules. It did not see the first reader's marks, the kinds, or the expected verdicts.
3. Each difference was settled by reading the block again. See [Differences between the readers](#differences-between-the-readers).

For `not_in_book`, `absence` records the search terms and what their hits were about.

### Differences between the readers

The grades in this section up to `t1-v5` use the old meaning of `partly`: a material part, a special case, or a direct consequence. `t1-v6` graded every passage again.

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

- p1, p387 `ff62`: the numbers describe what would happen "if this had been the only effect", and the paragraph does not say that a moving clock runs slow. `t1-v4` marks it `partly`.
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

**`t1-v3`, after the user read the Notes.** The user found the Notes incomplete: in a large body of text, a Note has to state its subject. 21 Notes did not, or only hinted at it, and were reworded: p1 to p16, w1, w2, w8, n5, and n7. For example, "a piece of metal" became "a conductor", and "a coil" became "an inductor". Each Note keeps its claim, so the marks, grades, and expected verdicts are the same. The first reader reworded the Notes and checked the marks against the new words. A second reader did so for `t1-v4`. p12 no longer needs its `doubt`. The search terms and counts in the `absence` of n2, n3, n6, and n7 were corrected, and one anchor of p1 lost a word from a figure caption.

The wording changes what the word index can find. With no section, the first call of `app` sees a window that a search for the Note's words picks. For the 16 `paraphrase` Notes, measured with 0 model calls:

| | `t1-v2` | `t1-v3` |
|---|---:|---:|
| Notes with a `states` passage in the window | 10/16 | 15/16 |
| `states` passages in the window | 14/47 | 38/47 |
| All marked passages in the window | 23/88 | 66/88 |

`t1-v2` therefore made the word index look worse than it is for Notes that name their subject.

**`t1-v4`, after a second reader read the 21 reworded Notes.** The reader (`claude-opus-5-6`, effort `medium`) saw the new words, the 107 marked and rejected passages of these Notes without their grades, and the book. It gave the expected verdict on all 21 Notes and agreed on 82 of the 107 passages. The first reader settled the differences:

- **Two Notes reworded.** p2 now says "mostly through the space beside the wires", because the book says that a little energy enters the wires as heat. p10 now says "An inductor", not "A large inductor", because the passage is about any inductor in a broken circuit.
- **15 grades changed.** 13 went from `states` to `partly`, because the block gives one example or one part: p1 `1d1c`, `51ca`, `13a0`; p2 `890b`, `285c`; p4 `9c4c`, `6fc9`; p5 `0d8e`, `7866`, `c6ee`; p6 `3fcd`; p8 `4b6f`; p13 `7a1d`. p14 `9ca5` went up to `states`. p1 `ff62` went from `rejected` to `partly`.
- **7 grades kept.** `states`: w2 `40d0`, `76bb`, `786c`, `6cec`; p5 `2f36`; p13 `c3e0`. `partly`: p2 `4a7b`.
- **25 passages added**, all `partly`: 8 for p1, 3 each for p5, p6, p14, and w2, 2 each for p9 and w8, 1 for p13.
- **17 passages refused** and put in `rejected`: 5 for p5, 3 each for p9 and w2, 2 each for p13 and p14, 1 each for p1 and p7.

The other 3 of the 25 differences were a fault in the reader's file. The indexer cuts a block of more than about 4,000 characters into pieces that share one id, and the file showed only the last piece. The book has two such blocks, p359 `e990` and p373 `e50d`. For p7 and p11 the reader found the right text in the book and agreed with the mark. For p9 `e990` a new reader read the whole block, mixed with three passages whose grade was settled, and graded it `states`. It stays `partly`, because it shows one circuit, like p326 `bc59`. The `doubt` of p9 says so. No reading before `t1-v3` had this fault.

`t1-v4` has 212 passages, 99 of them `states`. The same measurement with 0 model calls, for the 16 `paraphrase` Notes with no section:

| | `t1-v3` | `t1-v3` words, `t1-v4` marks | `t1-v4` |
|---|---:|---:|---:|
| Notes with a `states` passage in the window | 15/16 | 15/16 | 15/16 |
| `states` passages in the window | 38/47 (81%) | 30/35 (86%) | 30/35 (86%) |
| All marked passages in the window | 66/88 (75%) | 78/109 (72%) | 78/109 (72%) |

The middle column shows that the whole difference between `t1-v3` and `t1-v4` comes from the marks. The two rewordings changed no count, and the search did not change. So the higher share of `states` passages does not mean that the search got better.

**`t1-v5`, after the user looked at the marks on the review page.** The page showed only the `anchor` of each mark, and the user asked how the system can know what a few words refer to. The judge never sees an `anchor`. It gets whole blocks under their section titles. But some marked blocks do not name their subject either, so the first reader read all 212 passages and the 19 `rejected` blocks again, and asked of each `states` passage if its own blocks settle the Note. For 8 they do not:

- **7 went from `states` to `partly`.** p8 p340 `5438` does not name the capacitor. w5 p60 `caed` does not say whose field it is about, and w5 p123 `12fa` with `74c6` says "c/1" where it means the line of charge. w6 p219 `c98c` is only a formula, and w6 p215 `ebc9` is only about pipes. w9 p158 `e6c9` has only the symbols of the two energies, and w9 p242 `b33a` does not say that the fields belong to a wave.
- **Two p15 passages became one.** p220 `65cc` says "This quantity" and never names the efficiency, which p220 `5a48` names. Together they state the Note, and they are the only passage of p15.

Three close cases stay `states`: w8 p341 `eb08` says "load" and "transmission line", but also says that a load impedance that is too small lowers the power. w9 p158 `e167` is a heading, and its section title names the plane wave. p10 p326 `bc59` says "RL circuit" and "inductive circuit".

`t1-v5` has 211 passages, 92 of them `states`. The Notes, expected verdicts, and `rejected` blocks are the same. No second reader checked these 8 changes, and `t1-v6` replaces them. The same measurement with 0 model calls, for the 16 `paraphrase` Notes with no section:

| | `t1-v4` | `t1-v5` |
|---|---:|---:|
| Notes with a `states` passage in the window | 15/16 | 15/16 |
| `states` passages in the window | 30/35 (86%) | 29/34 (85%) |
| All marked passages in the window | 78/109 (72%) | 77/108 (71%) |

The words of the Notes and the search are the same, so the whole difference comes from the marks.

**`t1-v6`, after the user corrected the meaning of `partly`.** `partly` is for a Note that makes several claims of which the passage settles only some. It is not for a passage that does not say what it is about. The definitions under [Marks](#marks) replace the old ones, and every passage was graded again.

| | `t1-v4` | `t1-v5` | `t1-v6` |
|---|---:|---:|---:|
| `states` | 99 | 92 | 104 |
| `partly` | 113 | 119 | 5 |
| `related` | – | – | 107 |
| `rejected` | 19 | 19 | 3 |

- **96 blocks went from `partly` to `related`**, and 22 from `partly` to `states`, most of them joined with a block near them. 5 stay `partly`: p3 `1dfa`; p4 `9c4c`, `6fc9`, `591d`; w3 `fd8d`.
- **The 7 passages that `t1-v5` lowered:** 6 are `states` again, joined with the text that names their subject. w6 p215 `ebc9` is only about pipes and is `related`.
- **16 of the 19 `rejected` blocks moved:** 14 to `related`, and 2 (p5 p199 `4e74`, p7 p373 `9ad1`) into a joined `states` passage.
- **23 passages have more than one block.** 6 of these blocks were in no list before. They name the subject of the block near them, or give the reason for what it says.

Every Note other than `not_in_book` has at least one `states` passage. The Notes and expected verdicts are the same.

A new second reader (`claude-opus-5-6`, effort `medium`) graded 230 passages with only the new definitions and the book, without the first reader's grades or the expected verdicts. It gave the expected verdict on all 32 Notes and the same grade on 205 of 230 passages. Of the 25 differences, the reader's grade was taken for 15. 13 went up to `states`, because the example gives its reason or the joined text settles the Note: p5 `0d8e`, `771c`, `7d91`, `4e74`; p6 `fd3e`, `3fcd`; v6 `771c`, `2f36`; p14 `9a68` with `8128`, `4b51`, `0fe9`, `444e`; w6 `444e`. p9 `4cad` and w2 `b8be` became `related`. The first reader's grade was kept for 10:

- `related`: w9 `d5b8`, p1 `b002`, p14 `ac1d`, where the reader said `states`. p2 `890b` and `285c`, where the reader counted two claims and said `partly`.
- `states`: v2 `f5b3`, where the reader said `related`. w4 `925b`, joined with `2ff7`, where the reader said `partly` for the claim about Thomson.
- `rejected`: p5 `e480`, which only defines a conductor, and p12 `6006` and p14 `673c`, which ask a question and do not answer it. The reader said `related`.

The same measurement with 0 model calls, for the 16 `paraphrase` Notes with no section:

| | `t1-v5` | `t1-v6` |
|---|---:|---:|
| Notes with a `states` passage in the window | 15/16 | 15/16 |
| `states` passages in the window | 29/34 (85%) | 35/43 (81%) |
| All marked passages in the window | 77/108 (71%) | 39/47 (83%) |

The search did not change, so the whole difference comes from the marks. The one Note without a passage in the window is p7.

The first reader wrote the Notes and settled the differences, and every reader is a Claude model. No second reader has seen the new words that p2 and p10 got in `t1-v4`. The user's sign-off is the only check by a person.

### Sentences the parser split

In 17 of the 109 marked passages of `t1-v6`, the sentence that carries the point is in separate pieces in the parsed text. The same is true of 13 of the 107 `related` passages and 1 of the 3 `rejected` blocks. The parser (`pdfjs` 1.2.0) cuts a sentence in these places:

- **At a page end or a column end.** w10 p375 `f2b8`: "Diamagnetic materials … are repelled" and "from regions of strong magnetic field" are in different blocks.
- **Around an equation on its own line.** v2 p266 `1f53` starts with "which is the equation of continuity". Some of these equations are also missing from the parsed text or damaged. w8 p341 `edf0` lost its exponents.
- **Where a margin caption is mixed into the text.** p14 p215 `0fe9` and `444e` each hold a part of one caption.

A few passages also miss a printed word. p12 p159 `8c56` ends with "over-", and "lap" is gone. Both variants read this text, so a split sentence can cost either of them a passage. The parser was not changed.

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
- **Marks found per Note**: the share of a Note's marked passages that the answer cites, averaged over Notes. The judge prompt asks for 1 to 3 passages, so a Note with 10 marks can reach 0.30 at most. **Marks found** gives the raw counts, and **Of those that state it** counts `states` marks only. `related` passages are in none of these counts.
- **Any mark found**: the share of Notes where at least one cited passage is marked.
- **Marks shown**: the share of marked passages whose text was in a prompt or a tool result. It separates what the search reached from what the judge chose to cite.
- **Cited right**: the share of cited passages that are marked. `not_in_book` is left out, because the prompt asks for the closest passage there. **Cited, related** counts cited passages in `related`. They are in neither part of the **Cited right** fraction. **Cited, unmarked** counts cited passages that no reader has judged yet. They count against **Cited right** until they are judged.
- **Total s**: wall-clock time of one judgment. **Search s** is the time a tool call was open, plus the app's own work outside its model calls. **Model s** is the rest, with the start of the Claude Code process in it. Tool time is measured from the message that asks for a tool to the message that holds its result, so it includes the trip through the SDK and is an upper bound.
- **Agent calls**: calls to `askAgentWithUsage`. **Turns** and **Tool calls** are inside them.
- **Paired difference**: the mean difference over the same Notes, ± its paired standard error. A difference inside 2 standard errors is inconclusive.

## Rules

1. State a hypothesis and a label before a live run.
2. After a live run, every unmarked citation goes to a reader without the name of the variant that cited it. The reader's answer becomes a mark, a `related` entry, or a `rejected` entry, the dataset gets a new version, and every variant is scored again on it with `--from`.
3. Never compare rows from two dataset versions.
4. Report the tables that `eval.ts` prints, with n, in this file and in the PR.
5. `--mock` checks the harness. Its verdicts are right whenever a marked block is within reach, so they say nothing about the model. The harness refuses `--mock --log`.

## Mock run

`npm run eval:textbook -- --mock` judges 40 Notes × 2 variants × 2 section settings in about 7 seconds with 0 errors. The mock judge returns the expected verdict when a marked block is within its reach, so its 1.00 rates only show that every mark can be reached and scored.

## Pilot

The pilot ran on `t1-v2`. Four of its 12 Notes (p2, p7, p12, w2) have had new words since then, so its numbers do not describe `t1-v6`. Its other 32 judgments are scored again on `t1-v6` in [The pilot on `t1-v6`](#the-pilot-on-t1-v6).

12 Notes, 3 of each kind (v3, v5, v6, p2, p7, p12, w2, w3, w7, n1, n4, n8), both variants, both section settings: 48 live judgments, 0 errors, $4.52. The judgments add up to 320 s. They ran in six processes at once and finished in 92 s. The judgments were made at commit `62f085e` on `t1-v1`, and scored at `d653a95` on `t1-v2`. The two commits differ only in marks. Ledger label: `pilot-12-notes`.

A pilot of 3 Notes per kind shows that the harness works. It does not settle the hypotheses.

1. **Verdicts:** `app` was right on 24 of 24 judgments and `plain-search` on 23 of 24. The one miss is w3 with no section: `plain-search` said `incorrect`, the expected verdict is `partially_correct`, and the marks already record that `incorrect` is defensible.
2. **Passages:** each variant cited at least one marked passage on 9 of 9 Notes in both settings. The difference in marked passages found is inconclusive.
3. **Time:** no clear difference between the variants. The median is 5 to 8 s. Tool calls and the app's own search take at most 0.12 s of one judgment, and the rest is model time. Building the word index for the whole book takes 0.14 s.
4. **Cost:** `plain-search` cost less than `app` on the same Notes, by $0.094 ± 0.012 with no section and $0.050 ± 0.012 with one. This contradicts hypothesis 3. The likely reason is how much text the model gets: with no section, one `app` judgment showed the model 73 blocks on average, and one `plain-search` judgment showed it 16.
5. **Hypothesis 2 has one sign for it:** with no section, the first call of `app` answered `not_addressed` on 2 of 3 `paraphrase` Notes (p2 and p7), and the second pass then found the passages. In `t1-v2` neither Note named its subject. With a section, the first call answered all 3.

| Section | Variant | Kind | n | Verdict right | Flagged wrong | Marks found per Note | Marks found | Of those that state it | Any mark found | Marks shown | Cited right | Cited, unmarked | Errors |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| none | app | verbatim | 3 | 1.00 (3/3) | 0.00 (0/3) | 0.33 | 0.31 (5/16) | 0.45 (5/11) | 1.00 (3/3) | 0.81 (13/16) | 1.00 (6/6) | 0 | 0 |
| none | app | paraphrase | 3 | 1.00 (3/3) | 0.00 (0/3) | 0.33 | 0.29 (4/14) | 0.67 (4/6) | 1.00 (3/3) | 0.50 (7/14) | 1.00 (6/6) | 0 | 0 |
| none | app | wrong | 3 | 1.00 (3/3) | 1.00 (3/3) | 0.43 | 0.38 (6/16) | 0.33 (3/9) | 1.00 (3/3) | 0.56 (9/16) | 1.00 (8/8) | 0 | 0 |
| none | app | not_in_book | 3 | 1.00 (3/3) | 0.00 (0/3) | – | – | – | – | – | – | 0 | 0 |
| none | app | all | 12 | 1.00 (12/12) | 0.25 (3/12) | 0.37 | 0.33 (15/46) | 0.46 (12/26) | 1.00 (9/9) | 0.63 (29/46) | 1.00 (20/20) | 0 | 0 |
| none | plain-search | verbatim | 3 | 1.00 (3/3) | 0.00 (0/3) | 0.29 | 0.25 (4/16) | 0.36 (4/11) | 1.00 (3/3) | 0.44 (7/16) | 1.00 (5/5) | 0 | 0 |
| none | plain-search | paraphrase | 3 | 1.00 (3/3) | 0.00 (0/3) | 0.39 | 0.36 (5/14) | 0.50 (3/6) | 1.00 (3/3) | 0.50 (7/14) | 0.86 (6/7) | 0 | 0 |
| none | plain-search | wrong | 3 | 0.67 (2/3) | 1.00 (3/3) | 0.32 | 0.25 (4/16) | 0.44 (4/9) | 1.00 (3/3) | 0.44 (7/16) | 1.00 (6/6) | 0 | 0 |
| none | plain-search | not_in_book | 3 | 1.00 (3/3) | 0.00 (0/3) | – | – | – | – | – | – | 0 | 0 |
| none | plain-search | all | 12 | 0.92 (11/12) | 0.25 (3/12) | 0.33 | 0.28 (13/46) | 0.42 (11/26) | 1.00 (9/9) | 0.46 (21/46) | 0.94 (17/18) | 0 | 0 |
| given | app | verbatim | 3 | 1.00 (3/3) | 0.00 (0/3) | 0.33 | 0.31 (5/16) | 0.45 (5/11) | 1.00 (3/3) | 0.56 (9/16) | 1.00 (6/6) | 0 | 0 |
| given | app | paraphrase | 3 | 1.00 (3/3) | 0.00 (0/3) | 0.44 | 0.43 (6/14) | 0.83 (5/6) | 1.00 (3/3) | 0.64 (9/14) | 0.89 (8/9) | 0 | 0 |
| given | app | wrong | 3 | 1.00 (3/3) | 1.00 (3/3) | 0.28 | 0.19 (3/16) | 0.33 (3/9) | 1.00 (3/3) | 0.44 (7/16) | 1.00 (5/5) | 0 | 0 |
| given | app | not_in_book | 3 | 1.00 (3/3) | 0.00 (0/3) | – | – | – | – | – | – | 0 | 0 |
| given | app | all | 12 | 1.00 (12/12) | 0.25 (3/12) | 0.35 | 0.30 (14/46) | 0.50 (13/26) | 1.00 (9/9) | 0.54 (25/46) | 0.95 (19/20) | 0 | 0 |
| given | plain-search | verbatim | 3 | 1.00 (3/3) | 0.00 (0/3) | 0.29 | 0.25 (4/16) | 0.36 (4/11) | 1.00 (3/3) | 0.50 (8/16) | 1.00 (5/5) | 0 | 0 |
| given | plain-search | paraphrase | 3 | 1.00 (3/3) | 0.00 (0/3) | 0.39 | 0.36 (5/14) | 0.67 (4/6) | 1.00 (3/3) | 0.57 (8/14) | 1.00 (6/6) | 0 | 0 |
| given | plain-search | wrong | 3 | 1.00 (3/3) | 1.00 (3/3) | 0.28 | 0.19 (3/16) | 0.33 (3/9) | 1.00 (3/3) | 0.50 (8/16) | 1.00 (4/4) | 0 | 0 |
| given | plain-search | not_in_book | 3 | 1.00 (3/3) | 0.00 (0/3) | – | – | – | – | – | – | 0 | 0 |
| given | plain-search | all | 12 | 1.00 (12/12) | 0.25 (3/12) | 0.32 | 0.26 (12/46) | 0.42 (11/26) | 1.00 (9/9) | 0.52 (24/46) | 1.00 (15/15) | 0 | 0 |

| Section | Variant | Kind | n | Total s p50 / p95 | Search s p50 / p95 | Model s p50 / p95 | Avg $ | Total $ | Agent calls | Turns | Tool calls | Tools used |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| none | app | verbatim | 3 | 5.67 / 5.70 | 0.01 / 0.01 | 5.66 / 5.68 | 0.1005 | 0.302 | 1.00 | 2.00 | 0.00 | none |
| none | app | paraphrase | 3 | 8.48 / 12.63 | 0.02 / 0.06 | 8.42 / 12.61 | 0.1796 | 0.539 | 1.67 | 4.00 | 0.67 | search 1, read 1 |
| none | app | wrong | 3 | 5.39 / 7.97 | 0.01 / 0.01 | 5.39 / 7.96 | 0.1247 | 0.374 | 1.00 | 2.00 | 0.00 | none |
| none | app | not_in_book | 3 | 10.78 / 10.79 | 0.05 / 0.07 | 10.72 / 10.73 | 0.2129 | 0.639 | 2.00 | 6.00 | 2.00 | search 6 |
| none | app | all | 12 | 5.70 / 12.63 | 0.01 / 0.07 | 5.68 / 12.61 | 0.1544 | 1.853 | 1.42 | 3.50 | 0.67 | search 7, read 1 |
| none | plain-search | verbatim | 3 | 7.20 / 7.41 | 0.02 / 0.03 | 7.17 / 7.39 | 0.0436 | 0.131 | 1.00 | 3.33 | 1.33 | grep 3, read 1 |
| none | plain-search | paraphrase | 3 | 8.45 / 11.20 | 0.05 / 0.06 | 8.42 / 11.15 | 0.0759 | 0.228 | 1.00 | 5.67 | 3.67 | grep 9, read 2 |
| none | plain-search | wrong | 3 | 7.51 / 7.66 | 0.04 / 0.06 | 7.49 / 7.59 | 0.0581 | 0.174 | 1.00 | 4.67 | 2.67 | grep 7, read 1 |
| none | plain-search | not_in_book | 3 | 5.80 / 9.72 | 0.04 / 0.06 | 5.76 / 9.66 | 0.0648 | 0.195 | 1.00 | 5.33 | 3.33 | grep 10 |
| none | plain-search | all | 12 | 7.41 / 11.20 | 0.04 / 0.06 | 7.39 / 11.15 | 0.0606 | 0.727 | 1.00 | 4.75 | 2.75 | grep 29, read 4 |
| given | app | verbatim | 3 | 5.25 / 5.69 | 0.05 / 0.06 | 5.19 / 5.66 | 0.0805 | 0.241 | 1.00 | 2.00 | 0.00 | none |
| given | app | paraphrase | 3 | 5.04 / 8.67 | 0.03 / 0.05 | 4.99 / 8.64 | 0.0877 | 0.263 | 1.00 | 2.00 | 0.00 | none |
| given | app | wrong | 3 | 2.84 / 6.57 | 0.04 / 0.04 | 2.80 / 6.53 | 0.0834 | 0.250 | 1.00 | 2.00 | 0.00 | none |
| given | app | not_in_book | 3 | 9.71 / 10.02 | 0.09 / 0.12 | 9.64 / 9.90 | 0.1725 | 0.518 | 2.00 | 6.00 | 2.00 | search 6 |
| given | app | all | 12 | 5.25 / 10.02 | 0.04 / 0.12 | 5.19 / 9.90 | 0.1060 | 1.272 | 1.25 | 3.00 | 0.50 | search 6 |
| given | plain-search | verbatim | 3 | 8.03 / 8.71 | 0.03 / 0.04 | 8.00 / 8.68 | 0.0663 | 0.199 | 1.00 | 4.00 | 2.00 | read 4, grep 2 |
| given | plain-search | paraphrase | 3 | 5.57 / 6.68 | 0.02 / 0.03 | 5.55 / 6.65 | 0.0475 | 0.143 | 1.00 | 3.33 | 1.33 | read 3, grep 1 |
| given | plain-search | wrong | 3 | 3.91 / 4.98 | 0.02 / 0.03 | 3.89 / 4.95 | 0.0450 | 0.135 | 1.00 | 3.33 | 1.33 | read 2, grep 2 |
| given | plain-search | not_in_book | 3 | 6.57 / 6.81 | 0.04 / 0.04 | 6.54 / 6.77 | 0.0637 | 0.191 | 1.00 | 5.00 | 3.00 | grep 7, read 2 |
| given | plain-search | all | 12 | 6.17 / 8.71 | 0.03 / 0.04 | 6.13 / 8.68 | 0.0556 | 0.668 | 1.00 | 3.92 | 1.92 | read 11, grep 12 |

| Paired difference | Metric | n | Δ ± SE | Outside 2 SE |
| --- | --- | --- | --- | --- |
| plain-search − app, section none | verdict right | 12 | -0.083 ± 0.083 | no, inconclusive |
| plain-search − app, section none | share of marked passages found | 9 | -0.034 ± 0.038 | no, inconclusive |
| plain-search − app, section none | total s | 12 | 0.458 ± 0.830 | no, inconclusive |
| plain-search − app, section none | cost $ | 12 | -0.094 ± 0.012 | yes |
| plain-search − app, section given | verdict right | 12 | 0.000 ± 0.000 | no, inconclusive |
| plain-search − app, section given | share of marked passages found | 9 | -0.032 ± 0.022 | no, inconclusive |
| plain-search − app, section given | total s | 12 | -0.085 ± 0.743 | no, inconclusive |
| plain-search − app, section given | cost $ | 12 | -0.050 ± 0.012 | yes |
| section given − none, app | verdict right | 12 | 0.000 ± 0.000 | no, inconclusive |
| section given − none, app | share of marked passages found | 9 | -0.013 ± 0.047 | no, inconclusive |
| section given − none, app | total s | 12 | -1.137 ± 0.775 | no, inconclusive |
| section given − none, app | cost $ | 12 | -0.048 ± 0.011 | yes |
| section given − none, plain-search | verdict right | 12 | 0.083 ± 0.083 | no, inconclusive |
| section given − none, plain-search | share of marked passages found | 9 | -0.011 ± 0.030 | no, inconclusive |
| section given − none, plain-search | total s | 12 | -1.679 ± 0.722 | yes |
| section given − none, plain-search | cost $ | 12 | -0.005 ± 0.008 | no, inconclusive |

### The pilot on `t1-v6`

The 32 pilot judgments of the 8 Notes that kept their words (v3, v5, v6, w3, w7, n1, n4, n8), scored again with 0 model calls. Ledger label: `pilot-8-notes-t1-v6-rescored`. No `paraphrase` Note is among them, so the table says nothing about hypothesis 2. Times, cost, and tools are those of the pilot.

No judgment cited a `related`, a `rejected`, or an unmarked passage. The verdicts have not changed: `app` is right on 16 of 16 and `plain-search` on 15 of 16, with the same miss on w3. Do not compare the passage counts with the pilot table above, which uses other marks.

| Section | Variant | Kind | n | Verdict right | Flagged wrong | Marks found per Note | Marks found | Of those that state it | Any mark found | Marks shown | Cited right | Cited, related | Cited, unmarked | Errors |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| none | app | verbatim | 3 | 1.00 (3/3) | 0.00 (0/3) | 0.60 | 0.42 (5/12) | 0.42 (5/12) | 1.00 (3/3) | 0.92 (11/12) | 1.00 (6/6) | 0 | 0 | 0 |
| none | app | wrong | 2 | 1.00 (2/2) | 1.00 (2/2) | 0.58 | 0.60 (3/5) | 0.75 (3/4) | 1.00 (2/2) | 1.00 (5/5) | 1.00 (5/5) | 0 | 0 | 0 |
| none | app | not_in_book | 3 | 1.00 (3/3) | 0.00 (0/3) | – | – | – | – | – | – | 0 | 0 | 0 |
| none | app | all | 8 | 1.00 (8/8) | 0.25 (2/8) | 0.59 | 0.47 (8/17) | 0.50 (8/16) | 1.00 (5/5) | 0.94 (16/17) | 1.00 (11/11) | 0 | 0 | 0 |
| none | plain-search | verbatim | 3 | 1.00 (3/3) | 0.00 (0/3) | 0.55 | 0.33 (4/12) | 0.33 (4/12) | 1.00 (3/3) | 0.42 (5/12) | 1.00 (5/5) | 0 | 0 | 0 |
| none | plain-search | wrong | 2 | 0.50 (1/2) | 1.00 (2/2) | 0.42 | 0.40 (2/5) | 0.50 (2/4) | 1.00 (2/2) | 0.40 (2/5) | 1.00 (4/4) | 0 | 0 | 0 |
| none | plain-search | not_in_book | 3 | 1.00 (3/3) | 0.00 (0/3) | – | – | – | – | – | – | 0 | 0 | 0 |
| none | plain-search | all | 8 | 0.88 (7/8) | 0.25 (2/8) | 0.50 | 0.35 (6/17) | 0.38 (6/16) | 1.00 (5/5) | 0.41 (7/17) | 1.00 (9/9) | 0 | 0 | 0 |
| given | app | verbatim | 3 | 1.00 (3/3) | 0.00 (0/3) | 0.60 | 0.42 (5/12) | 0.42 (5/12) | 1.00 (3/3) | 0.58 (7/12) | 1.00 (6/6) | 0 | 0 | 0 |
| given | app | wrong | 2 | 1.00 (2/2) | 1.00 (2/2) | 0.42 | 0.40 (2/5) | 0.50 (2/4) | 1.00 (2/2) | 0.60 (3/5) | 1.00 (4/4) | 0 | 0 | 0 |
| given | app | not_in_book | 3 | 1.00 (3/3) | 0.00 (0/3) | – | – | – | – | – | – | 0 | 0 | 0 |
| given | app | all | 8 | 1.00 (8/8) | 0.25 (2/8) | 0.52 | 0.41 (7/17) | 0.44 (7/16) | 1.00 (5/5) | 0.59 (10/17) | 1.00 (10/10) | 0 | 0 | 0 |
| given | plain-search | verbatim | 3 | 1.00 (3/3) | 0.00 (0/3) | 0.55 | 0.33 (4/12) | 0.33 (4/12) | 1.00 (3/3) | 0.50 (6/12) | 1.00 (5/5) | 0 | 0 | 0 |
| given | plain-search | wrong | 2 | 1.00 (2/2) | 1.00 (2/2) | 0.42 | 0.40 (2/5) | 0.50 (2/4) | 1.00 (2/2) | 1.00 (5/5) | 1.00 (3/3) | 0 | 0 | 0 |
| given | plain-search | not_in_book | 3 | 1.00 (3/3) | 0.00 (0/3) | – | – | – | – | – | – | 0 | 0 | 0 |
| given | plain-search | all | 8 | 1.00 (8/8) | 0.25 (2/8) | 0.50 | 0.35 (6/17) | 0.38 (6/16) | 1.00 (5/5) | 0.65 (11/17) | 1.00 (8/8) | 0 | 0 | 0 |

| Paired difference | Metric | n | Δ ± SE | Outside 2 SE |
| --- | --- | --- | --- | --- |
| plain-search − app, section none | verdict right | 8 | -0.125 ± 0.125 | no, inconclusive |
| plain-search − app, section none | share of marked passages found | 5 | -0.095 ± 0.066 | no, inconclusive |
| plain-search − app, section none | total s | 8 | 0.185 ± 0.966 | no, inconclusive |
| plain-search − app, section none | cost $ | 8 | -0.097 ± 0.017 | yes |
| plain-search − app, section given | verdict right | 8 | 0.000 ± 0.000 | no, inconclusive |
| plain-search − app, section given | share of marked passages found | 5 | -0.029 ± 0.029 | no, inconclusive |
| plain-search − app, section given | total s | 8 | 0.104 ± 1.072 | no, inconclusive |
| plain-search − app, section given | cost $ | 8 | -0.056 ± 0.017 | yes |
| section given − none, app | verdict right | 8 | 0.000 ± 0.000 | no, inconclusive |
| section given − none, app | share of marked passages found | 5 | -0.067 ± 0.067 | no, inconclusive |
| section given − none, app | total s | 8 | -0.398 ± 0.248 | no, inconclusive |
| section given − none, app | cost $ | 8 | -0.031 ± 0.006 | yes |
| section given − none, plain-search | verdict right | 8 | 0.125 ± 0.125 | no, inconclusive |
| section given − none, plain-search | share of marked passages found | 5 | 0.000 ± 0.000 | no, inconclusive |
| section given − none, plain-search | total s | 8 | -0.479 ± 0.675 | no, inconclusive |
| section given − none, plain-search | cost $ | 8 | 0.009 ± 0.005 | no, inconclusive |
