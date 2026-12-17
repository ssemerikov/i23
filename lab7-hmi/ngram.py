#!/usr/bin/env python3
"""Train, export and query the local n-gram model for Lab 7."""

import argparse
import bz2
import json
import math
import os
import re
import sqlite3
import struct
import tempfile
from collections import Counter
from contextlib import closing, contextmanager
from functools import lru_cache
from pathlib import Path

START, END, UNKNOWN = 0, 1, 2
SPECIAL = ("<s>", "</s>", "<unk>")
MAX_TOKEN = 4096
BLOCK_SIZE = 64 * 1024
BATCH_SIZE = 20_000
FORMAT_VERSION = 1
# Unicode White_Space without CR/LF, which mark sequence boundaries.
SPACE = r"\t\v\f \x85\xa0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000"
PATTERNS = {
    "words": re.compile(rf"(\n)|[{SPACE}]+|([\w'’]+)|(.)"),
    "whitespace": re.compile(rf"(\n)|[{SPACE}]+|([^\n{SPACE}]+)"),
}
SCHEMA = """
CREATE TABLE word_counts (word TEXT PRIMARY KEY, count INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE vocab (id INTEGER PRIMARY KEY, word TEXT UNIQUE NOT NULL);
CREATE TABLE settings (data TEXT NOT NULL);
CREATE TABLE transitions (
    n INTEGER NOT NULL,
    context BLOB NOT NULL,
    token INTEGER NOT NULL,
    count INTEGER NOT NULL,
    PRIMARY KEY (n, context, token)
) WITHOUT ROWID;
"""


def token_events(blocks, mode):
    """Yield tokens and None at the end of each nonempty line."""
    pattern = PATTERNS[mode]
    pending = ""
    overflow = False
    nonempty = False
    for block in blocks:
        for match in pattern.finditer(block):
            chunk = match[2]
            if chunk is not None:
                if not overflow:
                    if len(pending) + len(chunk) > MAX_TOKEN:
                        overflow = True
                        pending = ""
                    else:
                        pending += chunk
                continue
            if pending or overflow:
                yield SPECIAL[UNKNOWN] if overflow else pending.lower()
                pending, overflow, nonempty = "", False, True
            if match[1]:
                if nonempty:
                    yield None
                    nonempty = False
            elif mode == "words" and match[3]:
                yield match[3].lower()
                nonempty = True
    if pending or overflow:
        yield SPECIAL[UNKNOWN] if overflow else pending.lower()
        nonempty = True
    if nonempty:
        yield None


def corpus_events(path, mode, block_size=BLOCK_SIZE):
    opener = bz2.open if path.suffix.lower() == ".bz2" else open
    with opener(path, "rt", encoding="utf-8", newline=None) as source:
        yield from token_events(iter(lambda: source.read(block_size), ""), mode)


def context_key(ids):
    # Fixed-width big-endian IDs give SQLite and the worker the same sort order.
    return struct.pack(f">{len(ids)}I", *ids)


@contextmanager
def output_path(destination):
    """Publish the finished output atomically, including when retraining."""
    with tempfile.NamedTemporaryFile(dir=destination.parent, prefix=".ngram-", delete=False) as file:
        staged = Path(file.name)
    try:
        yield staged
        with staged.open("rb") as file:
            os.fsync(file.fileno())
        os.replace(staged, destination)
    finally:
        staged.unlink(missing_ok=True)


def flush(db, statement, batch):
    if batch:
        with db:
            db.executemany(statement, ((*key, count) for key, count in sorted(batch.items())))
        batch.clear()


