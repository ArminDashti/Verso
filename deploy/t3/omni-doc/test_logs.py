import os
import tempfile
import unittest

os.environ.setdefault("DOC_PARSER_DATA", tempfile.mkdtemp(prefix="omni-doc-logs-"))

import logs  # noqa: E402  (module reads DOC_PARSER_DATA at import time)


class LogsTest(unittest.TestCase):
    def test_write_and_list(self):
        logs.write("info", "first entry")
        logs.write("warn", "second entry")
        page = logs.list_logs(limit=10)
        self.assertGreaterEqual(page["total"], 2)
        self.assertEqual(page["logs"][0]["message"], "second entry")
        self.assertEqual(page["logs"][0]["level"], "warn")

    def test_filter_by_level_and_source(self):
        logs.write("error", "boom", source="omni-doc")
        page = logs.list_logs(level="error", source="omni-doc", limit=10)
        self.assertTrue(all(row["level"] == "error" for row in page["logs"]))
        self.assertTrue(any(row["message"] == "boom" for row in page["logs"]))

    def test_unknown_level_falls_back_to_info(self):
        entry = logs.write("shout", "louder")
        self.assertEqual(entry["level"], "info")

    def test_limit_is_capped(self):
        page = logs.list_logs(limit=9999)
        self.assertLessEqual(len(page["logs"]), logs.MAX_LIMIT)

    def test_internal_key_check(self):
        os.environ["MENTIS_LOGS_INTERNAL_KEY"] = "secret"
        try:
            self.assertTrue(logs.internal_key_ok({"x-mentis-internal-key": "secret"}))
            self.assertFalse(logs.internal_key_ok({"x-mentis-internal-key": "nope"}))
            self.assertFalse(logs.internal_key_ok({}))
        finally:
            os.environ.pop("MENTIS_LOGS_INTERNAL_KEY", None)

    def test_internal_key_open_when_unset(self):
        os.environ.pop("MENTIS_LOGS_INTERNAL_KEY", None)
        os.environ.pop("MENTIS_API_INTERNAL_KEY", None)
        self.assertTrue(logs.internal_key_ok({}))


if __name__ == "__main__":
    unittest.main()
