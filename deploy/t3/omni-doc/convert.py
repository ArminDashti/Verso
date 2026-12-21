"""Convert an upload to a target extension. LLM only for images and skills."""

import base64
import csv
import hashlib
import io
import json
import os
from urllib.parse import urlparse

import store

INPUTS = {"docx", "xlsx", "pdf", "csv", "txt", "md", "odt", "ods", "json", "xml", "jpg", "png"}
OUTPUTS = {"docx", "xlsx", "pdf", "csv", "txt", "md", "odt", "ods", "json"}
MEDIA = {
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "pdf": "application/pdf",
    "csv": "text/csv",
    "txt": "text/plain",
    "md": "text/markdown",
    "odt": "application/vnd.oasis.opendocument.text",
    "ods": "application/vnd.oasis.opendocument.spreadsheet",
    "json": "application/json",
    "xml": "application/xml",
    "jpg": "image/jpeg",
    "png": "image/png",
}

USER_AGENT = "omni-doc/1.0"
PDF_DPI = 200
PDF_PAGE_TIMEOUT = 180


class HttpError(Exception):
    def __init__(self, status, message):
        super().__init__(message)
        self.status = status


def extension_of(filename):
    return os.path.splitext(filename or "")[1].lower().lstrip(".")


def convert_bytes(filename, payload, target, skill_id=""):
    source = extension_of(filename)
    target = (target or "").lower().lstrip(".")
    if source not in INPUTS:
        raise HttpError(400, "unsupported input type")
    if target not in OUTPUTS:
        raise HttpError(400, "unsupported output type")
    if not payload:
        raise HttpError(400, "missing file")

    data = store.load()
    skill = _skill(data, skill_id) if skill_id else None
    if source == "pdf" and _provider_ready(data):
        text = _ocr_pdf(data, skill, target, payload)
        rows, raw_json = None, None
        if target == "json":
            raw_json = _parse_json(text)
        elif target in {"csv", "xlsx", "ods"}:
            rows = _parse_csv(text)
    else:
        text, rows, raw_json = _extract(source, payload, data)
        if skill or source in {"jpg", "png"}:
            text = _llm(data, skill, source, target, text, payload if source in {"jpg", "png"} else None)
            rows, raw_json = None, None
            if target == "json":
                raw_json = _parse_json(text)
            elif target in {"csv", "xlsx", "ods"}:
                rows = _parse_csv(text)

    body = _write(target, text, rows, raw_json, payload if source == target else None)
    stem = os.path.splitext(os.path.basename(filename))[0] or "converted"
    return body, MEDIA[target], f"{stem}.{target}"


def _skill(data, skill_id):
    for item in data["skills"]:
        if item["id"] == skill_id:
            return item
    raise HttpError(404, "skill not found")


def _extract(source, payload, data):
    if source in {"jpg", "png"}:
        _require_provider(data)
        _validate_image(payload)
        return "", None, None
    if source in {"txt", "md", "xml"}:
        return _decode(payload), None, None
    if source == "json":
        text = _decode(payload)
        return text, None, _parse_json(text)
    if source == "csv":
        text = _decode(payload)
        return text, _parse_csv(text), None
    if source == "xlsx":
        rows = _read_xlsx(payload)
        return _rows_to_text(rows), rows, None
    if source == "ods":
        rows = _read_ods(payload)
        return _rows_to_text(rows), rows, None
    return _markitdown(payload, source), None, None


def _decode(payload):
    return payload.decode("utf-8-sig", errors="replace")


def _parse_json(text):
    try:
        return json.loads(text)
    except json.JSONDecodeError as error:
        raise HttpError(422, f"invalid json: {error}") from error


def _parse_csv(text):
    return list(csv.reader(io.StringIO(text)))


def _rows_to_text(rows):
    buffer = io.StringIO()
    csv.writer(buffer).writerows(rows)
    return buffer.getvalue()


def _markitdown(payload, source):
    import tempfile

    from markitdown import MarkItDown

    path = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=f".{source}") as handle:
            handle.write(payload)
            path = handle.name
        result = MarkItDown().convert(path)
        return (result.text_content or "").strip()
    except Exception as error:
        raise HttpError(422, str(error)) from error
    finally:
        if path and os.path.exists(path):
            os.unlink(path)


def _validate_image(payload):
    from PIL import Image

    try:
        Image.open(io.BytesIO(payload)).verify()
    except Exception as error:
        raise HttpError(422, f"invalid image: {error}") from error


def _require_provider(data):
    provider = store.active_provider(data)
    model = data.get("activeModel") or ""
    if not provider or not provider.get("apiKey") or not provider.get("baseUrl") or not model:
        raise HttpError(503, "no LLM provider configured")
    return provider, model


def _provider_ready(data):
    provider = store.active_provider(data)
    model = data.get("activeModel") or ""
    return bool(provider and provider.get("apiKey") and provider.get("baseUrl") and model)


def _render_pdf_pages(payload):
    import fitz

    try:
        document = fitz.open(stream=payload, filetype="pdf")
    except Exception as error:
        raise HttpError(422, f"invalid pdf: {error}") from error
    try:
        if document.page_count < 1:
            raise HttpError(422, "pdf has no pages")
        matrix = fitz.Matrix(PDF_DPI / 72, PDF_DPI / 72)
        pages = []
        for page in document:
            pixmap = page.get_pixmap(matrix=matrix, alpha=False)
            pages.append(pixmap.tobytes("jpg", jpg_quality=85))
        return pages
    finally:
        document.close()


def _ocr_pdf(data, skill, target, payload):
    parts = []
    for image in _render_pdf_pages(payload):
        parts.append(_llm(data, skill, "jpg", target, "", image, timeout=PDF_PAGE_TIMEOUT))
    return "\n\n".join(parts)


