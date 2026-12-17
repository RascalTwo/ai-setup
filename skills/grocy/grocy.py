#!/usr/bin/env python3
"""Read and change the Grocy inventory over its REST API. Stdlib only, so it runs anywhere Python does.

Every change is read back from Grocy before it is reported, and prints the transaction id that undoes it.
"""
import argparse, getpass, json, os, re, subprocess, sys, urllib.error, urllib.parse, urllib.request
from pathlib import Path

CONFIG = Path.home() / ".config" / "grocy"
URL = CONFIG / "url"
TOKEN = CONFIG / "token"
EXAMPLE_URL = "http://grocy.local:9283"  # setup takes the real one; it is stored in ~/.config/grocy/url
SETUP_HELP = f'run: python "{Path(__file__).resolve()}" setup (in PowerShell; the API key is made on Grocy\'s page, wrench icon, Manage API keys)'
NO_DUE = "2999-12-31"  # Grocy's own value for "never due"


def die(message):
    sys.exit(f"grocy: {message}")


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args):
        return None  # a redirect could carry the key to another host


OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect)


def request(path, body=None, method=None, url=None, token=None):
    if token is None:
        if not (URL.exists() and TOKEN.exists()):
            die(f"not set up, {URL} or {TOKEN} is missing: {SETUP_HELP}")
        url, token = URL.read_text().strip(), TOKEN.read_text().strip()
    req = urllib.request.Request(url + "/api" + path, method=method, data=None if body is None else json.dumps(body).encode(),
                                 headers={"GROCY-API-KEY": token, "Content-Type": "application/json", "Accept": "application/json"})
    try:
        with OPENER.open(req, timeout=20) as resp:
            text = resp.read().decode()
    except urllib.error.HTTPError as e:
        if e.code == 401:
            die(f"Grocy rejected the API key: {SETUP_HELP}")
        text = e.read().decode(errors="replace")
        try:
            text = json.loads(text)["error_message"]
        except (ValueError, KeyError, TypeError):
            text = text[:300]
        die(f"HTTP {e.code} on {path}: {text}")
    except OSError as e:
        hint = "" if body is None else ". The change may or may not have happened: check with history before trying again"
        die(f"cannot reach {url}: {e}{hint}")
    return json.loads(text) if text else None


def setup(args):
    url = args.url.rstrip("/")
    if not re.fullmatch(r"https?://[^/\s@]+", url):
        die(f"the URL should look like {EXAMPLE_URL}")
    # Git Bash is no terminal to Python: a pasted key would show.
    if not args.stdin and not sys.stdin.isatty():
        die("the key can't be hidden here: run setup in PowerShell, or pipe the key in with --stdin")
    token = (sys.stdin.read() if args.stdin else getpass.getpass("Paste the API key (hidden): ")).strip()
    if not token or re.search(r"\s", token):
        die("that is not an API key: it is empty or contains spaces")
    version = request("/system/info", url=url, token=token)["grocy_version"]["Version"]
    CONFIG.mkdir(parents=True, exist_ok=True)
    URL.write_text(url + "\n")
    TOKEN.touch()
    # Lock the file while it is still empty.
    if os.name == "nt":
        subprocess.run(["icacls", str(TOKEN), "/inheritance:r", "/grant:r", f"{os.environ['USERNAME']}:F"], check=True, capture_output=True)
    else:
        TOKEN.chmod(0o600)
    TOKEN.write_text(token + "\n")
    print(f"Key works with Grocy {version}. Saved to {TOKEN}, for {url}")


def objects(entity):
    return request(f"/objects/{entity}")


def num(value):
    return f"{float(value):g}"


def same(a, b):
    return abs(float(a) - float(b)) < 1e-6


def amount(text):
    try:
        value = float(text)
    except ValueError:
        value = -1
    if not 0 <= value < 1e6:
        raise argparse.ArgumentTypeError(f"{text} is not an amount")
    return value


def positive(text):
    if amount(text) == 0:
        raise argparse.ArgumentTypeError("the amount must be more than 0")
    return amount(text)


def date(text):
    if not re.fullmatch(r"\d{4}-\d\d-\d\d", text):
        raise argparse.ArgumentTypeError(f"{text} is not a date like 2026-12-31")
    return text


