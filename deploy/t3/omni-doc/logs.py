"""Application log for omni-doc: kept in a local SQLite fallback file and
forwarded to core's central log store (`POST /logs` on MENTIS_CORE_BASE_URL)."""

from __future__ import annotations

import json
import os
import sqlite3
import threading
import time
import urllib.request
from datetime import datetime, timedelta, timezone

DATA_DIR = os.environ.get("DOC_PARSER_DATA", "/data")
LOG_PATH = os.environ.get("MENTIS_DOC_PARSER_LOGS_DB", os.path.join(DATA_DIR, "logs.db"))
RETENTION_DAYS = int(os.environ.get("MENTIS_LOGS_RETENTION_DAYS", "30"))
MAX_LIMIT = 200

_LEVELS = {"trace", "debug", "info", "warn", "error", "fatal"}
_lock = threading.Lock()
_db: sqlite3.Connection | None = None


def _connect() -> sqlite3.Connection:
    global _db
    if _db is None:
        os.makedirs(os.path.dirname(LOG_PATH) or ".", exist_ok=True)
        connection = sqlite3.connect(LOG_PATH, check_same_thread=False)
        connection.execute("PRAGMA journal_mode = WAL")
        connection.execute("PRAGMA busy_timeout = 5000")
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS logs (
                id          INTEGER PRIMARY KEY AUTOINCREMENT,
                level       TEXT NOT NULL DEFAULT 'info',
                source      TEXT NOT NULL DEFAULT 'omni-doc',
                message     TEXT NOT NULL,
                context     TEXT NOT NULL DEFAULT '{}',
                created_at  TEXT NOT NULL
            )
            """
        )
        connection.execute("CREATE INDEX IF NOT EXISTS logs_created_at_idx ON logs (created_at DESC)")
        connection.commit()
        _db = connection
        _prune(connection)
    return _db


def _prune(connection: sqlite3.Connection) -> None:
    cutoff = (datetime.now(timezone.utc) - timedelta(days=RETENTION_DAYS)).isoformat().replace("+00:00", "Z")
    connection.execute("DELETE FROM logs WHERE created_at < ?", (cutoff,))
    connection.commit()


def _ship_to_core(record: dict, context: dict | None) -> None:
    """Forward one entry to core's central log store; failures are swallowed
    (the local fallback copy already has the entry)."""
    base = (os.environ.get("MENTIS_CORE_BASE_URL") or "").strip().rstrip("/")
    if not base:
        return
    headers = {"Content-Type": "application/json"}
    key = (os.environ.get("MENTIS_LOGS_INTERNAL_KEY") or "").strip()
    if key:
        headers["x-mentis-internal-key"] = key
    payload = json.dumps(
        {"level": record["level"], "source": record["source"], "message": record["message"], "context": context or {}}
    ).encode()
    try:
        request = urllib.request.Request(f"{base}/logs", data=payload, headers=headers, method="POST")
        urllib.request.urlopen(request, timeout=2).close()
    except Exception:
        pass


def write(level: str = "info", message: str = "", source: str = "omni-doc", context: dict | None = None) -> dict:
    level = level if level in _LEVELS else "info"
    now = datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    with _lock:
        connection = _connect()
        cursor = connection.execute(
            "INSERT INTO logs (level, source, message, context, created_at) VALUES (?, ?, ?, ?, ?)",
            (level, source[:64], message[:20000], json.dumps(context or {}), now),
        )
        connection.commit()
        record = {"id": cursor.lastrowid, "level": level, "source": source, "message": message, "createdAt": now}
    threading.Thread(target=_ship_to_core, args=(record, context), daemon=True).start()
    return record


def list_logs(level: str | None = None, source: str | None = None, limit: int = 50, offset: int = 0) -> dict:
    where: list[str] = []
    params: list[object] = []
    if level:
        where.append("level = ?")
        params.append(level)
    if source:
        where.append("source = ?")
        params.append(source)
    clause = f"WHERE {' AND '.join(where)}" if where else ""
    limit = min(max(int(limit), 1), MAX_LIMIT)
    offset = max(int(offset), 0)
    with _lock:
        connection = _connect()
        total = connection.execute(f"SELECT COUNT(*) FROM logs {clause}", params).fetchone()[0]
        rows = connection.execute(
            f"SELECT id, level, source, message, created_at FROM logs {clause} ORDER BY id DESC LIMIT ? OFFSET ?",
            [*params, limit, offset],
        ).fetchall()
    return {
        "total": int(total),
        "logs": [
            {"id": row[0], "level": row[1], "source": row[2], "message": row[3], "createdAt": row[4]}
            for row in rows
        ],
    }


def internal_key_ok(headers) -> bool:
    expected = (os.environ.get("MENTIS_LOGS_INTERNAL_KEY") or os.environ.get("MENTIS_API_INTERNAL_KEY") or "").strip()
    if not expected:
        return True
    supplied = headers.get("x-mentis-internal-key") or ""
    return supplied.strip() == expected


def now_ms() -> int:
    return int(time.time() * 1000)
