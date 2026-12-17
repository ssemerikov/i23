import bz2
import json
import shutil
import sqlite3
import subprocess
import tempfile
import unittest
from collections import Counter
from pathlib import Path

import ngram


class ModelTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.path = Path(self.temp.name)

    def model(self):
        corpus = self.path / "tiny.txt"
        corpus.write_text("I like tea.\nI like tea.\nI drink tea.\nTea likes me.", encoding="utf-8")
        database = self.path / "tiny.sqlite3"
        ngram.train(corpus, database, max_order=3, batch_size=3, block_size=2)
        return database

    def test_stream_boundaries_plain_and_bzip2(self):
        source = "A«їжак»\r\n\t\rДругий’рядок\u00a0" + "а" * 4097 + "!"
        expected = ["a", "«", "їжак", "»", None, "другий’рядок", "<unk>", "!", None]
        for suffix, encode in ((".txt", bytes), (".bz2", bz2.compress)):
            path = self.path / ("test" + suffix)
            path.write_bytes(encode(source.encode("utf-8")))
            self.assertEqual(list(ngram.corpus_events(path, "words", 1)), expected)
        self.assertEqual(list(ngram.corpus_events(path, "whitespace", 1)),
                         ["a«їжак»", None, "другий’рядок", "<unk>", None])

    def test_exact_counts_include_padding_and_unknowns(self):
        database = self.model()
        lines = [
            ("i", "like", "tea", "."),
            ("i", "like", "tea", "."),
            ("i", "<unk>", "tea", "."),
            ("tea", "<unk>", "<unk>", "."),
        ]
        expected = Counter()
        for order in range(1, 4):
            for line in lines:
                padded = ("<s>",) * (order - 1) + line + ("</s>",)
                expected.update(padded[i:i + order] for i in range(len(line) + 1))
        with ngram.Model(database) as model:
            actual = Counter()
            for order, context, token, count in model.db.execute(
                "SELECT n, context, token, count FROM transitions"
            ):
                ids = [int.from_bytes(context[i:i + 4], "big") for i in range(0, len(context), 4)]
                actual[tuple(model.vocab[i] for i in [*ids, token])] = count
        self.assertEqual(actual, expected)

    def test_console_backs_off_using_prefix_and_smooths(self):
        with ngram.Model(self.model()) as model:
            self.assertEqual(model.suggest("missing i", "L"), [{"token": "like", "p": 3 / 9}])
            self.assertEqual(model.suggest("i", "tea"), [{"token": "tea", "p": 5 / 26}])
            self.assertEqual(model.suggest("i", "NO_MATCH"), [])
            self.assertEqual(model.suggest("i\n", "")[0]["token"], "i")

    def test_budget_retains_every_transition_at_each_selected_order(self):
        database = self.model()
        full = self.path / "full.json"
        web = self.path / "web.json"
        ngram.export(database, full)
        data = json.loads(full.read_bytes())
        with sqlite3.connect(database) as db:
            for order, table in enumerate(data["orders"], 1):
                expected = []
                for context, token, count in db.execute(
                    "SELECT context, token, count FROM transitions WHERE n=? ORDER BY context, token", (order,)
                ):
                    expected.extend(int.from_bytes(context[i:i + 4], "big") for i in range(0, len(context), 4))
                    expected.extend((token, count))
                self.assertEqual(table, expected)
        budget = full.stat().st_size - len(json.dumps(data["orders"][-1], separators=(",", ":"))) - 1
        self.assertEqual(ngram.export(database, web, budget=budget), 2)
        self.assertEqual(json.loads(web.read_bytes()), {**data, "orders": data["orders"][:2]})
        self.assertEqual(web.stat().st_size, budget)
        with self.assertRaisesRegex(ValueError, "уніграм"):
            ngram.export(database, web, budget=budget - len(json.dumps(data["orders"][1])) - 10)
        self.assertEqual(json.loads(web.read_bytes())["orders"], data["orders"][:2])

    @unittest.skipUnless(shutil.which("node"), "Потрібен Node.js")
    def test_worker_matches_console_and_restarts_generation(self):
        queries = [["", ""], ["missing i", "L"], ["i", "tea"], ["i\n", ""], ["«Їжак»", "."], ["x", "z"]]
        self.assert_worker_suggestions(self.model(), queries, "generate")

    @unittest.skipUnless(shutil.which("node"), "Потрібен Node.js")
    def test_worker_parity_with_unicode_and_nondefault_settings(self):
        corpus = self.path / "unicode.txt"
        corpus.write_text("Ⓐ чай!\nⒶ чай!\nінший кава!\nінший кава!", encoding="utf-8")
        database = self.path / "unicode.sqlite3"
        for mode in ("words", "whitespace"):
            with self.subTest(mode=mode):
                ngram.train(corpus, database, max_order=3, mode=mode)
                self.assert_worker_suggestions(database, [["Ⓐ", "", 0.5, 2], ["кава!", "", 0, 1]])

    def assert_worker_suggestions(self, database, queries, *flags):
        exported = self.path / "model.json"
        ngram.export(database, exported)
        with ngram.Model(database) as model:
            expected = [model.suggest(*query) for query in queries]
        result = subprocess.run(["node", str(Path(__file__).with_name("test_worker.cjs")),
                                 str(exported), json.dumps(queries), *flags], capture_output=True, text=True)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(json.loads(result.stdout), expected)


if __name__ == "__main__":
    unittest.main()
