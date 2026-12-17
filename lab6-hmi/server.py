"""Найпростіший веб-сервер на Python (http.server) для POS-розмітки за допомогою NLTK."""

from __future__ import annotations

import argparse
from http.server import BaseHTTPRequestHandler, HTTPServer
import json
from pathlib import Path

import nltk

BASE_DIR = Path(__file__).resolve().parent

STATIC_FILES: dict[str, tuple[str, str]] = {
    "/": ("index.html", "text/html; charset=utf-8"),
    "/index.html": ("index.html", "text/html; charset=utf-8"),
    "/style.css": ("style.css", "text/css; charset=utf-8"),
    "/app.js": ("app.js", "application/javascript; charset=utf-8"),
}

NLTK_RESOURCES: tuple[tuple[str, str], ...] = (
    ("tokenizers/punkt_tab", "punkt_tab"),
    ("taggers/averaged_perceptron_tagger_eng", "averaged_perceptron_tagger_eng"),
)

TAG_DESCRIPTIONS: dict[str, str] = {
    "CC": "Сполучник сурядності",
    "CD": "Числівник",
    "DT": "Визначник / артикль",
    "EX": "Екзистенційне there",
    "FW": "Іноземне слово",
    "IN": "Прийменник або сполучник підрядності",
    "JJ": "Прикметник",
    "JJR": "Прикметник (вищий ступінь)",
    "JJS": "Прикметник (найвищий ступінь)",
    "LS": "Маркер списку",
    "MD": "Модальне дієслово",
    "NN": "Іменник (однина або незлічуваний)",
    "NNS": "Іменник (множина)",
    "NNP": "Власний іменник (однина)",
    "NNPS": "Власний іменник (множина)",
    "PDT": "Предетермінатив",
    "POS": "Присвійне закінчення",
    "PRP": "Особовий займенник",
    "PRP$": "Присвійний займенник",
    "RB": "Прислівник",
    "RBR": "Прислівник (вищий ступінь)",
    "RBS": "Прислівник (найвищий ступінь)",
    "RP": "Частка",
    "SYM": "Символ",
    "TO": "Частка to",
    "UH": "Вигук",
    "VB": "Дієслово (базова форма)",
    "VBD": "Дієслово (минулий час)",
    "VBG": "Дієслово (герундій / дієприкметник теп. часу)",
    "VBN": "Дієслово (дієприкметник мин. часу)",
    "VBP": "Дієслово (теп. час, не 3-тя ос. одн.)",
    "VBZ": "Дієслово (теп. час, 3-тя ос. одн.)",
    "WDT": "Питальний / відносний визначник",
    "WP": "Питальний / відносний займенник",
    "WP$": "Питальний / відносний присвійний займенник",
    "WRB": "Питальний / відносний прислівник",
    ".": "Кінцевий розділовий знак",
    ",": "Кома",
    ":": "Двокрапка / крапка з комою",
    "(": "Відкривальна дужка",
    ")": "Закривальна дужка",
    "``": "Відкривальні лапки",
    "''": "Закривальні лапки",
    "$": "Символ валюти",
    "#": "Символ #",
}


def ensure_nltk_resources() -> None:
    """Перевіряє наявність необхідних ресурсів NLTK та завантажує відсутні."""
    for resource_path, package_name in NLTK_RESOURCES:
        try:
            nltk.data.find(resource_path)
        except LookupError:
            nltk.download(package_name, quiet=True)


def tag_text(text: str) -> list[dict[str, str]]:
    """Токенізує рядок та повертає POS-розмітку для кожного токена."""
    tokens = nltk.word_tokenize(text)
    tagged = nltk.pos_tag(tokens)
    return [
        {
            "word": word,
            "tag": tag,
            "description": TAG_DESCRIPTIONS.get(tag, "Інша частина мови / знак"),
        }
        for word, tag in tagged
    ]


class POSHandler(BaseHTTPRequestHandler):
    """HTTP-обробник для статичного клієнта та API POS-тегування."""

    def _send_cors_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _send_json(self, status_code: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status_code)
        self._send_cors_headers()
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def _send_file(self, filename: str, content_type: str) -> None:
        file_path = BASE_DIR / filename
        if not file_path.is_file():
            self._send_json(404, {"error": f"Файл {filename} не знайдено."})
            return

        body = file_path.read_bytes()
        self.send_response(200)
        self._send_cors_headers()
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self) -> None:
        self.send_response(204)
        self._send_cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:
        route = self.path.split("?", 1)[0]
        if route in STATIC_FILES:
            filename, content_type = STATIC_FILES[route]
            self._send_file(filename, content_type)
            return
        self._send_json(404, {"error": "Маршрут не знайдено."})

    def do_POST(self) -> None:
        route = self.path.split("?", 1)[0]
        if route != "/pos":
            self._send_json(404, {"error": "Маршрут не знайдено."})
            return

        try:
            content_length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            self._send_json(400, {"error": "Некоректний заголовок Content-Length."})
            return

        if content_length <= 0:
            self._send_json(400, {"error": "Порожнє тіло запиту."})
            return

        raw_body = self.rfile.read(content_length)
        try:
            payload = json.loads(raw_body.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            self._send_json(400, {"error": "Очікується валідний JSON у кодуванні UTF-8."})
            return

        if not isinstance(payload, dict) or not isinstance(payload.get("text"), str):
            self._send_json(400, {"error": "Поле 'text' має бути рядком."})
            return

        text = payload["text"]
        if not text.strip():
            self._send_json(400, {"error": "Введіть непорожній рядок для аналізу."})
            return

        tokens = tag_text(text)
        self._send_json(200, {"text": text, "tokens": tokens})


def run(host: str = "127.0.0.1", port: int = 8002) -> None:
    """Запускає HTTPServer після перевірки ресурсів NLTK."""
    ensure_nltk_resources()
    server = HTTPServer((host, port), POSHandler)
    print(f"Сервер запущено на http://{host}:{port}")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\nЗупинка сервера...")
    finally:
        server.server_close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Простий HTTP-сервер для POS-розмітки NLTK")
    parser.add_argument("--host", default="127.0.0.1", help="Адреса для прослуховування")
    parser.add_argument("--port", type=int, default=8000, help="Порт сервера")
    args = parser.parse_args()
    run(host=args.host, port=args.port)
