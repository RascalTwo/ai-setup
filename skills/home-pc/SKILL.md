---
name: home-pc
description: "Runs commands on, inspects, or transfers files to/from the user's home Windows desktop over Tailscale SSH. Use for \"on my PC\", \"my home PC\", \"my desktop\", \"my gaming PC\", \"the Windows box\", \"homepc\" (\"home peace\"), anything needing that machine's files or GPU, or when `ssh homepc` fails."
compatibility: Needs ssh, scp and Tailscale, with the home PC on the same tailnet.
rascaltwo-ai-setup:
  kind: skill
  personal: true
  state: false
  integrates:
    basic-memory: the home PC's machine note (paths, hostnames, home lab)
    tailscale: the tailnet both machines are on
  requires:
    commands: [ssh, scp, tailscale]
---

# Home PC (Windows) over Tailscale

**First read the home PC's machine note in basic-memory (`bm_search` for "home PC machine reference"; section "For ai-setup's personal skills")**: this machine's facts (SSH alias, tailnet name and IP, Windows user, home dir, OS, shell, drives). They're kept out of this public skill. If there's no such note, ask for the alias and user rather than guessing. The connection already works, so don't re-derive it.

## The one command

```sh
ssh <alias> '<command>'
```

The alias is in `~/.ssh/config`, using key auth with no prompt. It works from any network because it goes over Tailscale, not the home LAN.

## Running commands: the shell trap

Windows OpenSSH's default shell is `cmd.exe`, **not** a POSIX shell:

```sh
ssh <alias> 'echo hi; hostname'     # WRONG: cmd prints "hi; hostname" literally
ssh <alias> 'echo hi && hostname'   # right: cmd chains with &&
```

For anything beyond one trivial command, go through PowerShell (5.1 on stock Windows, not 7):

```sh
ssh <alias> 'powershell -NoProfile -c "Get-ChildItem $env:USERPROFILE -Name"'
```

Use outer single quotes for the Mac shell and inner double quotes for PowerShell. If a command needs more than that, write a `.ps1` or a file locally, `scp` it over and run it. Don't fight three levels of nested quoting.

## Moving files

```sh
scp ./local.txt <alias>:'C:/Users/<user>/Desktop/'   # forward slashes work
scp <alias>:'C:/Users/<user>/thing.log' ./
```

## Gotchas

- **A sleeping or powered-off PC is simply unreachable.** Check `tailscale status` first. If the node shows `offline`, the machine is off, so say so and stop rather than debugging SSH.
- **`;` is not a command separator in `cmd.exe`.** This is the most common way a command silently "succeeds" while doing nothing.
- **No outbound auth from the SSH session.** A key-authenticated Windows SSH session carries no user credentials, so it can't reach network shares, mapped drives, or anything needing the user's identity. Local disk is fine. This is how Windows OpenSSH is designed, not a misconfiguration.
- **`ssh` hangs:** this is almost always Tailscale, not SSH. Check `tailscale status` before touching the ssh config.
- **An admin user's session is already elevated.** `IsInRole(Administrator)` returns `True` over SSH, so admin operations work with no UAC step, and destructive commands succeed too.
- **Background jobs die when the SSH call returns.** Windows OpenSSH kills every process started in the session when it closes, and WSL shuts its VM down once nothing holds it. For anything that must outlive one call, use a Scheduled Task (`schtasks /create /tn X /tr "..." /sc once /st 00:00 /ru <user> /f`, then `schtasks /run /tn X`; a WSL job runs as `wsl -e bash job.sh` in the foreground inside the task). Log to a file, and confirm progress by checking the file grows between two checks.
- **Nested quoting breaks.** PowerShell `-Command` strings containing `:` or JSON quotes come through `ssh` mangled. Write the content to a local file and `scp` it over instead.

## Mac side: MagicDNS needs a resolver file

MagicDNS names resolve on a Mac only through a **hand-placed** file, `/etc/resolver/<tailnet>.ts.net`, containing `nameserver 100.100.100.100`. `tailscaled` doesn't create it (it writes only a search-domain file), so `.ts.net` names fail silently without it. Recreating it needs `sudo` in a real terminal:

```sh
sudo sh -c 'printf "nameserver 100.100.100.100\n" > /etc/resolver/<tailnet>.ts.net'
sudo dscacheutil -flushcache && sudo killall -HUP mDNSResponder
```

Putting the PC's tailnet IP in `~/.ssh/config` instead also works permanently and needs no DNS.
