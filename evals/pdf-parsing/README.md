# PDF parsing eval

Compares the `pdfjs-dist` text-layer parser (`createPdfjsParser`) with the OCR sidecar (`createHttpSidecarParser`, services/pdf-parser) on your own PDFs, and shows where the gate in `server/pdf/gate.ts` would route each one. Use it to calibrate `DEFAULT_GATE_THRESHOLDS`.

## Fixtures

Drop PDFs into `evals/pdf-parsing/fixtures/`. Git ignores `fixtures/*.pdf`, so papers stay local.

Optionally add `fixtures/manifest.json` to tag papers and list sentences that must come through verbatim:

```json
{
  "papers": {
    "example.pdf": {
      "tags": ["two-column", "math"],
      "quotes": ["A verbatim sentence copied from the paper."]
    }
  }
}
```

A quote counts as found when one extracted paragraph contains it after whitespace normalization, the same test `locatePassage` in `server/judge.ts` applies to the judge's quotes.

## Run

```sh
npm run eval:pdf                                       # pdfjs only
npm run eval:pdf -- --sidecar http://127.0.0.1:8765    # pdfjs and the sidecar (or set PDF_PARSER_URL)
npm run eval:pdf -- --dir ~/papers                     # another folder of PDFs (manifest.json read from there)
```

For each PDF and parser the report gives the gate route and reasons, extracted paragraphs (`articleParagraphs`), their total characters, the number of 60k-character page ranges (`planPageRanges`), quotes found, warnings, and elapsed milliseconds. It prints a Markdown table and writes `evals/pdf-parsing/last-report.json`, which git ignores.
