# PDF parsing eval

`npm run eval:pdf` measures how much of a paper's prose each PDF parser gets right. It compares `pdfjs` (`createPdfjsParser`, the PDF's own text layer) with MinerU (`createHttpSidecarParser`, the OCR sidecar in `services/pdf-parser`), and shows where the gate in `server/pdf/gate.ts` routes each PDF. It makes 0 LLM calls.

Run it before and after any change to `server/pdf/`, to the MinerU version, or to `DEFAULT_GATE_THRESHOLDS`.

## Dataset

`fixtures/manifest.json` is the Golden Set. The current version is `pdf-v1`: 32 verbatim quotes from 10 arXiv papers, signed off on 2026-12-25. Four papers have two columns. Never edit a version in place: raise `version` and run the baseline again.

Git ignores `fixtures/*.pdf`. Each file name starts with its arXiv id, so download the paper from arXiv and save it under the name in the manifest. Each logged run records the SHA-256 of every PDF it read. A run with papers missing lists them, and `--log` refuses it.

The set covers prose only. No quote comes from a table or a display equation, so the score says nothing about either (`docs/BACKLOG.md` item 15).

## Metric

**Quotes**: how many quotes appear verbatim inside one extracted paragraph after whitespace normalization. `locatePassage` in `server/judge.ts` applies the same test to the judge's quotes, so a missed quote is a sentence the judge could not cite.

The report also gives the gate route and reasons, paragraphs, characters, 60k-character page ranges, warnings and milliseconds.

Pass mark on `pdf-v1`: `pdfjs` finds at least 31 of 32 quotes, and no PDF fails to parse.

## Commands

```sh
npm run eval:pdf                                       # pdfjs only, about 1 second
npm run eval:pdf -- --sidecar http://127.0.0.1:8765    # pdfjs and MinerU, about 5 minutes (or set PDF_PARSER_URL)
npm run eval:pdf -- --log <label>                      # also append the run to experiments.jsonl
npm run eval:pdf -- --dir ~/papers                     # another folder of PDFs (manifest.json read from there)
```

Every run writes `last-report.json`, which git ignores. `experiments.jsonl` is the ledger and is append-only.

## Changing a parser

1. State the hypothesis: which quotes or pages should improve, and why.
2. Bump `PDF_PARSER_VERSION` in `server/pdf/structure.ts` if the same bytes now parse differently.
3. Run with `--log` and compare with the champion below on the same dataset version.
4. Add the result to the table.

## Results (`pdf-v1`)

| Run | Parser | Quotes | Failed PDFs | Total time, 10 PDFs |
|---|---|---:|---:|---:|
| `pdfjs-before-columns` | `pdfjs` 1.0.1 | 15/32 | 0 | 1.2 s |
| `pdfjs-1.1.0-columns-indent-gate` | `pdfjs` 1.1.0 | 30/32 | 0 | 1.3 s |
| `pdfjs-1.2.0-usual-gutter` | **`pdfjs` 1.2.0 (champion)** | **31/32** | 0 | 1.1 s |
| `pdfjs-1.1.0-columns-indent-gate` | MinerU 4.4.6 | 29/32 | 0 | 276 s |

With the gate choosing the parser for each PDF, the score is also 31/32, combining the `pdfjs` 1.2.0 run with the logged MinerU run. MinerU's three misses are small differences in the text, such as "multi-ple".

**Hypothesis for `pdfjs` 1.1.0.** Version 1.0.1 read across the page, so it joined each left-column line to the right-column line beside it, and it made every line of an indented abstract its own paragraph. Cutting pages at the gutter and comparing each indent with the line above should recover the missed quotes without OCR. It recovered 15 of 17.

**Hypothesis for `pdfjs` 1.2.0.** Version 1.1.0 did not cut a two-column page where a large figure leaves few rows of text (LIGO page 2, ResNet page 4). When at least half of a paper's pages have a gutter, cutting such a page at the paper's usual gutter should fix both. It put both pages in reading order. The LIGO quote also needed a second fix: a column's margin came out as 0 on a page whose caption has more lines than its text, so a paragraph was not joined across the two columns. No paper without a column layout changed.

### The quote `pdfjs` 1.2.0 misses

ResNet, "But experiments show that our current solvers...": the paragraph crosses into a column that opens with a figure, and the figure's labels come between its two halves.

## Gate calibration

`maxMathGlyphPageRatio` is the share of pages with math glyphs above which a PDF goes to MinerU. At the first value, 0.2, all ten papers went to MinerU. It is now 0.7:

| Paper | Pages with math | Route |
|---|---:|---|
| word2vec | 3/12 | `text_layer` |
| LIGO | 5/16 | `text_layer` |
| YOLO | 4/10 | `text_layer` |
| DistilBERT | 2/5 | `text_layer` |
| ResNet | 5/12 | `text_layer` |
| Transformer | 8/15 | `text_layer` |
| BERT | 9/16 | `text_layer` |
| LoRA | 22/26 | `ocr_sidecar` |
| hep-th/9108001 | 15/17 | `ocr_sidecar` |
| GANs | 8/9 | `ocr_sidecar` |

No paper falls between 56% and 85%, so any value in that range routes these ten the same way. The value was chosen on the same ten papers it is reported on.

A PDF routed to `text_layer` loses the structure of its formulas and tables, and these scores do not show that loss.
