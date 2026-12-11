# Browser fallback

## Step 0 — Open a browse session

Use the `browser` skill's default, browse: the tab opens in the user's signed-in Chrome, in the background. `browse session new aws`, one script per step below with `{ timeout: 5000 }` on each action, and `browse session delete aws` when done (also on failure).

## Step 1 — Reach the portal, logged in

```bash
browse execute -s aws --timeout-ms 60000 '
await page.goto("<start URL>", { timeout: 20000, waitUntil: "domcontentloaded" });
await page.waitForTimeout(5000);
return { url: page.url(), title: await page.title() };'
```

- **Title `Accounts | AWS access portal`** (URL `…/start/#/`) → signed in, continue.
- **On the IdP** (`login.microsoftonline.com`, Okta, etc.) → this is an SSO redirect, not fresh credential entry, so completing it is in scope. `snapshot()` to see the page, then click the row for the user's account. If it asks for a **password**, call `handoff()` so the user signs in: the browser session expired. Never type a password.

## Step 2 — Expand the account, open the credentials modal

Account rows are collapsed by default and the expand chevron is a small target; clicking the account **name** is more reliable than the arrow. It reveals one row per role, each with an `Access keys` button.

```js
await page.getByText("<account name>", { exact: true }).first().click({ timeout: 5000 });
const row = page.getByRole("row", { name: /<RoleName>/ });
await row.getByRole("button", { name: "Access keys" }).click({ timeout: 5000 });
```

**Verify you opened the right account before copying anything.** The modal states the account name and ID:

```js
return await page.evaluate(() => {
  const dlgs = Array.from(document.querySelectorAll('[role="dialog"]'));
  for (const d of dlgs) {
    // Account names contain spaces ("Example Corp Dev"), so match anything up to
    // the "(<id>)" rather than a single non-space token — \S+? silently fails to
    // match every multi-word account and reports NO_CRED_DIALOG on a valid modal.
    const m = d.textContent.match(/Create access for the account\s+(.+?)\s*\((\d+)\)/);
    if (m) return `account=${m[1]} id=${m[2]}`;
  }
  return 'NO_CRED_DIALOG';
});
```

**`NO_CRED_DIALOG` means "no modal found", not "wrong account" — never treat it as a pass.** If you get it while a credentials modal is clearly open, the selector or the regex has drifted from the portal's markup; confirm the account visually from a screenshot before copying anything, and fix the snippet.

If that returns the wrong account, close and re-open the correct tile. The portal keeps several `[role="dialog"]` nodes in the DOM at all times (six on a fresh page), so a stale one can still match.

## Step 3 — Copy, don't read

Click the copy button for **Option 1: Set AWS environment variables** (`snapshot()` finds it, or `getByRole`). This puts the three `export` lines on the clipboard, so the secrets never enter the transcript.

Check the clipboard changed without printing it: `pbpaste | grep -c '^export AWS_ACCESS_KEY_ID='` prints `1`. A `0` means the background tab was refused clipboard access: call `handoff()` and have the user click the copy button.

Do **not** read the values out of the page with `page.evaluate` and paste them into a bash
command — that round-trips live credentials through chat. Return nothing from the click script.

## Step 4 — Write the dotenv, then verify

One bash block. Two non-obvious bugs are handled here; both are real, both bite:

```bash
set -e
PORTAL=<portal>; ACCOUNT=<account>; EXPECT=<account-id>   # from portals.md / wrapper skill
OUT="$HOME/.agents/state/aws-creds/${PORTAL}-${ACCOUNT}.env"

mkdir -p ~/.agents/state/aws-creds && chmod 700 ~/.agents/state/aws-creds
umask 077
# 1. The portal's code block is CRLF; a stray \r corrupts the Authorization
#    header and yields "Invalid header value".
# 2. The block has NO trailing newline, so appending AWS_REGION lands on the end
#    of AWS_SESSION_TOKEN and silently corrupts it -> InvalidClientTokenId.
#    The bare `echo` supplies the missing newline.
{ pbpaste | tr -d '\r' | sed -E 's/^export //; s/"//g'; echo; echo "AWS_REGION=us-east-1"; } > "$OUT"
chmod 600 "$OUT"

set -a; source "$OUT"; set +a
ACCT=$(aws sts get-caller-identity --query Account --output text)
[ "$ACCT" = "$EXPECT" ] || { echo "WRONG ACCOUNT: got $ACCT, expected $EXPECT"; exit 1; }
echo "ok: $ACCT -> $OUT (valid ~1 hour)"
```

On Linux, replace `pbpaste` with `xclip -o -selection clipboard` (or `wl-paste`).

If something looks wrong, inspect **lengths, never values**:

```bash
awk -F= 'NF{printf "%s len=%d\n", $1, length($0)-length($1)-1}' "$OUT"
# expect: AWS_ACCESS_KEY_ID len=20, AWS_SECRET_ACCESS_KEY len=40,
#         AWS_SESSION_TOKEN len~1000, AWS_REGION len=9
```

A session token ending in `-east-1` means bug #2 bit you.

## Step 5 — Hand off

Tell the caller to consume the env file as the Output contract in `SKILL.md` shows.

## Troubleshooting

| Symptom | Cause |
|---|---|
| `Invalid header value ... \r` | CRLF in the pasted block. `tr -d '\r'`. |
| `InvalidClientTokenId` right after writing | Missing trailing newline merged `AWS_REGION` into the session token. |
| `ExpiredToken` / `UnrecognizedClientException` later | ~1 hour TTL. Re-run this skill. |
| `get-caller-identity` returns a different account | Wrong tile, or a stale modal in the DOM. Verify with the Step 2 snippet. |
| Password prompt on the IdP | Session expired. User signs in manually; never type a password. |
| Can't find `Access keys` | Portal renamed elements. `snapshot()` and look for "access"/"key" buttons. Ask if ambiguous. |

## If the tab dies

If the tab dies or the portal shows signed-out, delete the browse session and restart from Step 1. Don't try to recover a dead session.
