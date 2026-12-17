"""Автоматичні тести для HTTP-сервера POS-розмітки NLTK."""

from __future__ import annotations

from http.server import HTTPServer
import json
import threading
import unittest
from urllib.error import HTTPError
from urllib.request import Request, urlopen

from server import POSHandler, ensure_nltk_resources


class QuietPOSHandler(POSHandler):
    """Приглушує HTTP-логи під час запуску тестів."""

    def log_message(self, format: str, *args: object) -> None:  # noqa: A002
        return


class TestPOSServer(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        ensure_nltk_resources()
        cls.server = HTTPServer(("127.0.0.1", 0), QuietPOSHandler)
        cls.port = cls.server.server_port
        cls.base_url = f"http://127.0.0.1:{cls.port}"
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls) -> None:
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join(timeout=2)

    def _request(
        self,
        path: str,
        method: str = "GET",
        body: bytes | None = None,
        headers: dict[str, str] | None = None,
    ) -> tuple[int, dict[str, str], bytes]:
        req = Request(
            f"{self.base_url}{path}",
            data=body,
            headers=headers or {},
            method=method,
        )
        try:
            with urlopen(req, timeout=5) as resp:
                return resp.status, dict(resp.headers.items()), resp.read()
        except HTTPError as err:
            return err.code, dict(err.headers.items()), err.read()

    def test_static_routes(self) -> None:
        for path, expected_type in (
            ("/", "text/html"),
            ("/index.html", "text/html"),
            ("/style.css", "text/css"),
            ("/app.js", "application/javascript"),
        ):
            status, headers, body = self._request(path)
            self.assertEqual(status, 200)
            self.assertIn(expected_type, headers.get("Content-Type", ""))
            self.assertGreater(len(body), 0)

    def test_unknown_route_returns_404(self) -> None:
        status, _, body = self._request("/missing")
        self.assertEqual(status, 404)
        self.assertIn("error", json.loads(body.decode("utf-8")))

    def test_options_cors_headers(self) -> None:
        status, headers, _ = self._request("/pos", method="OPTIONS")
        self.assertEqual(status, 204)
        self.assertEqual(headers.get("Access-Control-Allow-Origin"), "*")
        self.assertIn("POST", headers.get("Access-Control-Allow-Methods", ""))

    def test_pos_tagging_success(self) -> None:
        payload = json.dumps({"text": "The economy's temperature will be taken."}).encode("utf-8")
        status, headers, body = self._request(
            "/pos",
            method="POST",
            body=payload,
            headers={"Content-Type": "application/json"},
        )
        self.assertEqual(status, 200)
        self.assertEqual(headers.get("Access-Control-Allow-Origin"), "*")

        data = json.loads(body.decode("utf-8"))
        words_tags = [(item["word"], item["tag"]) for item in data["tokens"]]
        self.assertEqual(
            words_tags,
            [
                ("The", "DT"),
                ("economy", "NN"),
                ("'s", "POS"),
                ("temperature", "NN"),
                ("will", "MD"),
                ("be", "VB"),
                ("taken", "VBN"),
                (".", "."),
            ],
        )
        self.assertTrue(all(item["description"] for item in data["tokens"]))

    def test_pos_validation_errors(self) -> None:
        for raw_body in (b"", b"{bad json", json.dumps({"text": "   "}).encode("utf-8"), b"{}"):
            status, _, body = self._request(
                "/pos",
                method="POST",
                body=raw_body,
                headers={"Content-Type": "application/json"},
            )
            self.assertEqual(status, 400)
            self.assertIn("error", json.loads(body.decode("utf-8")))


if __name__ == "__main__":
    unittest.main()
