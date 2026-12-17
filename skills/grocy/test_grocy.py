"""Runs grocy.py as a shell would, against a fake Grocy. Run: python3 -m unittest test_grocy.py"""
import json, os, re, stat, subprocess, sys, tempfile, threading, unittest, urllib.parse
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

GOOD = "good-api-key"
SCRIPT = Path(__file__).with_name("grocy.py")
PRODUCT = {"active": 1, "location_id": 2, "qu_id_stock": 2, "default_best_before_days": 0, "default_best_before_days_after_freezing": 0, "enable_tare_weight_handling": 0}


class FakeGrocy(BaseHTTPRequestHandler):
    """Grocy 4.7's contract for what grocy.py uses: key header, stock entries that bookings change, undo."""

    def log_message(self, *args):
        pass

    def reply(self, code, body=None):
        self.send_response(code)
        self.end_headers()
        if body is not None:
            self.wfile.write(json.dumps(body).encode())

    def handle_request(self):
        g = self.server
        if self.headers["GROCY-API-KEY"] != GOOD:
            return self.reply(401, {"error_message": "Unauthorized"})
        path = urllib.parse.urlsplit(self.path).path.removeprefix("/api")
        length = int(self.headers.get("Content-Length") or 0)
        body = json.loads(self.rfile.read(length)) if length else {}
        if path == "/system/info":
            return self.reply(200, {"grocy_version": {"Version": "4.7.1"}})
        if path == "/stock/volatile":
            return self.reply(200, g.volatile)
        if path == "/stock":
            return self.reply(200, [{"product": p} for p in g.tables["products"] if any(e["product_id"] == p["id"] for e in g.entries)])
        if m := re.fullmatch(r"/objects/(\w+)", path):
            table = g.tables.setdefault(m[1], [])
            if self.command == "GET":
                return self.reply(200, table)
            table.append({"product_id": None, "note": None, **body, "id": len(table) + 100})
            return self.reply(200, {"created_object_id": table[-1]["id"]})
        if m := re.fullmatch(r"/objects/(\w+)/(\d+)", path):
            table = g.tables[m[1]]
            row = next(r for r in table if r["id"] == int(m[2]))
            if self.command == "DELETE":
                table.remove(row)
                return self.reply(204)
            return self.reply(200, row)
        if m := re.fullmatch(r"/stock/products/(\d+)/entries", path):
            return self.reply(200, [e for e in g.entries if e["product_id"] == int(m[1])])
        if m := re.fullmatch(r"/stock/products/(\d+)/(add|consume|open|transfer)", path):
            g.changes.append((m[2], body))
            if g.ignore:
                return self.reply(200, [{"transaction_id": "t1"}])
            return self.change(int(m[1]), m[2], body)
        if m := re.fullmatch(r"/stock/transactions/(\w+)(/undo)?", path):
            if m[2]:
                g.entries, g.undone = g.before, True
                return self.reply(204)
            return self.reply(200, [{"product_id": 1, "undone": int(g.undone), "transaction_id": m[1]}] if m[1] == "t1" else [])
        if path == "/stock/shoppinglist/add-product":
            g.tables["shopping_list"].append({"id": 9, "product_id": body["product_id"], "amount": body["product_amount"], "note": None, "shopping_list_id": 1})
            return self.reply(204)
        self.reply(404, {"error_message": "no such route"})

    def change(self, product_id, kind, body):
        g = self.server
        g.before = [dict(e) for e in g.entries]
        place = body.get("location_id", body.get("location_id_from"))
        mine = [e for e in g.entries if e["product_id"] == product_id and place in (None, e["location_id"])]
        new = {"product_id": product_id, "amount": body["amount"], "best_before_date": body.get("best_before_date", "today"), "open": 0}
        if kind == "add":
            g.entries.append({**new, "location_id": place})
        else:
            if sum(e["amount"] for e in mine) < body["amount"]:
                return self.reply(400, {"error_message": "Amount cannot be > current stock amount"})
            mine[0]["amount"] -= body["amount"]
            if kind == "open":
                g.entries.append({**new, "location_id": mine[0]["location_id"], "open": 1})
            elif kind == "transfer":
                g.entries.append({**new, "location_id": body["location_id_to"]})
            g.entries = [e for e in g.entries if e["amount"]]
        self.reply(200, [{"transaction_id": "t1"}])

    do_GET = do_POST = do_PUT = do_DELETE = handle_request


