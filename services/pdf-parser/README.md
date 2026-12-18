# PDF parser sidecar

A local HTTP service that turns a PDF into Markdown with [MinerU](https://github.com/opendatalab/MinerU) 4.x. The API reaches it through `createHttpSidecarParser` in `server/pdf/httpSidecarParser.ts`, and the gate in `server/pdf/gate.ts` sends it the PDFs whose text layer is unusable: scans, garbled fonts, two-column layouts, and heavy math.

## Run

```sh
cd services/pdf-parser
uv sync                    # FastAPI only: /health works, /parse answers 503
uv sync --extra mineru     # adds MinerU (CPU, ONNX Runtime); model weights download on the first parse
uv run uvicorn server:app --host 127.0.0.1 --port 8765
```

Point the API and `npm run eval:pdf` at it:

```sh
export PDF_PARSER_URL=http://127.0.0.1:8765
```

## API

- `GET /health` returns `{"ok": true, "mineru_available": bool}`.
- `POST /parse` takes `multipart/form-data` with `file` (the PDF) and optional `start_page`, `end_page` (1-based, inclusive), and `filename`. It returns `{ title, markdown, total_pages, pages, warnings }`. `pages` is empty for now: MinerU's Markdown export has no page breaks.

Errors: `503` when MinerU is not installed, `400` for a non-PDF, `422` for a page range outside the document, `502` when `mineru-kit` fails, `504` past `PDF_PARSER_TIMEOUT_SECONDS` (default 1800).

## MinerU version

MinerU 4.x dropped the 2.x `mineru -p <in> -o <out> -s <start> -e <end>` command and the `mineru[core]` extra. This service calls `mineru-kit parse <in> -o <out.md> --pages <first>-<last>`, whose page numbers are 1-based.
