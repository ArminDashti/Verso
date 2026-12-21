"""Skills and LLM providers stored as JSON under DOC_PARSER_DATA."""

import json
import os
import threading
import uuid

DATA_DIR = os.environ.get("DOC_PARSER_DATA", "/data")
_LOCK = threading.Lock()


def _path():
    return os.path.join(DATA_DIR, "config.json")


def _empty():
    return {"skills": [], "providers": [], "activeProviderId": "", "activeModel": ""}


def load():
    with _LOCK:
        try:
            with open(_path(), encoding="utf-8") as handle:
                data = json.load(handle)
        except (OSError, json.JSONDecodeError):
            data = _empty()
        data.setdefault("skills", [])
        data.setdefault("providers", [])
        data.setdefault("activeProviderId", "")
        data.setdefault("activeModel", "")
        return data


def save(data):
    os.makedirs(DATA_DIR, exist_ok=True)
    with _LOCK:
        with open(_path(), "w", encoding="utf-8") as handle:
            json.dump(data, handle)


def public_view(data):
    providers = []
    for item in data["providers"]:
        key = item.get("apiKey") or ""
        providers.append({
            "id": item["id"],
            "name": item.get("name") or "",
            "baseUrl": item.get("baseUrl") or "",
            "models": item.get("models") or [],
            "hasKey": bool(key),
            "apiKeyLast4": key[-4:] if key else "",
            "active": item["id"] == data.get("activeProviderId"),
        })
    return {
        "skills": data["skills"],
        "providers": providers,
        "activeProviderId": data.get("activeProviderId") or "",
        "activeModel": data.get("activeModel") or "",
    }


def active_provider(data):
    for item in data["providers"]:
        if item["id"] == data.get("activeProviderId"):
            return item
    return None


def new_id():
    return uuid.uuid4().hex[:12]