class GrocyCli(unittest.TestCase):
    def setUp(self):
        self.server = g = ThreadingHTTPServer(("127.0.0.1", 0), FakeGrocy)
        g.changes, g.ignore, g.undone, g.before = [], False, False, []
        g.volatile = {"expired_products": [], "overdue_products": [], "due_products": [], "missing_products": []}
        g.tables = {
            "locations": [{"id": 2, "name": "Fridge", "is_freezer": 0}, {"id": 3, "name": "Pantry", "is_freezer": 0}, {"id": 4, "name": "Freezer", "is_freezer": 1}],
            "quantity_units": [{"id": 2, "name": "Piece", "name_plural": "Pieces"}],
            "products": [{**PRODUCT, "id": 1, "name": "Beans"}, {**PRODUCT, "id": 2, "name": "Milk"}, {**PRODUCT, "id": 3, "name": "Oat milk"},
                         {**PRODUCT, "id": 5, "name": "Rice", "default_best_before_days": 30}, {**PRODUCT, "id": 6, "name": "Flour jar", "enable_tare_weight_handling": 1}],
            "shopping_list": [],
        }
        g.entries = [{"product_id": 1, "amount": 5, "location_id": 2, "best_before_date": "2026-12-31", "open": 0}]
        threading.Thread(target=g.serve_forever, daemon=True).start()
        self.addCleanup(g.server_close)
        self.addCleanup(g.shutdown)
        home = tempfile.TemporaryDirectory()
        self.addCleanup(home.cleanup)
        self.token_file = Path(home.name) / ".config" / "grocy" / "token"
        self.url = f"http://127.0.0.1:{g.server_address[1]}"
        self.env = {**os.environ, "HOME": home.name, "USERPROFILE": home.name}
        self.assertEqual(self.setup_key(GOOD).returncode, 0)

    def grocy(self, *args, stdin=""):
        return subprocess.run([sys.executable, str(SCRIPT), *args], input=stdin, env=self.env, capture_output=True, text=True)

    def setup_key(self, key):
        return self.grocy("setup", "--stdin", "--url", self.url, stdin=key + "\n")

    def test_setup_stores_the_key_privately_without_printing_it(self):
        # GIVEN a working key was piped to setup
        # WHEN it is run again
        result = self.setup_key(GOOD)
        # THEN it is saved and not printed
        self.assertEqual(self.token_file.read_text().strip(), GOOD)
        self.assertNotIn(GOOD, result.stdout + result.stderr)
        # THEN only the owner can read it
        if os.name == "nt":
            acl = subprocess.run(["icacls", str(self.token_file)], capture_output=True, text=True).stdout
            self.assertEqual(acl.count(":("), 1, acl)
        else:
            self.assertEqual(stat.S_IMODE(self.token_file.stat().st_mode), 0o600)

    def test_rejected_key_leaves_the_saved_one_and_says_what_to_run(self):
        # GIVEN a saved working key
        # WHEN a bad one is piped to setup
        result = self.setup_key("bad-key")
        # THEN it fails, names the command, hides the key, and keeps the good one
        self.assertIn("rejected the API key", result.stderr)
        self.assertIn("grocy.py\" setup", result.stderr)
        self.assertNotIn("bad-key", result.stdout + result.stderr)
        self.assertEqual(self.token_file.read_text().strip(), GOOD)

    def test_setup_refuses_where_the_key_would_show(self):
        # GIVEN no terminal and no --stdin
        # WHEN setup is run
        # THEN it names where to run it
        self.assertIn("in PowerShell", self.grocy("setup", "--url", self.url, stdin=GOOD).stderr)

    def test_find_says_how_much_and_where_even_when_there_is_none(self):
        # GIVEN beans in the fridge and no rice
        # WHEN finding each
        # THEN both are answered
        self.assertIn("5 Pieces in Fridge, due 2026-12-31", self.grocy("find", "BEANS").stdout)
        self.assertIn("none in stock", self.grocy("find", "rice").stdout)

    def test_several_matches_ask_instead_of_choosing(self):
        # GIVEN Milk and Oat milk
        # WHEN adding "milk", which is one name exactly
        result = self.grocy("add", "milk", "1")
        # THEN it lists both and changes nothing
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("id:2 Milk; id:3 Oat milk", result.stderr)
        self.assertEqual(self.server.changes, [])
        # THEN the id settles it
        self.assertEqual(self.grocy("add", "id:2", "1").returncode, 0)

    def test_add_without_a_date_is_never_due_today(self):
        # GIVEN a product with no default, one with a default, and a freezer
        # WHEN adding each without a date
        self.grocy("add", "beans", "1")
        self.grocy("add", "rice", "1")
        self.grocy("add", "rice", "1", "--at", "Freezer")
        # THEN only the product's own default is left to Grocy
        dates = [body.get("best_before_date") for _, body in self.server.changes]
        self.assertEqual(dates, ["2999-12-31", None, "2999-12-31"])

    def test_each_change_reports_what_grocy_holds_afterwards(self):
        # GIVEN five beans in the fridge
        # WHEN moving, using, opening and counting
        moved = self.grocy("move", "beans", "2", "--to", "pantry")
        used = self.grocy("consume", "beans", "1", "--at", "Fridge")
        opened = self.grocy("open", "beans", "1")
        counted = self.grocy("set", "beans", "6", "--at", "Pantry")
        # THEN each is confirmed from the read-back
        for result in (moved, used, opened, counted):
            self.assertEqual(result.returncode, 0, result.stdout + result.stderr)
            self.assertIn("undo with: undo t1", result.stdout)
        self.assertIn("2 Pieces in Pantry", moved.stdout)
        self.assertIn("Beans: 4 Pieces", used.stdout)
        self.assertIn("opened", opened.stdout)
        self.assertIn("Beans: 8 Pieces", counted.stdout)

    def test_change_that_did_not_take_is_reported(self):
        # GIVEN a Grocy that answers OK and changes nothing
        self.server.ignore = True
        # WHEN making each kind of change
        results = [self.grocy(*a) for a in (("add", "beans", "1"), ("consume", "beans", "1"), ("open", "beans", "1"), ("set", "beans", "9"), ("move", "beans", "1", "--to", "Pantry"))]
        # THEN every one fails
        self.assertTrue(all(r.returncode == 1 and "NOT confirmed" in r.stdout for r in results))

    def test_set_and_move_ask_which_place(self):
        # GIVEN beans in two places
        self.grocy("move", "beans", "2", "--to", "Pantry")
        self.server.changes.clear()
        # WHEN the place isn't named
        results = [self.grocy("set", "beans", "3"), self.grocy("move", "beans", "1", "--to", "Freezer")]
        # THEN both ask and nothing changes
        self.assertTrue(all("ask which" in r.stderr for r in results))
        self.assertEqual(self.server.changes, [])

    def test_grocys_refusal_is_shown(self):
        # GIVEN five beans
        # WHEN using nine
        result = self.grocy("consume", "beans", "9")
        # THEN Grocy's reason is shown
        self.assertIn("Amount cannot be > current stock", result.stderr)

    def test_bad_requests_change_nothing(self):
        # GIVEN a running Grocy
        # WHEN the amount, date, product or place is wrong, or the product is weighed with its jar
        results = [self.grocy(*a) for a in (("add", "beans", "0"), ("add", "beans", "-1"), ("add", "beans", "nan"), ("add", "beans", "1", "--due", "soon"),
                                             ("add", "nope", "1"), ("add", "beans", "1", "--at", "Shed"), ("add", "", "1"), ("consume", "flour", "1"))]
        # THEN each fails and nothing changes
        self.assertTrue(all(r.returncode != 0 for r in results))
        self.assertEqual(self.server.changes, [])

    def test_undo_restores_and_confirms(self):
        # GIVEN one bean used
        self.grocy("consume", "beans", "1")
        # WHEN undoing it
        result = self.grocy("undo", "t1")
        # THEN the read-back shows five again
        self.assertIn("Beans: 5 Pieces", result.stdout)
        self.assertIn("undone (confirmed)", result.stdout)
        # THEN an unknown transaction fails
        self.assertIn("no such transaction", self.grocy("undo", "t2").stderr)

    def test_shopping_list_add_note_and_remove_are_confirmed(self):
        # GIVEN an empty list
        # WHEN adding a product and a note, then removing the product
        added, noted = self.grocy("shop", "add", "beans", "2"), self.grocy("shop", "note", "birthday candles")
        removed = self.grocy("shop", "remove", "id:9")
        # THEN each is confirmed
        self.assertTrue(all("confirmed" in r.stdout and r.returncode == 0 for r in (added, noted, removed)))
        self.assertNotIn("Beans", removed.stdout)
        self.assertIn("birthday candles", removed.stdout)

    def test_duplicate_products_and_locations_are_refused(self):
        # GIVEN Beans and Fridge
        # WHEN creating them again
        results = [self.grocy("new-product", "beans", "--unit", "Piece", "--at", "Fridge"), self.grocy("new-location", "fridge")]
        # THEN both are refused
        self.assertTrue(all("already" in r.stderr for r in results))

    def test_api_keeps_the_key_on_the_configured_host(self):
        # GIVEN a saved key
        # WHEN the path would turn the URL into another host
        # THEN it refuses before sending anything
        self.assertIn("must start with /api/", self.grocy("api", "GET", "@attacker.example/api/").stderr)

    def test_lost_connection_says_to_check_before_retrying(self):
        # GIVEN a Grocy that is gone
        self.server.shutdown()
        self.server.server_close()
        # WHEN reading
        result = self.grocy("stock")
        # THEN it says so plainly
        self.assertIn("cannot reach", result.stderr)
        self.assertNotIn("Traceback", result.stderr)


if __name__ == "__main__":
    unittest.main()
