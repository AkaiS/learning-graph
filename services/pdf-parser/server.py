"""Local PDF parsing sidecar for Learning Graph.

`server/pdf/httpSidecarParser.ts` posts a PDF to `POST /parse` with `format=middle_json`
and gets MinerU's `docvortex.middle` 2.0 JSON back; `format=markdown` returns Markdown.
Parsing runs `mineru-kit parse`, the stateless MinerU 4.x command. Page numbers are
1-based and inclusive on both ends, the same as `PdfPageRange` on the TypeScript side.
"""

from __future__ import annotations

import json
import os
import re
import shutil
import subprocess
import tempfile
from pathlib import Path
from typing import Annotated, Any, Literal

from fastapi import FastAPI, File, Form, HTTPException, UploadFile

MINERU_CLI = "mineru-kit"
PARSE_TIMEOUT_SECONDS = int(os.environ.get("PDF_PARSER_TIMEOUT_SECONDS", "1800"))
INSTALL_HINT = (
    "MinerU is not installed. Run `uv sync --extra mineru` in services/pdf-parser, "
    "then restart the server."
)

app = FastAPI(title="Learning Graph PDF parser")


def mineru_cli() -> str | None:
    return shutil.which(MINERU_CLI)


@app.get("/health")
def health() -> dict[str, bool]:
    return {"ok": True, "mineru_available": mineru_cli() is not None}


# A plain `def` runs in FastAPI's thread pool, so the long MinerU subprocess does not block the event loop.
@app.post("/parse")
def parse(
    file: Annotated[UploadFile, File()],
    start_page: Annotated[int | None, Form(ge=1)] = None,
    end_page: Annotated[int | None, Form(ge=1)] = None,
    filename: Annotated[str | None, Form()] = None,
    format: Annotated[Literal["markdown", "middle_json"], Form()] = "markdown",
) -> dict[str, Any]:
    cli = mineru_cli()
    if cli is None:
        raise HTTPException(status_code=503, detail=INSTALL_HINT)

    data = file.file.read()
    # PDF readers accept a header anywhere in the first 1024 bytes, after a BOM or other preamble.
    if b"%PDF-" not in data[:1024]:
        raise HTTPException(status_code=400, detail="The uploaded file is not a PDF.")
    total_pages = count_pages(data)
    if total_pages == 0:
        raise HTTPException(status_code=400, detail="The uploaded PDF has no pages.")
    first = start_page or 1
    last = min(end_page or total_pages, total_pages)
    if first > total_pages or last < first:
        raise HTTPException(
            status_code=422,
            detail=f"Pages {first}-{end_page or total_pages} are not within pages 1-{total_pages}.",
        )

    with tempfile.TemporaryDirectory(prefix="lg-pdf-") as tmp:
        source = Path(tmp) / "input.pdf"
        source.write_bytes(data)
        suffix = ".json" if format == "middle_json" else ".md"
        output = Path(tmp) / "out" / f"input{suffix}"
        command = [cli, "parse", str(source), "-o", str(output), "--pages", f"{first}-{last}", "--format", format]
        env = {**os.environ, "MINERU_UPDATE_CHECK_ENABLED": "false"}
        try:
            result = subprocess.run(
                command, capture_output=True, text=True, timeout=PARSE_TIMEOUT_SECONDS, env=env, check=False
            )
        except subprocess.TimeoutExpired as error:
            raise HTTPException(
                status_code=504, detail=f"mineru-kit took longer than {PARSE_TIMEOUT_SECONDS}s."
            ) from error
        if result.returncode != 0:
            raise HTTPException(
                status_code=502,
                detail=f"mineru-kit exited with {result.returncode}: {result.stderr.strip()[-2000:]}",
            )
        text = read_output(output)

    if format == "middle_json":
        try:
            middle = json.loads(text)
        except json.JSONDecodeError as error:
            raise HTTPException(status_code=502, detail="mineru-kit wrote middle JSON that does not parse.") from error
        # The caller picks the title from the document's metadata and headings.
        return {
            "title": None,
            "middle_json": middle,
            "total_pages": total_pages,
            "pages": [],
            "warnings": [],
        }
    markdown = text
    return {
        "title": first_heading(markdown) or (Path(filename).stem if filename else None),
        "markdown": markdown,
        "total_pages": total_pages,
        "pages": [],
        "warnings": [],
    }


def count_pages(data: bytes) -> int:
    # pypdfium2 is a dependency of mineru, so it is installed whenever /parse can run.
    import pypdfium2

    try:
        document = pypdfium2.PdfDocument(data)
    except (pypdfium2.PdfiumError, ValueError) as error:
        raise HTTPException(status_code=400, detail="The uploaded PDF is corrupt or unreadable.") from error
    try:
        return len(document)
    finally:
        document.close()


def read_output(output: Path) -> str:
    if output.is_file():
        return output.read_text(encoding="utf-8")
    found = sorted(output.parent.rglob(f"*{output.suffix}"))
    if not found:
        raise HTTPException(status_code=502, detail=f"mineru-kit finished but wrote no {output.suffix} file.")
    return found[0].read_text(encoding="utf-8")


def first_heading(markdown: str) -> str | None:
    match = re.search(r"^#{1,2}\s+(.+?)\s*#*$", markdown, flags=re.MULTILINE)
    return match.group(1) if match else None