class Names:
    """Locations and units by id."""

    def __init__(self):
        self.locations = {int(x["id"]): x for x in objects("locations")}
        self.units = {int(x["id"]): x for x in objects("quantity_units")}

    def at(self, location_id):
        return self.locations[int(location_id)]["name"] if location_id and int(location_id) in self.locations else "no location"

    def qty(self, value, product):
        unit = self.units.get(int(product["qu_id_stock"]), {})
        return f"{num(value)} {unit.get('name', '') if same(value, 1) else unit.get('name_plural') or unit.get('name', '')}".strip()


def matching(rows, text):
    if re.fullmatch(r"id:\d+", text):
        return [r for r in rows if int(r["id"]) == int(text[3:])]
    words = text.lower().split()
    return [r for r in rows if words and all(w in r["name"].lower() for w in words)]


def choose(kind, rows, text):
    found = matching(rows, text)
    if not found:
        die(f"no {kind} matches '{text}'")
    if len(found) > 1:
        # Even an exact name asks: "milk" may have meant the oat milk.
        die(f"several {kind}s match '{text}', ask which, then use its id: " + "; ".join(f"id:{r['id']} {r['name']}" for r in sorted(found, key=lambda r: r["name"])))
    return found[0]


def product_named(text):
    return choose("product", [p for p in objects("products") if int(p.get("active", 1))], text)


def location_named(names, text):
    rows = list(names.locations.values())
    exact = [r for r in rows if r["name"].lower() == text.lower()]
    return exact[0] if len(exact) == 1 else choose("location", rows, text)


def entries(product):
    return request(f"/stock/products/{product['id']}/entries?include_sub_products=false")


def by_location(rows):
    totals = {}
    for e in rows:
        key = int(e["location_id"] or 0)
        totals[key] = totals.get(key, 0) + float(e["amount"])
    return totals


def total(rows):
    return sum(float(e["amount"]) for e in rows)


def opened(rows):
    return sum(float(e["amount"]) for e in rows if int(e["open"]))


def describe(names, product, rows):
    if not rows:
        return f"id:{product['id']} {product['name']}: none in stock"
    lines = [f"id:{product['id']} {product['name']}: {names.qty(total(rows), product)}"]
    for e in rows:
        due = e["best_before_date"]
        lines.append(f"  {names.qty(e['amount'], product)} in {names.at(e['location_id'])}, {'no due date' if not due or due >= NO_DUE else 'due ' + due}{', opened' if int(e['open']) else ''}")
    return "\n".join(lines)


def report(names, product, reply, checks):
    """Print what Grocy now says. `checks` maps a description to a test of the read-back entries."""
    rows = entries(product)
    print(describe(names, product, rows))
    for transaction in dict.fromkeys(r["transaction_id"] for r in reply or []):
        print(f"undo with: undo {transaction}")
    failed = [what for what, ok in checks.items() if not ok(rows)]
    print("NOT confirmed: " + "; ".join(failed) if failed else "confirmed")
    sys.exit(1 if failed else 0)


def changeable(product):
    if int(product.get("enable_tare_weight_handling") or 0):
        die(f"{product['name']} is weighed with its container, which this can't change safely: use Grocy's page")
    return product


def stock(args):
    names, rows = Names(), request("/stock")
    text = " ".join(args.words).lower().split()
    shown = [r for r in rows if all(w in r["product"]["name"].lower() for w in text)]
    for r in sorted(shown, key=lambda r: r["product"]["name"].lower()):
        print(describe(names, r["product"], entries(r["product"])))
    if not shown:
        print("nothing in stock" + (" matches that" if text else ""))


def find(args):
    names = Names()
    found = matching([p for p in objects("products") if int(p.get("active", 1))], " ".join(args.words))
    if not found:
        die("no product matches that: Grocy doesn't know it")
    for p in sorted(found, key=lambda p: p["name"].lower()):
        print(describe(names, p, entries(p)))


def locations(args):
    for x in sorted(objects("locations"), key=lambda x: x["name"]):
        print(f"id:{x['id']} {x['name']}{' (freezer)' if int(x.get('is_freezer') or 0) else ''}")


