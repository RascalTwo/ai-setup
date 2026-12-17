# Stills

Set up once per take: `browse session new <name>`, then one `browse execute -s <name> --timeout-ms 60000` script that navigates, waits for the page to settle, captures and returns the temp path. Give every action its own `{ timeout: 5000 }`. Delete the session when done.

```js
await page.goto(url, { timeout: 30000, waitUntil: "load" });
await page.setViewportSize({ width: 1280, height: 800 });      // optional: a predictable frame
const vp   = files.path("viewport.png"); await page.screenshot({ path: vp });
const full = files.path("full.png");     await page.screenshot({ path: full, fullPage: true });
const el   = files.path("list.png");     await page.locator(".todo-list").screenshot({ path: el, timeout: 5000 });
return { vp, full, el };
```

`cp` each returned path into `~/.agents/state/browser/<task>/` right away: `files.path` is a temp folder and other output paths are refused. Give files descriptive, ordered names (`03-role-form.png`, not `shot.png`).

Quality bars, each measured on the user's Chrome:

- **Pixels are CSS pixels times the device pixel ratio.** A 1672×947 viewport at ratio 2 saved as 3344×1894. Check with `sips -g pixelWidth -g pixelHeight <file>` and downscale for the destination rather than shooting small.
- **`fullPage: true` on a page that already fits the viewport equals the viewport shot.** On a 7607 px page it saved 15214 px tall (3320 wide: scrollbar excluded).
- **`page.screenshot` renders the page, not the OS pointer**, so there is nothing to park.
- **`setViewportSize` takes effect in the user's tab** (it read back 1280×800). It resets when the session is deleted.
- **Crop anchored to the top-left**: `ffmpeg -y -i in.png -vf "crop=W:H:0:0" out.png`. `sips -c H W` crops from the centre and eats the header.
