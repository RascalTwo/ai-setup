---
name: grocy
description: "Answers and changes the household inventory in Grocy (\"Grossy\" in dictation): what's in stock, how much, where it is, add, consume, open, set the count, move, what's due soon, undo, and the shopping list."
compatibility: Needs python3 (stdlib only) and a reachable Grocy, with its URL and API key in ~/.config/grocy/.
rascaltwo-ai-setup:
  kind: skill
  state: false
  integrates:
    grocy: its REST API, with the URL and key in ~/.config/grocy/
  requires:
    commands: [python3]
---

# Grocy

Grocy holds food and consumables and where each one is. Everything goes through `python ~/.agents/ai-setup/skills/grocy/grocy.py` (this folder's `grocy.py`, stdlib only), which calls Grocy's REST API with the URL and key stored in `~/.config/grocy/`. Messages are dictated: "Grossy" is Grocy, and product names may be misheard.

## Two rules

1. **Read back before you report.** Every change prints what Grocy now holds and ends with `confirmed` or `NOT confirmed` (exit 1). Report the amount and place it printed, never what you asked for. On an error, or "may or may not have happened", run `history` and `find` before trying again.
2. **Several matches: ask which.** The script refuses and lists them; pass that choice back as `id:12`. The same goes for a product in several places (`set`, `move`) and for an unclear amount or unit. Never pick one yourself.

## Commands

| Asked | Run |
|---|---|
| What do we have / how much / where is it | `stock [words]` (in stock only), `find <words>` (also products with none) |
| Bought some | `add "<product>" <amount> [--at <location>] [--due YYYY-MM-DD]` |
| Used / threw out | `consume "<product>" <amount> [--at <location>] [--spoiled]` |
| Opened one | `open "<product>" <amount>` |
| There are N (a count) | `set "<product>" <amount> [--at <location>]` (that place only) |
| Moved it | `move "<product>" <amount> --to <location> [--from <location>]` |
| What's due soon, expired, running low | `due [--days N]` |
| Undo that | `undo <transaction>`: each change prints its id, `history [product]` lists them |
| Shopping list | `shop list`, `shop add "<product>" <amount>`, `shop note "<free text>"`, `shop remove id:3` |
| Something Grocy doesn't know | `locations`, `units`, then `new-location "<name>" [--freezer]`, `new-product "<name>" --unit <unit> --at <location> [--due-days N]` |
| Anything else | `api GET /api/…` (Grocy's page has the API list; in Git Bash set `MSYS_NO_PATHCONV=1`) |

- Say what's missing rather than inventing it. Creating a new product is fine when asked to add something Grocy doesn't know, but ask first if an existing one might be meant.
- With no `--due`, the product's own default applies, else "no due date". Never guess an expiry date. Barcode lookup (Open Food Facts) gives only a name and image, never a date.
- Amounts are in the product's stock unit, shown in every line. Convert only when the person gave the ratio.
- Undo works newest first: a change that later ones build on can't be undone until they are.
- Deleting products, locations or stock entries isn't a command. Ask first, then use `api DELETE`.

## Not set up, or the key was rejected

The script says which. The key has full rights: keep it out of chat, logs and command lines. Ask the person to make a new one on Grocy's page (wrench icon, Manage API keys) and run `grocy.py setup --url <their Grocy URL>` in their own terminal (PowerShell on Windows), which prompts for the key without showing it. Never print their Grocy login, wherever it is kept.