def units(args):
    for x in sorted(objects("quantity_units"), key=lambda x: x["name"]):
        print(f"id:{x['id']} {x['name']}")


def new_location(args):
    if any(x["name"].lower() == args.name.lower() for x in objects("locations")):
        die(f"there is already a location named {args.name}")
    new = request("/objects/locations", {"name": args.name, "is_freezer": int(args.freezer)})["created_object_id"]
    print(f"id:{new} {request(f'/objects/locations/{new}')['name']} (confirmed)")


def new_product(args):
    names = Names()
    if any(p["name"].lower() == args.name.lower() for p in objects("products")):
        die(f"there is already a product named {args.name}")
    unit = choose("unit", list(names.units.values()), args.unit)
    place = location_named(names, args.at)
    body = {"name": args.name, "location_id": place["id"], "default_best_before_days": args.due_days, "default_best_before_days_after_freezing": -1}
    body.update({k: unit["id"] for k in ("qu_id_purchase", "qu_id_stock", "qu_id_consume", "qu_id_price")})
    new = request("/objects/products", body)["created_object_id"]
    p = request(f"/objects/products/{new}")
    print(f"id:{p['id']} {p['name']}, kept in {names.at(p['location_id'])}, counted in {names.units[int(p['qu_id_stock'])]['name']} (confirmed)")


def due_for(args, product, place):
    if args.due:
        return {"best_before_date": args.due}
    # Grocy's own fallback for "no default" is today, which would look overdue tomorrow.
    freezer = int(place.get("is_freezer") or 0)
    default = int(product["default_best_before_days_after_freezing" if freezer else "default_best_before_days"] or 0)
    return {} if default else {"best_before_date": NO_DUE}


def place_for(args, names, product):
    return location_named(names, args.at) if args.at else names.locations[int(product["location_id"])]


def add(args):
    names, product = Names(), changeable(product_named(args.product))
    place = place_for(args, names, product)
    before = by_location(entries(product)).get(int(place["id"]), 0)
    reply = request(f"/stock/products/{product['id']}/add", {"amount": args.amount, "transaction_type": "purchase", "location_id": place["id"], **due_for(args, product, place)})
    report(names, product, reply, {f"{num(args.amount)} more in {place['name']}": lambda rows: same(by_location(rows).get(int(place["id"]), 0), before + args.amount)})


def consume(args):
    names, product = Names(), changeable(product_named(args.product))
    before, body = total(entries(product)), {"amount": args.amount, "transaction_type": "consume", "spoiled": args.spoiled}
    if args.at:
        body["location_id"] = location_named(names, args.at)["id"]
    reply = request(f"/stock/products/{product['id']}/consume", body)
    report(names, product, reply, {f"{num(args.amount)} fewer": lambda rows: same(total(rows), before - args.amount)})


def open_(args):
    names, product = Names(), changeable(product_named(args.product))
    rows = entries(product)
    before, count = opened(rows), total(rows)
    reply = request(f"/stock/products/{product['id']}/open", {"amount": args.amount})
    report(names, product, reply, {f"{num(args.amount)} more opened": lambda rows: same(opened(rows), before + args.amount), "same total": lambda rows: same(total(rows), count)})


def set_(args):
    names, product = Names(), changeable(product_named(args.product))
    here = by_location(entries(product))
    if args.at:
        place = location_named(names, args.at)
    elif len(here) > 1:
        die(f"{product['name']} is in {', '.join(sorted(names.at(k) for k in here))}: ask which, then use --at")
    else:
        place = names.locations[next(iter(here))] if here and next(iter(here)) in names.locations else names.locations[int(product["location_id"])]
    key, before = int(place["id"]), here.get(int(place["id"]), 0)
    if same(args.amount, before):
        report(names, product, [], {})
    body = {"amount": abs(args.amount - before), "transaction_type": "inventory-correction", "location_id": key}
    if args.amount > before:
        reply = request(f"/stock/products/{product['id']}/add", {**body, **due_for(args, product, place)})
    else:
        reply = request(f"/stock/products/{product['id']}/consume", body)
    others = {k: v for k, v in here.items() if k != key}
    report(names, product, reply, {
        f"{num(args.amount)} in {place['name']}": lambda rows: same(by_location(rows).get(key, 0), args.amount),
        "other places unchanged": lambda rows: all(same(by_location(rows).get(k, 0), v) for k, v in others.items())})


