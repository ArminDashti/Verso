# omni-doc (from ArminDashti/Mentis)

Document parse, convert and OCR service copied from `ArminDashti/Mentis`
at `docker/doc-parser` (commit `c2bf335`, 2026-12-11) and mounted into the
Verso t3 stack as the `verso-omni-doc` container.

Changes for the Verso stack:

- `Dockerfile` uses `public.ecr.aws/docker/library/python:3.12-slim`
  because Docker Hub returns 403 from t3.
- `logs.py` only forwards application logs to a Mentis core when
  `MENTIS_CORE_BASE_URL` is explicitly set; in Verso logs stay in
  `/data/logs.db` and are served by `GET /logs`.

Endpoints on `http://omni-doc:8095` (loopback `127.0.0.1:18095`):

- `GET /health`, `GET /formats`, `GET /skills`, `GET /providers`, `GET /logs`
- `POST /parse`, `POST /convert` (multipart `file`, optional `target`, `skill`)
- `POST/PUT/DELETE /skills...`, `POST/PUT/DELETE /providers...`, `PUT /settings`
- `GET /` — Omni Doc WebUI

Document formats work in both directions (`.docx`, `.doc`, `.pdf`, `.odt`,
`.rtf`, `.txt`, `.md`): `POST /parse` extracts text, and `POST /convert`
accepts any of them as input and writes any of them as output. Legacy `.doc`
uses pure-Python `msdoc2docx` for reading and a minimal Word 97 writer for
export, so the image needs no LibreOffice.
