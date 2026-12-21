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
    DOCUMENT_FORMATS = ("docx", "doc", "pdf", "odt", "rtf", "txt", "md")

    def test_txt_to_md_and_json_without_llm(self):
        body, media, name = convert.convert_bytes("note.txt", b"hello", "md")
        self.assertEqual(body, b"hello")
        self.assertEqual(media, "text/markdown")
        self.assertEqual(name, "note.md")
        body, _media, name = convert.convert_bytes("note.txt", b"hello", "json")
        self.assertEqual(body, b'{\n  "text": "hello"\n}')
        self.assertEqual(name, "note.json")

    def test_document_formats_supported_for_import_and_export(self):
        sample = b"Hello world\nSecond line"
        exported = {}
        for target in self.DOCUMENT_FORMATS:
            body, media, name = convert.convert_bytes("sample.txt", sample, target)
            self.assertEqual(media, convert.MEDIA[target])
            self.assertEqual(name, f"sample.{target}")
            self.assertTrue(body)
            exported[target] = body
            words = " ".join(convert.parse_text(f"sample.{target}", body).split())
            self.assertEqual(words, "Hello world Second line", target)

    def test_document_formats_convert_between_each_other(self):
        sample = b"Hello world\nSecond line"
        bodies = {
            fmt: convert.convert_bytes("sample.txt", sample, fmt)[0]
            for fmt in self.DOCUMENT_FORMATS
        }
        for source in self.DOCUMENT_FORMATS:
            for target in self.DOCUMENT_FORMATS:
                body, media, name = convert.convert_bytes(f"sample.{source}", bodies[source], target)
                self.assertTrue(body, (source, target))
                self.assertEqual(media, convert.MEDIA[target], (source, target))
                self.assertEqual(name, f"sample.{target}", (source, target))

    def test_unicode_round_trips_through_editable_formats(self):
        text = "سلام دنیا\n你好世界\nemoji 😀"
        for target in ("docx", "doc", "odt", "rtf", "txt", "md"):
            body, _media, _name = convert.convert_bytes("sample.txt", text.encode(), target)
            parsed = convert.parse_text(f"sample.{target}", body)
            self.assertIn("سلام دنیا", parsed, target)
            self.assertIn("你好世界", parsed, target)

    def test_invalid_office_documents_are_rejected_cleanly(self):
        for source in ("doc", "odt", "rtf", "pdf"):
            with self.assertRaises(HttpError) as error:
                convert.parse_text(f"broken.{source}", b"not a document")
            self.assertEqual(error.exception.status, 422)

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