def move(args):
    names, product = Names(), changeable(product_named(args.product))
    here = by_location(entries(product))
    if args.source:
        source = location_named(names, args.source)
    elif len(here) == 1 and next(iter(here)) in names.locations:
        source = names.locations[next(iter(here))]
    else:
        die(f"{product['name']} is in {', '.join(sorted(names.at(k) for k in here)) or 'no location'}: ask which, then use --from")
    target = location_named(names, args.to)
    a, b = int(source["id"]), int(target["id"])
    if a == b:
        die(f"that is already {target['name']}")
    reply = request(f"/stock/products/{product['id']}/transfer", {"amount": args.amount, "location_id_from": a, "location_id_to": b})
    report(names, product, reply, {
        f"{num(args.amount)} fewer in {source['name']}": lambda rows: same(by_location(rows).get(a, 0), here.get(a, 0) - args.amount),
        f"{num(args.amount)} more in {target['name']}": lambda rows: same(by_location(rows).get(b, 0), here.get(b, 0) + args.amount)})


def due(args):
    found = request(f"/stock/volatile?due_soon_days={args.days}")
    names, any_ = Names(), False
    for key, label in (("expired_products", "expired"), ("overdue_products", "overdue"), ("due_products", f"due within {args.days} days")):
        for r in found[key]:
            any_ = True
            print(f"{label}: {r['product']['name']}, first due {r['best_before_date']} ({names.qty(r['amount'], r['product'])} in all)")
    for r in found["missing_products"]:
        any_ = True
        print(f"below its minimum: {r['name']}, short {num(r['amount_missing'])}")
    if not any_:
        print(f"nothing is expired, overdue, due within {args.days} days or below its minimum")


def history(args):
    names, products = Names(), {int(p["id"]): p for p in objects("products")}
    wanted = int(product_named(args.product)["id"]) if args.product else None
    query = {"order": "id:desc", "limit": str(args.limit)}
    if wanted:
        query["query[]"] = f"product_id={wanted}"
    rows = request("/objects/stock_log?" + urllib.parse.urlencode(query))
    if not rows:
        print("no changes recorded")
    for r in rows:
        p = products.get(int(r["product_id"]))
        print(f"{r['row_created_timestamp']} | {r['transaction_type']} | {names.qty(r['amount'], p) if p else num(r['amount'])} | {p['name'] if p else 'deleted product'} | {names.at(r['location_id'])} | {'undone' if int(r['undone']) else 'undo ' + r['transaction_id']}")


def undo(args):
    if not re.fullmatch(r"[0-9a-zA-Z]+", args.transaction):
        die("that is not a transaction id. Use history to get one")
    bookings = request(f"/stock/transactions/{args.transaction}")
    if not bookings:
        die("Grocy has no such transaction. Use history to get one")
    request(f"/stock/transactions/{args.transaction}/undo", {})
    names, left = Names(), [b for b in request(f"/stock/transactions/{args.transaction}") if not int(b["undone"])]
    for product_id in dict.fromkeys(int(b["product_id"]) for b in bookings):
        product = request(f"/objects/products/{product_id}")
        print(describe(names, product, entries(product)))
    print("NOT confirmed: Grocy still lists it as not undone" if left else "undone (confirmed)")
    sys.exit(1 if left else 0)


def shopping_rows():
    return [r for r in objects("shopping_list") if int(r.get("shopping_list_id") or 1) == 1]


def show_shopping():
    names, products, rows = Names(), {int(p["id"]): p for p in objects("products")}, shopping_rows()
    for r in rows:
        p = products.get(int(r["product_id"] or 0))
        text = f"{p['name']}, {names.qty(r['amount'], p)}" if p else ""
        print(f"id:{r['id']} {' - '.join(x for x in (text, (r['note'] or '').strip()) if x)}{' (done)' if int(r.get('done') or 0) else ''}")
    if not rows:
        print("the shopping list is empty")
    return rows


