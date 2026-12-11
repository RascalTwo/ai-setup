# Images and links

`root` below is the page-body element found in `SKILL.md` under "Deleting safely"; recipes run as page JS in one `browse execute` script, as `SKILL.md` describes.

## Inserting an image from disk

The editor has a hidden file input. Uploading to it inserts the media **at the caret**. browse's `setInputFiles` accepts only files under `files.dir`, so copy the image there first:

```sh
D=$(browse execute -s cf --json 'return files.dir' | jq -r .value); cp /abs/path/img.png "$D/img.png"
```

```js
// list the candidates first, then pick the one in the page editing area (check accept and ancestors)
const inputs = await page.evaluate(() => [...document.querySelectorAll('input[type=file]')].map((i, n) => ({ n, accept: i.accept, area: i.parentElement?.className })));
await page.locator('input[type=file]').nth(0).setInputFiles(files.path("img.png"), { timeout: 5000 });
```

So the pattern for "replace this placeholder with a screenshot" is:

1. clear the placeholder's contents with the `execCommand` recipe in `SKILL.md` under "Deleting safely" (caret is now in the
   empty node)
2. `setInputFiles` on that input

Allow ~5s per image before the next edit; the media node renders asynchronously.

Produce the image first with the **browser-capture** skill — and if the page shows real
identifiers, its `references/sanitized-screenshots.md`.

### Replacing many placeholders in one pass

Work **bottom-up** so earlier positions do not shift, and re-query each time rather than
caching a list:

```js
const ps = Array.from(root.querySelectorAll('p'))
  .filter(e => e.textContent.includes('SCREENSHOT'));
const el = ps[ps.length - 1];   // always the last remaining
```

One `browse execute` script can loop `delete last → setInputFiles → waitForTimeout(5000)`, one pass per placeholder. Return the remaining count from the JS so you can see the countdown in the output.

## Turning a URL into an inline page link

Typing a Confluence URL + space produces a link that displays the **raw URL**. To show the page
title instead:

1. click the link (`page.locator('a[href*="<page-id>"]').click({ timeout: 5000 })`)
2. click the floating toolbar's **`URL`** button (`page.getByRole('button', { name: 'URL' })`; read `snapshot()` if the name differs)
3. choose **`Inline`**

`Card` and `Embed` are the other options; `Inline` is what matches ordinary in-page links.