def train(corpus, database, max_order=5, min_frequency=2, mode="words",
          batch_size=BATCH_SIZE, block_size=BLOCK_SIZE):
    if corpus.resolve() == database.resolve():
        raise ValueError("Шлях моделі має відрізнятися від шляху корпусу.")
    if min(max_order, min_frequency, batch_size, block_size) < 1:
        raise ValueError("Порядок, частота й розміри пакетів та блоків мають бути додатними.")
    if corpus.suffix.lower() not in (".txt", ".bz2"):
        raise ValueError("Виберіть корпус у форматі .txt або .bz2.")
    original = corpus.stat()
    with output_path(database) as staged, closing(sqlite3.connect(staged)) as db:
        # Only the finished database is published. A failed build is discarded.
        db.execute("PRAGMA journal_mode=OFF")
        db.execute("PRAGMA synchronous=OFF")
        db.execute("PRAGMA cache_size=-32768")
        db.execute("PRAGMA temp_store=FILE")
        db.executescript(SCHEMA)
        words = "INSERT INTO word_counts VALUES (?, ?) ON CONFLICT DO UPDATE SET count=count+excluded.count"
        batch = Counter()
        for token in corpus_events(corpus, mode, block_size):
            if token is not None:
                batch[token,] += 1
                if len(batch) >= batch_size:
                    flush(db, words, batch)
        flush(db, words, batch)
        if db.execute("SELECT 1 FROM word_counts LIMIT 1").fetchone() is None:
            raise ValueError("Корпус не містить токенів.")
        settings = {"version": FORMAT_VERSION, "mode": mode, "tokenLimit": MAX_TOKEN,
                    "maxOrder": max_order, "minFrequency": min_frequency}
        with db:
            db.execute("INSERT INTO settings VALUES (?)", (json.dumps(settings),))
            db.executemany("INSERT INTO vocab VALUES (?, ?)", enumerate(SPECIAL))
            # Small IDs for frequent words reduce the size of the decimal JSON tables.
            db.execute("""
                INSERT INTO vocab(word)
                SELECT word FROM word_counts WHERE count >= ? AND word NOT IN (?, ?, ?)
                ORDER BY count DESC, word
            """, (min_frequency, *SPECIAL))
            # Keep freed pages available for transitions without copying the database.
            db.execute("DROP TABLE word_counts")

        @lru_cache(maxsize=16_384)
        def word_id(word):
            row = db.execute("SELECT id FROM vocab WHERE word=?", (word,)).fetchone()
            return row[0] if row and row[0] > END else UNKNOWN

        transitions = "INSERT INTO transitions VALUES (?, ?, ?, ?) ON CONFLICT DO UPDATE SET count=count+excluded.count"
        padding = bytes(4 * (max_order - 1))
        history = padding
        for token in corpus_events(corpus, mode, block_size):
            next_id = END if token is None else word_id(token)
            for n in range(1, max_order + 1):
                size = 4 * (n - 1)
                batch[n, history[len(history) - size:], next_id] += 1
                if len(batch) >= batch_size:
                    flush(db, transitions, batch)
            history = padding if next_id == END else (history + context_key([next_id]))[4:]
        flush(db, transitions, batch)
        current = corpus.stat()
        if (original.st_ino, original.st_size, original.st_mtime_ns) != (
            current.st_ino, current.st_size, current.st_mtime_ns
        ):
            raise ValueError("Корпус змінився під час навчання. Запустіть навчання ще раз.")


def open_model(path):
    return sqlite3.connect(path.resolve().as_uri() + "?mode=ro", uri=True)


class Model:
    def __init__(self, database):
        self.db = open_model(database)
        try:
            self.settings = json.loads(self.db.execute("SELECT data FROM settings").fetchone()[0])
            self.vocab = [word for (word,) in self.db.execute("SELECT word FROM vocab ORDER BY id")]
        except BaseException:
            self.db.close()
            raise
        self.ids = {word: i for i, word in enumerate(self.vocab) if i >= UNKNOWN}

    def __enter__(self):
        return self

    def __exit__(self, *exc):
        self.db.close()

    def suggest(self, text, prefix="", k=1.0, order=None):
        order = self.settings["maxOrder"] if order is None else order
        if not 1 <= order <= self.settings["maxOrder"]:
            raise ValueError("Виберіть доступний порядок моделі.")
        if not math.isfinite(k) or k < 0:
            raise ValueError("Коефіцієнт k має бути скінченним і невід’ємним.")
        # Only the final input line can extend the current sequence.
        line = text[max(text.rfind("\r"), text.rfind("\n")) + 1:]
        history = [START] * (order - 1)
        for token in token_events([line], self.settings["mode"]):
            if token is not None:
                history.append(self.ids.get(token, UNKNOWN))
        prefix = prefix.lower()
        for n in range(order, 0, -1):
            key = context_key(history[len(history) - n + 1:])
            total = 0
            best = []
            rows = self.db.execute(
                "SELECT token, count FROM transitions WHERE n=? AND context=?", (n, key)
            )
            for token, count in rows:
                total += count
                if token > UNKNOWN and self.vocab[token].startswith(prefix):
                    best.append((-count, token))
                    best.sort()
                    del best[5:]
            if best:
                denominator = total + k * (len(self.vocab) - 1)
                return [{"token": self.vocab[token], "p": (-count + k) / denominator}
                        for count, token in best]
        return []


