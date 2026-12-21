"""Document convert API and settings UI. POST /parse stays text-only for Mentis."""

import json
import os
from email import message_from_bytes
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

import convert
import logs
import store
from convert import HttpError

PORT = int(os.environ.get("PORT", "8095"))
MAX_BYTES = 25 * 1024 * 1024
HERE = os.path.dirname(os.path.abspath(__file__))


def _log(level, message):
    """Logging must never break a conversion; drop the entry if the store is unavailable."""
    try:
        logs.write(level, message)
    except Exception:
        pass


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        path = self.path.split("?", 1)[0]
        if path == "/health":
            self._json(200, {"status": "ok"})
        elif path == "/logs":
            self._list_logs()
        elif path == "/formats":
            self._json(200, {"inputs": sorted(convert.INPUTS), "outputs": sorted(convert.OUTPUTS)})
        elif path == "/skills":
            self._json(200, {"skills": store.public_view(store.load())["skills"]})
        elif path == "/providers":
            view = store.public_view(store.load())
            self._json(200, {"providers": view["providers"], "activeProviderId": view["activeProviderId"], "activeModel": view["activeModel"]})
        elif path == "/":
            self._html()
        else:
            self._json(404, {"error": "not found"})

    def do_POST(self):
        try:
            path = self.path.split("?", 1)[0]
            if path == "/parse":
                self._parse()
            elif path == "/convert":
                self._convert()
            elif path == "/logs":
                self._save_log()
            elif path == "/skills":
                self._save_skill()
            elif path == "/providers":
                self._save_provider()
            else:
                self._json(404, {"error": "not found"})
        except _Stop:
            return
        except HttpError as error:
            self._json(error.status, {"error": str(error)})

    def do_PUT(self):
        try:
            self._put()
        except _Stop:
            return
        except HttpError as error:
            self._json(error.status, {"error": str(error)})

    def _put(self):
        path = self.path.split("?", 1)[0]
        if path.startswith("/skills/"):
            self._save_skill(path[len("/skills/"):])
        elif path.startswith("/providers/"):
            self._save_provider(path[len("/providers/"):])
        elif path == "/settings":
            body = self._read_json()
            data = store.load()
            data["activeProviderId"] = body.get("activeProviderId") or ""
            data["activeModel"] = body.get("activeModel") or ""
            store.save(data)
            self._json(200, store.public_view(data))
        else:
            self._json(404, {"error": "not found"})

    def do_DELETE(self):
        path = self.path.split("?", 1)[0]
        data = store.load()
        if path.startswith("/skills/"):
            skill_id = path[len("/skills/"):]
            data["skills"] = [item for item in data["skills"] if item["id"] != skill_id]
        elif path.startswith("/providers/"):
            provider_id = path[len("/providers/"):]
            data["providers"] = [item for item in data["providers"] if item["id"] != provider_id]
            if data.get("activeProviderId") == provider_id:
                data["activeProviderId"] = ""
                data["activeModel"] = ""
        else:
            self._json(404, {"error": "not found"})
            return
        store.save(data)
        self._json(200, {"ok": True})

    def _parse(self):
        import tempfile

        from markitdown import MarkItDown

        fields = self._form()
        upload = fields.get("file")
        if not upload:
            self._json(400, {"error": "missing file"})
            return
        filename, payload = upload
        suffix = os.path.splitext(filename)[1] or ""
        path = None
        try:
            with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as handle:
                handle.write(payload)
                path = handle.name
            text = (MarkItDown().convert(path).text_content or "").strip()
        except Exception as error:
            _log("warn", f"Parse failed for {filename}: {error}")
            self._json(422, {"error": str(error)})
            return
        finally:
            if path and os.path.exists(path):
                os.unlink(path)
        media = convert.MEDIA.get(convert.extension_of(filename), "application/octet-stream")
        _log("info", f"Parsed {filename} ({len(text)} characters)")
        self._json(200, {"filename": filename, "mediaType": media, "text": text})

    def _convert(self):
        fields = self._form()
        upload = fields.get("file")
        if not upload:
            self._json(400, {"error": "missing file"})
            return
        filename, payload = upload
        target = fields.get("target") or ""
        skill = fields.get("skill") or ""
        try:
            body, media, out_name = convert.convert_bytes(filename, payload, target, skill)
        except HttpError as error:
            _log("warn", f"Convert failed for {filename}: {error.message}")
            self._json(error.status, {"error": str(error)})
            return
        _log("info", f"Converted {filename} to {target or 'default'} ({len(payload)} bytes in, {len(body)} bytes out)")
        self.send_response(200)
        self.send_header("Content-Type", media)
        self.send_header("Content-Disposition", f'attachment; filename="{out_name}"')
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _save_skill(self, skill_id=""):
        body = self._read_json()
        name = (body.get("name") or "").strip()
        instructions = body.get("instructions") or ""
        if not name:
            self._json(400, {"error": "name is required"})
            return
        data = store.load()
        if skill_id:
            found = next((item for item in data["skills"] if item["id"] == skill_id), None)
            if not found:
                self._json(404, {"error": "skill not found"})
                return
            found["name"] = name
            found["instructions"] = instructions
        else:
            skill_id = store.new_id()
            data["skills"].append({"id": skill_id, "name": name, "instructions": instructions})
        store.save(data)
        self._json(200, next(item for item in data["skills"] if item["id"] == skill_id))

    def _save_provider(self, provider_id=""):
        body = self._read_json()
        name = (body.get("name") or "").strip()
        base_url = (body.get("baseUrl") or "").strip()
        models = [item.strip() for item in body.get("models") or [] if str(item).strip()]
        if not name or not base_url:
            self._json(400, {"error": "name and baseUrl are required"})
            return
        data = store.load()
        if provider_id:
            found = next((item for item in data["providers"] if item["id"] == provider_id), None)
            if not found:
                self._json(404, {"error": "provider not found"})
                return
            found["name"] = name
            found["baseUrl"] = base_url
            found["models"] = models
            if body.get("apiKey"):
                found["apiKey"] = body["apiKey"]
        else:
            provider_id = store.new_id()
            data["providers"].append({
                "id": provider_id,
                "name": name,
                "baseUrl": base_url,
                "apiKey": body.get("apiKey") or "",
                "models": models,
            })
        if body.get("active"):
            data["activeProviderId"] = provider_id
            data["activeModel"] = body.get("activeModel") or (models[0] if models else "")
        store.save(data)
        self._json(200, store.public_view(data))

    def _form(self):
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length <= 0 or length > MAX_BYTES + 1_048_576:
            raise _done(self._json, 413, {"error": "file empty or larger than 25 MB"})
        content_type = self.headers.get("Content-Type", "")
        raw = self.rfile.read(length)
        if "multipart/form-data" not in content_type:
            self._json(400, {"error": "expected multipart form"})
            raise _Stop()
        return _parts(content_type, raw)

    def _read_json(self):
        length = int(self.headers.get("Content-Length", "0") or "0")
        if length > 1_048_576:
            raise _done(self._json, 413, {"error": "body too large"})
        raw = self.rfile.read(length) if length else b"{}"
        try:
            return json.loads(raw.decode() or "{}")
        except json.JSONDecodeError:
            raise _done(self._json, 400, {"error": "invalid json"})

    def _html(self):
        with open(os.path.join(HERE, "index.html"), "rb") as handle:
            body = handle.read()
        self.send_response(200)
        self.send_header("Content-Type", "text/html; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _list_logs(self):
        if not logs.internal_key_ok(self.headers):
            self._json(401, {"error": "unauthorized"})
            return
        query = parse_qs(urlparse(self.path).query)
        page = logs.list_logs(
            level=(query.get("level") or [""])[0].strip() or None,
            source=(query.get("source") or [""])[0].strip() or None,
            limit=int((query.get("limit") or ["50"])[0] or 50),
            offset=int((query.get("offset") or ["0"])[0] or 0),
        )
        self._json(200, page)

    def _save_log(self):
        if not logs.internal_key_ok(self.headers):
            self._json(401, {"error": "unauthorized"})
            return
        body = self._read_json()
        message = str(body.get("message") or "").strip()
        if not message:
            self._json(400, {"error": "message is required"})
            return
        entry = logs.write(
            level=str(body.get("level") or "info"),
            source=str(body.get("source") or "omni-doc"),
            message=message,
            context=body.get("context") if isinstance(body.get("context"), dict) else None,
        )
        self._json(200, {"log": entry})

    def _json(self, status, body):
        encoded = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(encoded)))
        self.end_headers()
        self.wfile.write(encoded)

    def log_message(self, fmt, *args):
        return


class _Stop(Exception):
    pass


def _done(send, status, body):
    send(status, body)
    return _Stop()


def _parts(content_type, raw):
    header = f"Content-Type: {content_type}\r\nMIME-Version: 1.0\r\n\r\n".encode()
    message = message_from_bytes(header + raw)
    fields = {}
    for part in message.walk():
        disposition = part.get("Content-Disposition", "")
        if "form-data" not in disposition:
            continue
        name = part.get_param("name", header="content-disposition")
        if not name:
            continue
        payload = part.get_payload(decode=True) or b""
        filename = part.get_filename()
        if filename is not None:
            if len(payload) > MAX_BYTES:
                raise HttpError(413, "file larger than 25 MB")
            fields[name] = (filename, payload)
        else:
            fields[name] = payload.decode("utf-8", errors="replace")
    return fields


def main():
    ThreadingHTTPServer(("0.0.0.0", PORT), Handler).serve_forever()


if __name__ == "__main__":
    main()