def shop(args):
    if args.action == "list":
        show_shopping()
        return
    if args.action == "add":
        product = product_named(args.item)
        before = sum(float(r["amount"]) for r in shopping_rows() if int(r["product_id"] or 0) == int(product["id"]))
        request("/stock/shoppinglist/add-product", {"product_id": product["id"], "list_id": 1, "product_amount": args.amount})
        ok = same(sum(float(r["amount"]) for r in show_shopping() if int(r["product_id"] or 0) == int(product["id"])), before + args.amount)
    elif args.action == "note":
        new = int(request("/objects/shopping_list", {"note": args.item, "amount": args.amount, "shopping_list_id": 1})["created_object_id"])
        ok = any(int(r["id"]) == new for r in show_shopping())
    else:
        if not re.fullmatch(r"id:\d+", args.item):
            die("remove takes the id shop list shows, such as id:3")
        gone = int(args.item[3:])
        if gone not in [int(r["id"]) for r in shopping_rows()]:
            die(f"nothing on the shopping list has {args.item}")
        request(f"/objects/shopping_list/{gone}", method="DELETE")
        ok = all(int(r["id"]) != gone for r in show_shopping())
    print("confirmed" if ok else "NOT confirmed")
    sys.exit(0 if ok else 1)


def api(args):
    # The path is appended to the URL, so anything else could send the key to another host.
    if not args.path.startswith("/api/"):
        die("the path must start with /api/")
    try:
        body = None if args.json is None else json.loads(args.json)
    except ValueError as e:
        die(f"the body is not valid JSON: {e}")
    print(json.dumps(request(args.path[4:], body, args.method), indent=1))


def main():
    sys.stdout.reconfigure(errors="replace")  # Windows consoles can't print every product name
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    sub = parser.add_subparsers(dest="command", required=True)

    def command(name, run, help_, *arguments):
        p = sub.add_parser(name, help=help_)
        for flags, options in arguments:
            p.add_argument(*flags, **options)
        p.set_defaults(run=run)

    product = (("product",), {"help": "words from its name, or id:12"})
    count, due_arg = (("amount",), {"type": positive}), (("--due",), {"type": date, "help": "such as 2026-12-31 (default: the product's own, else never)"})
    at = (("--at",), {"help": "location name"})
    words = lambda nargs: (("words",), {"nargs": nargs})
    command("setup", setup, "check an API key, then store it (hidden prompt)", (("--url",), {"required": True}), (("--stdin",), {"action": "store_true"}))
    command("stock", stock, "what's in stock, how much and where", words("*"))
    command("find", find, "products matching every word, even with none in stock", words("+"))
    command("locations", locations, "list locations")
    command("units", units, "list units")
    command("new-location", new_location, "create a location", (("name",), {}), (("--freezer",), {"action": "store_true"}))
    command("new-product", new_product, "create a product", (("name",), {}), (("--unit",), {"required": True}), (("--at",), {"required": True, "help": "where it is kept"}),
            (("--due-days",), {"type": int, "default": -1, "help": "usual days until due (default: never)"}))
    command("add", add, "add to stock", product, count, at, due_arg)
    command("consume", consume, "use up (opened and first due first)", product, count, at, (("--spoiled",), {"action": "store_true"}))
    command("open", open_, "mark as opened", product, count)
    command("set", set_, "set the count in one place", product, (("amount",), {"type": amount}), at, due_arg)
    command("move", move, "move between locations", product, count, (("--from",), {"dest": "source"}), (("--to",), {"required": True}))
    command("due", due, "expired, overdue, due soon, below minimum", (("--days",), {"type": int, "default": 5}))
    command("history", history, "recent changes and their transaction ids", (("product",), {"nargs": "?"}), (("--limit",), {"type": int, "default": 10}))
    command("undo", undo, "undo a transaction", (("transaction",), {}))
    command("shop", shop, "shopping list", (("action",), {"choices": ["list", "add", "note", "remove"]}), (("item",), {"nargs": "?", "default": ""}), (("amount",), {"nargs": "?", "type": positive, "default": 1.0}))
    command("api", api, "call any endpoint", (("method",), {"choices": ["GET", "POST", "PUT", "DELETE"]}), (("path",), {}), (("json",), {"nargs": "?"}))
    args = parser.parse_args()
    try:
        args.run(args)
    except (EOFError, KeyboardInterrupt):
        die("cancelled")


if __name__ == "__main__":
    main()
