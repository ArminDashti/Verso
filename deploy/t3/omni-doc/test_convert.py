import json
import os
import tempfile
import unittest
from unittest.mock import MagicMock, patch

os.environ["DOC_PARSER_DATA"] = tempfile.mkdtemp()

import convert
import store
from convert import HttpError


class ConvertTests(unittest.TestCase):
    def test_txt_to_md_and_json_without_llm(self):
        body, media, name = convert.convert_bytes("note.txt", b"hello", "md")
        self.assertEqual(body, b"hello")
        self.assertEqual(media, "text/markdown")
        self.assertEqual(name, "note.md")
        body, _media, name = convert.convert_bytes("note.txt", b"hello", "json")
        self.assertEqual(body, b'{\n  "text": "hello"\n}')
        self.assertEqual(name, "note.json")

    def test_skill_or_image_without_provider_is_503(self):
        data = store.load()
        data["skills"] = [{"id": "skill1", "name": "Rewrite", "instructions": "Rewrite."}]
        store.save(data)
        with self.assertRaises(HttpError) as skill_error:
            convert.convert_bytes("note.txt", b"hello", "md", "skill1")
        self.assertEqual(skill_error.exception.status, 503)
        with self.assertRaises(HttpError) as image_error:
            convert.convert_bytes("scan.png", b"\x89PNG\r\n\x1a\n", "txt")
        self.assertEqual(image_error.exception.status, 503)


class ChatHeaderTests(unittest.TestCase):
    def _capture(self, base_url):
        response = MagicMock()
        response.read.return_value = json.dumps({"choices": [{"message": {"content": "ok"}}]}).encode()
        response.__enter__.return_value = response
        with patch("urllib.request.urlopen", return_value=response) as opener:
            result = convert._chat(
                {"baseUrl": base_url, "apiKey": "test-key"},
                "some-model",
                [{"role": "user", "content": "hello"}],
            )
        self.assertEqual(result, "ok")
        return opener.call_args[0][0]

    def _headers_lower(self, request):
        return {key.lower(): value for key, value in request.headers.items()}

    def test_opencode_provider_gets_session_header(self):
        request = self._capture("https://opencode.ai/inference/go/openai/v1")
        session = self._headers_lower(request).get("x-opencode-session")
        self.assertIsNotNone(session)
        self.assertTrue(session.startswith("mentis-omni-doc-"))

    def test_generic_provider_gets_no_session_header(self):
        request = self._capture("https://api.example.com/v1")
        self.assertNotIn("x-opencode-session", self._headers_lower(request))


if __name__ == "__main__":
    unittest.main()
