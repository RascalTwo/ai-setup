# Wanted sooner? Drive the scheduler

**There is no lock file.** Concurrency 1 comes from the two schedulers, and each only declines to
start a second copy of a job *it* started. A sweep you launch yourself is invisible to it, so the
next trigger starts a second one alongside yours: two GPU jobs, two processes committing into one
git repo (they collide on `index.lock`, `commit()` raises, and the repo can be left mid-merge —
which stops the daemon entirely), and two writers racing on `.steno-state.json`.

So to make a sweep happen now, ask the scheduler. **Both are no-ops when a sweep is already
running, which is what makes them safe:**

```sh
launchctl kickstart gui/$(id -u)/com.steno.sweep            # Mac. No -k: that kills a running sweep.
ssh homepc 'powershell -NoProfile -c "Start-ScheduledTask -TaskName steno-sweep"'   # PC
```

The PC side goes through the `home-pc` skill's SSH host (`cmd.exe` shell; the PC may be asleep).

**This does not choose a file** — it only starts a pass sooner. Order comes from the machine's
config: both machines are `"order": "newest"`.

**One sweep drains the entire backlog**, so a trigger is how a pass *starts*, not how often work
is reconsidered — and **a running sweep will not notice a config or code change**, because
`discover()` has already been called. Changing the order or the language takes effect on the next
sweep, which on a large backlog may be days away. To apply it now, stop the job and start it
again (`Stop-ScheduledTask` / `launchctl bootout`), accepting that the in-flight file loses its
GPU time and gets retried.

**If a file is genuinely urgent and deep in the queue**, the honest options are:

1. **Copy it to the machine with no backlog** and let that one's daemon take it. The Mac sweeps
   every 60 s. Use `scp -p` — without `-p` the mtime becomes the copy time, and that is the key
   both `steno recent` and newest-first ordering sort on.
2. **Bypass steno** with `transcribe-media` for a one-off. You get a text file, not a record, and
   steno will still transcribe it later. Only GPU contention, no corruption risk.