def _llm(data, skill, source, target, text, image, timeout=120):
    provider, model = _require_provider(data)
    instruction = (skill or {}).get("instructions") or "Transcribe the input faithfully."
    messages = [{"role": "system", "content": f"{instruction}\n\nReturn only the {target} document body."}]
    if image is not None:
        encoded = base64.b64encode(image).decode()
        mime = MEDIA[source]
        messages.append({
            "role": "user",
            "content": [
                {"type": "text", "text": f"Convert this image to {target}."},
                {"type": "image_url", "image_url": {"url": f"data:{mime};base64,{encoded}"}},
            ],
        })
    else:
        messages.append({"role": "user", "content": text})
    return _chat(provider, model, messages, timeout)


def _is_opencode(base_url):
    parsed = urlparse(base_url or "")
    return (parsed.hostname or "").lower() == "opencode.ai" or "/inference/go" in parsed.path or "/zen/go" in parsed.path


def _session_id(model, messages):
    # Stable per conversation so OpenCode routing/prompt caching stays warm.
    seed = ""
    for message in messages:
        content = message.get("content")
        if isinstance(content, str) and content.strip():
            seed = content[:512]
            break
    digest = hashlib.sha256(f"{model}\n{seed}".encode()).hexdigest()[:32]
    return f"mentis-omni-doc-{digest}"


def _chat(provider, model, messages, timeout=120):
    import urllib.request

    url = provider["baseUrl"].rstrip("/") + "/chat/completions"
    body = json.dumps({"model": model, "messages": messages}).encode()
    request = urllib.request.Request(url, data=body, method="POST")
    request.add_header("Content-Type", "application/json")
    request.add_header("Authorization", f"Bearer {provider['apiKey']}")
    request.add_header("User-Agent", USER_AGENT)
    # OpenCode Go rejects requests without x-opencode-session (HTTP 400); omni-doc
    # talks to its panel provider directly, so it adds the header itself.
    if _is_opencode(provider["baseUrl"]):
        request.add_header("x-opencode-session", _session_id(model, messages))
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            payload = json.loads(response.read().decode())
        content = payload["choices"][0]["message"].get("content")
        return content if isinstance(content, str) else ""
    except HttpError:
        raise
    except Exception as error:
        raise HttpError(502, f"LLM request failed: {error}") from error


def _write(target, text, rows, raw_json, passthrough):
    if passthrough is not None and target in {"json", "xml", "csv", "txt", "md"}:
        return passthrough
    if target in {"txt", "md"}:
        return (text or "").encode()
    if target == "json":
        value = raw_json if raw_json is not None else {"text": text or ""}
        return json.dumps(value, ensure_ascii=False, indent=2).encode()
    if target == "csv":
        return _rows_to_text(rows if rows is not None else [[text or ""]]).encode()
    if target == "xlsx":
        return _write_xlsx(rows if rows is not None else [[text or ""]])
    if target == "ods":
        return _write_ods(rows if rows is not None else [[text or ""]])
    if target == "docx":
        return _write_docx(text or "")
    if target == "odt":
        return _write_odt(text or "")
    if target == "pdf":
        return _write_pdf(text or "")
    raise HttpError(400, "unsupported output type")


def _write_xlsx(rows):
    from openpyxl import Workbook

    book = Workbook()
    sheet = book.active
    for row in rows:
        sheet.append(["" if cell is None else str(cell) for cell in row])
    buffer = io.BytesIO()
    book.save(buffer)
    return buffer.getvalue()


def _read_xlsx(payload):
    from openpyxl import load_workbook

    book = load_workbook(io.BytesIO(payload), read_only=True, data_only=True)
    sheet = book.active
    return [["" if cell is None else str(cell) for cell in row] for row in sheet.iter_rows(values_only=True)]


def _write_docx(text):
    from docx import Document

    document = Document()
    for line in text.splitlines() or [""]:
        document.add_paragraph(line)
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def _write_odt(text):
    from odf.opendocument import OpenDocumentText
    from odf.text import P

    document = OpenDocumentText()
    for line in text.splitlines() or [""]:
        document.text.addElement(P(text=line))
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def _write_ods(rows):
    from odf.opendocument import OpenDocumentSpreadsheet
    from odf.table import Table, TableCell, TableRow
    from odf.text import P

    document = OpenDocumentSpreadsheet()
    table = Table(name="Sheet1")
    for row in rows:
        table_row = TableRow()
        for cell in row:
            table_cell = TableCell()
            table_cell.addElement(P(text="" if cell is None else str(cell)))
            table_row.addElement(table_cell)
        table.addElement(table_row)
    document.spreadsheet.addElement(table)
    buffer = io.BytesIO()
    document.save(buffer)
    return buffer.getvalue()


def _read_ods(payload):
    from odf.opendocument import load
    from odf.table import Table, TableCell, TableRow
    from odf.teletype import extractText

    document = load(io.BytesIO(payload))
    tables = document.spreadsheet.getElementsByType(Table)
    if not tables:
        return []
    rows = []
    for table_row in tables[0].getElementsByType(TableRow):
        rows.append([extractText(cell) for cell in table_row.getElementsByType(TableCell)])
    return rows


def _write_pdf(text):
    # shortcut: core Helvetica is Latin-1; non-Latin characters are replaced.
    from fpdf import FPDF

    pdf = FPDF()
    pdf.add_page()
    pdf.set_font("Helvetica", size=11)
    safe = text.encode("latin-1", "replace").decode("latin-1")
    for line in safe.splitlines() or [""]:
        pdf.multi_cell(0, 6, line)
    return bytes(pdf.output())