def json_bytes(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def export(database, destination, budget=None):
    if database.resolve() == destination.resolve():
        raise ValueError("Шлях JSON має відрізнятися від шляху моделі SQLite.")
    with closing(open_model(database)) as db, output_path(destination) as staged, staged.open("wb") as output:
        settings = json.loads(db.execute("SELECT data FROM settings").fetchone()[0])
        settings.pop("maxOrder")
        output.write(json_bytes(settings)[:-1] + b',"tokens":[')
        for token_id, word in db.execute("SELECT id, word FROM vocab ORDER BY id"):
            output.write((b"," if token_id else b"") + json_bytes(word))
            if budget is not None and output.tell() + len(b'],"orders":[]}') > budget:
                raise ValueError("Словник і таблиця уніграм перевищують бюджет. Збільште --web-max-mib.")
        output.write(b'],"orders":[')
        selected = 0
        for (n,) in db.execute("SELECT DISTINCT n FROM transitions ORDER BY n"):
            checkpoint = output.tell()
            output.write(b",[" if selected else b"[")
            first = True
            for key, token, count in db.execute(
                "SELECT context, token, count FROM transitions WHERE n=? ORDER BY context, token", (n,)
            ):
                ids = struct.unpack(f">{n - 1}I", key)
                row = ",".join(map(str, (*ids, token, count))).encode("ascii")
                output.write(row if first else b"," + row)
                first = False
                if budget is not None and output.tell() + len(b"]]}") > budget:
                    output.seek(checkpoint)
                    output.truncate()
                    break
            else:
                output.write(b"]")
                selected = n
                continue
            break
        if not selected:
            raise ValueError("Словник і таблиця уніграм перевищують бюджет. Збільште --web-max-mib.")
        output.write(b"]}")
    return selected


def console(model, order, k):
    print("Введіть контекст і, за потреби, префікс. Для виходу натисніть Ctrl+D.")
    try:
        text = input("Контекст: ")
        while True:
            prefix = input("Префікс: ")
            suggestions = model.suggest(text, prefix, k, order)
            if suggestions:
                for i, item in enumerate(suggestions, 1):
                    print(f"{i}. {item['token']} ({item['p']:.4f})")
                choice = input("Вставити слово за номером (Enter — новий контекст): ").strip()
                choices = {str(i): item["token"] for i, item in enumerate(suggestions, 1)}
                while choice and choice not in choices:
                    choice = input("Введіть номер підказки або натисніть Enter: ").strip()
                if choice:
                    separator = " " if text and not text[-1].isspace() else ""
                    text += separator + choices[choice] + " "
                    print(f"Контекст: {text}")
                    continue
            else:
                print("Немає підказок.")
            text = input("Контекст: ")
    except (EOFError, KeyboardInterrupt):
        print()


def main():
    parser = argparse.ArgumentParser(description="Локальна n-грамна модель для лабораторної №7")
    commands = parser.add_subparsers(dest="command", required=True)
    training = commands.add_parser("train", help="навчити модель із корпусу")
    training.add_argument("corpus", type=Path)
    training.add_argument("database", type=Path)
    training.add_argument("--max-order", type=int, default=5)
    training.add_argument("--min-frequency", type=int, default=2)
    training.add_argument("--tokenizer", choices=PATTERNS, default="words")
    exporting = commands.add_parser("export", help="експортувати таблиці у JSON")
    exporting.add_argument("database", type=Path)
    exporting.add_argument("json", type=Path)
    exporting.add_argument("--web-max-mib", type=float)
    interactive = commands.add_parser("console", help="відкрити консоль підказок")
    interactive.add_argument("database", type=Path)
    interactive.add_argument("--order", type=int)
    interactive.add_argument("--k", type=float, default=1.0)
    args = parser.parse_args()
    try:
        if args.command == "train":
            train(args.corpus, args.database, args.max_order, args.min_frequency, args.tokenizer)
            print(f"Модель збережено у {args.database}.")
        elif args.command == "export":
            budget = None
            if args.web_max_mib is not None:
                if not 0 < args.web_max_mib < float("inf"):
                    raise ValueError("--web-max-mib має бути скінченним і додатним.")
                budget = int(args.web_max_mib * 1024 * 1024)
            order = export(args.database, args.json, budget)
            print(f"Порядки 1…{order} збережено у {args.json}.")
        else:
            with Model(args.database) as model:
                console(model, args.order, args.k)
    except (ValueError, OverflowError, OSError, sqlite3.Error) as error:
        parser.exit(1, f"Помилка: {error}\n")


if __name__ == "__main__":
    main()
