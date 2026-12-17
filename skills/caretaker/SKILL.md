---
name: caretaker
description: "Hands home lab work to the caretaker, the user's long-lived home lab assistant on the home PC, and reads its answer. Use when they say caretaker (\"care taker\"), \"tell the caretaker\", or for work on the NAS (TrueNAS, its apps, Home Assistant's setup), the cloud front server or the homelab repo's running services."
rascaltwo-ai-setup:
  kind: skill
  personal: true
  state: false
  integrates:
    basic-memory: the home PC's machine note (paths, hostnames, home lab)
    retinue: the caretaker member on the home PC
  requires:
    skills: [home-pc]
    commands: [ssh]
---

# caretaker

**First read the home PC's machine note in basic-memory (`bm_search` for "home PC machine reference"; section "For ai-setup's personal skills")**: the PC's paths and the home lab's machine names are kept there, out of this public skill.

The caretaker is a Claude Code session on the home PC that looks after the home lab, with its own memory of everything it has done there and the credentials to act. Treat it as a peer agent you talk to over a wire: brief it, let it work, relay what it says. Its design: `~/retinue/members/caretaker/README.md`.

## Talking to it

Everything goes through one script on the PC, over `ssh homepc`. The message travels on stdin, so write it to a file and redirect: no quoting to get wrong.

```sh
C='python <the caretaker script, from the machine note>'
ssh homepc "$C send" < message.txt   # opens it if none is running (about a minute), sends, prints its pane
ssh homepc "$C wait"                 # blocks until it finishes, then prints its last answer
ssh homepc "$C read"                 # its last answer, right now
```

- **Send a brief, not a command line.** Say what you want done or found out and why, and anything it can't know (what the user said, what you already tried). It knows the lab and its own history; you don't need to explain the NAS to it.
- **Wait the way you wait for any slow job.** Run `wait` in the background and carry on; a quick question takes a minute or two, a big job (updating every app) much longer. A follow-up is another `send`: it continues the same conversation.
- **Relay its answer as its answer.** It does what it's told without asking, except its own hard-to-undo ideas: when its answer is a question for the user, put that question to the user and send back their reply.

## When it fails

- `ssh homepc` hangs or the PC is offline: the `home-pc` skill's gotchas.
- `send` errors or `wait` says it's waiting on a prompt: its log is `~\.agents\state\caretaker\log.jsonl` on the PC, and the user can see the tab in herdr's `caretaker` workspace there.
