"""Convert an upload to a target extension. LLM only for images and skills."""

import base64
import csv
import hashlib
import io
import json
import os
import struct
from urllib.parse import urlparse

import store

INPUTS = {"docx", "doc", "pdf", "odt", "rtf", "txt", "md", "xlsx", "csv", "ods", "json", "xml", "jpg", "png"}
OUTPUTS = {"docx", "doc", "pdf", "odt", "rtf", "txt", "md", "xlsx", "csv", "ods", "json"}
MEDIA = {
    "docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "doc": "application/msword",
    "pdf": "application/pdf",
    "odt": "application/vnd.oasis.opendocument.text",
    "rtf": "application/rtf",
    "xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "csv": "text/csv",
    "txt": "text/plain",
    "md": "text/markdown",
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


def parse_text(filename, payload):
    """Extract plain text from an uploaded document without calling an LLM."""
    source = extension_of(filename)
    if source not in INPUTS:
        raise HttpError(400, "unsupported input type")
    if not payload:
        raise HttpError(400, "missing file")
    if source in {"txt", "md"}:
        return _decode(payload)
    if source == "pdf":
        return _pdf_text(payload)
    if source == "doc":
        return _doc_text(payload)
    if source == "odt":
        return _odt_text(payload)
    if source == "rtf":
        return _rtf_text(payload)
    return _markitdown(payload, source)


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
    if source == "pdf":
        return _pdf_text(payload), None, None
    if source == "doc":
        return _doc_text(payload), None, None
    if source == "odt":
        return _odt_text(payload), None, None
    if source == "rtf":
        return _rtf_text(payload), None, None
    return _markitdown(payload, source), None, None


def _decode(payload):
    if payload.startswith((b"\xff\xfe", b"\xfe\xff")):
        return payload.decode("utf-16", errors="replace")
    return payload.decode("utf-8-sig", errors="replace")


def _doc_text(payload):
    import tempfile

    from doc2docx import convert as doc2docx_convert
    from markitdown import MarkItDown

    try:
        with tempfile.TemporaryDirectory() as folder:
            source = os.path.join(folder, "input.doc")
            target = os.path.join(folder, "output.docx")
            with open(source, "wb") as handle:
                handle.write(payload)
            doc2docx_convert(source, target)
            return (MarkItDown().convert(target).text_content or "").strip()
    except Exception as error:
        raise HttpError(422, f"invalid doc: {error}") from error


def _odt_text(payload):
    import zipfile
    from xml.etree import ElementTree

    text_ns = "{urn:oasis:names:tc:opendocument:xmlns:text:1.0}"
    table_ns = "{urn:oasis:names:tc:opendocument:xmlns:table:1.0}"
    office_ns = "{urn:oasis:names:tc:opendocument:xmlns:office:1.0}"

    def inline(node):
        parts = []
        if node.text:
            parts.append(node.text)
        for child in node:
            tag = child.tag
            if tag == text_ns + "s":
                parts.append(" " * int(child.get(text_ns + "c") or "1"))
            elif tag == text_ns + "tab":
                parts.append("\t")
            elif tag == text_ns + "line-break":
                parts.append("\n")
            else:
                parts.append(inline(child))
            if child.tail:
                parts.append(child.tail)
        return "".join(parts)

    try:
        with zipfile.ZipFile(io.BytesIO(payload)) as archive:
            content = archive.read("content.xml")
        root = ElementTree.fromstring(content)
    except Exception as error:
        raise HttpError(422, f"invalid odt: {error}") from error

    body = root.find(f".//{office_ns}text")
    if body is None:
        return ""
    blocks = []

    def walk(node):
        for child in node:
            tag = child.tag
            if tag in {text_ns + "p", text_ns + "h"}:
                blocks.append(inline(child))
            elif tag == table_ns + "table":
                for row in child.iter(table_ns + "table-row"):
                    cells = []
                    for cell in row:
                        if cell.tag in {table_ns + "table-cell", table_ns + "covered-table-cell"}:
                            cells.append(" ".join(inline(p) for p in cell.iter(text_ns + "p")).strip())
                    blocks.append("\t".join(cells))
            else:
                walk(child)

    walk(body)
    return "\n\n".join(block for block in blocks if block != "").strip()


def _rtf_text(payload):
    from striprtf.striprtf import rtf_to_text

    raw = payload.decode("latin-1")
    if not raw.lstrip().startswith("{\\rtf"):
        raise HttpError(422, "invalid rtf")
    try:
        text = rtf_to_text(raw, errors="ignore").strip()
        return text.encode("utf-16", "surrogatepass").decode("utf-16")
    except Exception as error:
        raise HttpError(422, f"invalid rtf: {error}") from error


def _pdf_text(payload):
    import fitz

    try:
        document = fitz.open(stream=payload, filetype="pdf")
    except Exception as error:
        raise HttpError(422, f"invalid pdf: {error}") from error
    try:
        return "\n".join(page.get_text() for page in document).strip()
    except Exception as error:
        raise HttpError(422, f"invalid pdf: {error}") from error
    finally:
        document.close()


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
    if target == "doc":
        return _write_doc(text or "")
    if target == "odt":
        return _write_odt(text or "")
    if target == "rtf":
        return _write_rtf(text or "")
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


def _write_rtf(text):
    def escape(value):
        parts = []
        for char in value:
            code = ord(char)
            if char in "\\{}":
                parts.append("\\" + char)
            elif char == "\t":
                parts.append("\\tab ")
            elif code < 32:
                continue
            elif 32 <= code < 127:
                parts.append(char)
            elif code <= 0xFFFF:
                signed = code - 0x10000 if code > 0x7FFF else code
                parts.append(f"\\u{signed}?")
            else:
                codepoint = code - 0x10000
                high = 0xD800 + (codepoint >> 10)
                low = 0xDC00 + (codepoint & 0x3FF)
                parts.append(f"\\u{high - 0x10000}?\\u{low - 0x10000}?")
        return "".join(parts)

    lines = text.splitlines() or [""]
    body = "\\par ".join(escape(line) for line in lines)
    return (
        "{\\rtf1\\ansi\\ansicpg1252\\deff0\\uc1"
        "{\\fonttbl{\\f0\\fnil\\fcharset0 Arial;}}"
        "\\pard\\f0\\fs22 " + body + "\\par }"
    ).encode("ascii")


def _write_doc(text):
    lines = text.splitlines() or [""]
    body = "\r".join(lines) + "\r"
    encoded = body.encode("utf-16le")
    character_count = len(encoded) // 2
    text_offset = 1024
    word_data = bytearray(text_offset)
    word_data.extend(encoded)
    cb_mac = len(word_data)
    plc_pcd = struct.pack("<2I", 0, character_count) + struct.pack("<HIH", 0, text_offset, 0)
    clx = b"\x02" + struct.pack("<I", len(plc_pcd)) + plc_pcd
    fib = bytearray(1024)
    struct.pack_into("<H", fib, 0, 0xA5EC)
    struct.pack_into("<H", fib, 2, 0x00C1)
    struct.pack_into("<H", fib, 6, 0x0409)
    struct.pack_into("<H", fib, 10, 0x1000 | 0x0200)
    struct.pack_into("<H", fib, 12, 0x00BF)
    position = 32
    struct.pack_into("<H", fib, position, 14)
    position += 2 + 14 * 2
    struct.pack_into("<H", fib, position, 22)
    position += 2
    lw = [0] * 22
    lw[0] = cb_mac
    lw[3] = character_count
    struct.pack_into("<22I", fib, position, *lw)
    position += 22 * 4
    struct.pack_into("<H", fib, position, 93)
    position += 2
    for index in range(93):
        fc, lcb = (0, len(clx)) if index == 33 else (0, 0)
        struct.pack_into("<II", fib, position, fc, lcb)
        position += 8
    word_data[:1024] = fib
    return _write_cfb([("WordDocument", bytes(word_data)), ("1Table", clx)])


def _write_cfb(streams):
    """Write a minimal OLE2 compound file with regular-sector streams."""
    sector_size = 512
    end_of_chain = 0xFFFFFFFE
    free_sector = 0xFFFFFFFF
    fat_sector = 0xFFFFFFFD
    difat_sector = 0xFFFFFFFC
    no_stream = 0xFFFFFFFF

    def directory_entry(
        name, object_type, left=no_stream, right=no_stream, child=no_stream, start=end_of_chain, size=0
    ):
        entry = bytearray(128)
        encoded = (name + "\0").encode("utf-16le") if name else b""
        entry[:len(encoded)] = encoded
        struct.pack_into("<H", entry, 64, len(encoded))
        entry[66] = object_type
        entry[67] = 1
        struct.pack_into("<III", entry, 68, left, right, child)
        struct.pack_into("<I", entry, 116, start)
        struct.pack_into("<Q", entry, 120, size)
        return bytes(entry)

    padded = []
    for name, data in streams:
        size = max(len(data), 4096)
        size = (size + sector_size - 1) // sector_size * sector_size
        padded.append((name, data.ljust(size, b"\0")))
    counts = [(len(data) + sector_size - 1) // sector_size for _, data in padded]
    directory_sectors = ((1 + len(padded)) * 128 + sector_size - 1) // sector_size
    data_sectors = sum(counts) + directory_sectors
    fat_count, difat_count = 1, 0
    while True:
        total = data_sectors + fat_count + difat_count
        needed_fat = (total + 127) // 128
        needed_difat = (max(0, needed_fat - 109) + 126) // 127
        if needed_fat == fat_count and needed_difat == difat_count:
            break
        fat_count, difat_count = needed_fat, needed_difat
    next_sector = 0
    starts = []
    for count in counts:
        starts.append(next_sector)
        next_sector += count
    directory_start = next_sector
    next_sector += directory_sectors
    fat_ids = list(range(next_sector, next_sector + fat_count))
    next_sector += fat_count
    difat_ids = list(range(next_sector, next_sector + difat_count))
    next_sector += difat_count
    fat = [free_sector] * (fat_count * 128)

    def chain(start, count):
        for index in range(count):
            sector = start + index
            fat[sector] = sector + 1 if index + 1 < count else end_of_chain

    for start, count in zip(starts, counts):
        chain(start, count)
    chain(directory_start, directory_sectors)
    for sector in fat_ids:
        fat[sector] = fat_sector
    for sector in difat_ids:
        fat[sector] = difat_sector
    sectors = [bytearray(sector_size) for _ in range(next_sector)]
    for (_name, data), start, count in zip(padded, starts, counts):
        for index in range(count):
            sectors[start + index][:] = data[index * sector_size:(index + 1) * sector_size]
    ordered = sorted(
        enumerate(padded),
        key=lambda pair: (len(pair[1][0].encode("utf-16le")) // 2, pair[1][0].upper()),
    )
    entries = [directory_entry("Root Entry", 5, child=1)]
    for position, (original_index, (name, data)) in enumerate(ordered):
        entries.append(
            directory_entry(
                name,
                2,
                right=position + 2 if position + 1 < len(ordered) else no_stream,
                start=starts[original_index],
                size=len(data),
            )
        )
    directory = b"".join(entries).ljust(directory_sectors * sector_size, b"\0")
    for index in range(directory_sectors):
        sectors[directory_start + index][:] = directory[index * sector_size:(index + 1) * sector_size]
    fat_bytes = b"".join(struct.pack("<I", value) for value in fat)
    for index, sector in enumerate(fat_ids):
        sectors[sector][:] = fat_bytes[index * sector_size:(index + 1) * sector_size]
    for index, sector in enumerate(difat_ids):
        values = list(fat_ids[109 + index * 127:109 + (index + 1) * 127])
        values += [free_sector] * (127 - len(values))
        values.append(difat_ids[index + 1] if index + 1 < len(difat_ids) else end_of_chain)
        sectors[sector][:] = struct.pack("<128I", *values)
    header = bytearray(sector_size)
    header[:8] = bytes.fromhex("D0CF11E0A1B11AE1")
    struct.pack_into("<HHHHH", header, 24, 0x003E, 3, 0xFFFE, 9, 6)
    struct.pack_into(
        "<IIIIIIIII",
        header,
        40,
        0,
        fat_count,
        directory_start,
        0,
        0x1000,
        end_of_chain,
        0,
        difat_ids[0] if difat_ids else end_of_chain,
        difat_count,
    )
    difat_header = list(fat_ids[:109]) + [free_sector] * (109 - len(fat_ids[:109]))
    struct.pack_into("<109I", header, 76, *difat_header)
    return bytes(header) + b"".join(bytes(sector) for sector in sectors)


def _write_pdf(text):
    import html

    import fitz

    lines = text.splitlines() or [""]
    body = (
        '<div style="font-family: sans-serif; font-size: 11pt; line-height: 1.45;">'
        + "<br>".join(f'<span style="white-space: pre-wrap;">{html.escape(line)}</span>' for line in lines)
        + "</div>"
    )
    buffer = io.BytesIO()
    writer = fitz.DocumentWriter(buffer)
    story = fitz.Story(html=body)
    page_size = fitz.paper_rect("a4")
    frame = page_size + (50, 50, -50, -50)
    pages = 0
    while True:
        device = writer.begin_page(page_size)
        more, _ = story.place(frame)
        story.draw(device)
        writer.end_page()
        pages += 1
        if not more or pages >= 5000:
            break
    writer.close()
    return buffer.getvalue()
