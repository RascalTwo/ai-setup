# The user's own Chrome (their logins)

`daemon.py up --real-chrome` drives the user's running Chrome instead. Use it when the task needs
a site they are signed in to. It needs, from the user:

- **once:** `chrome://inspect/#remote-debugging` → tick "Allow remote debugging for this browser
  instance". Without it, the first call fails naming that page; ask them, never flip it yourself.
- **each `up`:** Chrome asks them to **Allow** the connection. Start the connection yourself in the
  background (`curl -s -m 90 localhost:8798/state`) and tell them to click Allow; it waits 60 s.

It works in a window of its own opened behind theirs, so they keep their focus; it raises that
window only if it gets minimized or covered (Chrome gives hidden pages no input). On `down` it
closes only its own window; Chrome keeps running. `cdp` is null in
this mode, so take the wheel with `/do`. Real accounts make the guardrails in `SKILL.md` matter more:
ask before anything irreversible, every time.
