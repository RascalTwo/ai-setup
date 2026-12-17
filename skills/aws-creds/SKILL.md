---
name: aws-creds
description: "Gets AWS credentials for any AWS account that has no org-specific AWS skill of its own (one that names the org takes precedence). Use when asked for AWS credentials or access, or when an aws CLI call fails with ExpiredToken, InvalidClientTokenId or Unable to locate credentials."
compatibility: Needs the AWS CLI (aws) and Chrome driven through the browser skill, for the IAM Identity Center sign-in.
rascaltwo-ai-setup:
  kind: skill
  state: true
  deletion-policy: delete
  integrates:
    aws: iam identity center portal
    chrome: browser automation
  requires:
    commands: [aws]
    skills: [browser]
    manual: [Chrome]
---

# AWS SSO credentials (any portal)

Fetches short-lived credentials from an IAM Identity Center portal and makes them
usable from the shell. Portal-agnostic: every portal-specific fact lives outside
this file, nothing is hardcoded here.

## Resolve the portal first

Portal facts — start URL, IdP, account IDs, cache prefix — come from one of two
places:

- **A per-org wrapper skill** invoked this one (e.g. a private `<org>-aws` skill
  that pins one portal and its accounts). If so, use the facts it handed you.
- **`portals.md`** in this directory, for portals registered directly here.

`portals.md` ships as a **template**. Keep real org data either in it (private
checkout) or in a dedicated wrapper skill — never commit real orgs to a public
copy of this skill.

Map what the user said — an org name, an account name, a bare "dev" — onto a
portal and an account. If the request is ambiguous, or names an account that
isn't listed, **ask**. Don't guess which AWS account to touch.

If the user names a portal you have no facts for, ask for its start URL, do the
run, then record it (in `portals.md` or the wrapper skill) so the next run is one
step shorter.

## Output contract

On success:

1. Credentials written to `~/.agents/state/aws-creds/<portal>-<account>.env`, mode `600`.
2. Print the **path**, the **account ID from `sts get-caller-identity`**, and the
   expiry (~1 hour). Never the secrets.
3. Callers consume it by sourcing:

```bash
set -a && source ~/.agents/state/aws-creds/<portal>-<account>.env && set +a && aws sts get-caller-identity
```

The Bash tool does not persist env between invocations, so either prefix every
`aws` call with that `source`, or put everything needing AWS in one bash block.

Print raw `export` lines only if the user explicitly asks for them.

**Profile path output** (below) differs: no file is written. Return the **profile
name** and the verified account ID; callers use `aws --profile <name> ...` or
`AWS_PROFILE=<name>`.

## Profile path — try this first

If `~/.aws/config` has an SSO profile for the account (and role) wanted, use it. The
CLI resolves credentials itself, so nothing is materialized into a file or the
transcript.

1. **Find the profile.** A wrapper skill hands you the profile name. Otherwise match
   `~/.aws/config` on the portal's `sso_session`/`sso_start_url` plus
   `sso_account_id` and `sso_role_name`. No match → the browser fallback below.
2. **Test it:** `aws sts get-caller-identity --profile <p> --query Account --output text`
   and compare to the expected account ID. Match → done.
3. **Token expired** (error mentions the SSO token / `aws sso login`): run
   `aws sso login --sso-session <session> --use-device-code --no-browser`
   in the background with output to a file (never pipe to `head`; it dies on SIGPIPE).
   It prints a URL and a code. Open the URL in a browse session (the `browser` skill) and
   check the page's code matches the printed one. An IdP redirect is fine to complete; a password prompt means stop
   and ask the user to sign in. Click **Confirm and continue**, then **Allow access**
   (the `botocore-client-<session>` grant). Re-run step 2.
4. **No profile, login fails, or something blocks the CLI path** → the browser fallback below.

Do not run `aws configure export-credentials`; it writes out the very credentials
this path exists to avoid.

## Browser fallback

When no profile matches, the login fails, or something blocks the CLI path, read `reference/browser-fallback.md` and follow it (Steps 0-5 plus its troubleshooting table, for when the written credentials misbehave), then return here to hand off per the Output contract.

## Safety

- Never paste credentials into chat unless the user explicitly asks.
- Never commit `~/.agents/state/aws-creds/*.env` or include them in diffs.
- Read-only by default. These creds often carry write permissions — do not run
  mutating `aws` commands unless the user asked for that specific change.
