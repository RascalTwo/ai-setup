# Rewriting text

`root` below is the page-body element found in `SKILL.md` under "Deleting safely"; recipes run as page JS in one `browse execute` script, as `SKILL.md` describes.

## Replacing whole blocks: paste HTML

For rewriting a section — paragraphs, lists, headings, a table — typing is slow and autoformat
fights you. Dispatch a synthetic paste instead; the editor parses the HTML into real nodes:

```js
const paste = (html) => {
  const dt = new DataTransfer();
  dt.setData('text/html', html);
  dt.setData('text/plain', html.replace(/<[^>]+>/g, ''));
  root.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
};
// select top-level blocks a..b of root.children, then:
root.focus();
const r = document.createRange();
r.setStart(root.children[a], 0);
r.setEnd(root.children[b], root.children[b].childNodes.length);
getSelection().removeAllRanges(); getSelection().addRange(r);
document.dispatchEvent(new Event('selectionchange'));
await new Promise(x => setTimeout(x, 300));   // let the editor adopt the selection
paste('<p>…</p><h2>…</h2><ul><li><p>…</p></li></ul>');
```

What decides the result:

- **Without the `selectionchange` + short wait, the editor ignores your selection** and pastes at
  its own — in one session that replaced the page's intro paragraph instead of the target.
- **Pasting into a single selected paragraph keeps it a paragraph.** `<h2>` or a `<table>` pasted
  there arrives as plain text. Select a range spanning *whole* blocks, or start the paste in a
  block the new content can replace.
- **Strip newlines between tags** in the HTML string. Whitespace text nodes between blocks can
  flatten headings and tables into paragraphs.
- **Leading spaces and marks are dropped** from pasted fragments, and a fragment pasted inside
  `<em>` inherits the italics. Insert a lone space with a `text/plain`-only paste; fix a mark by
  selecting the text and pressing `Meta+i` / `Meta+b`.
- Map `root.children` before and after every paste; indices shift.

## Small in-place edits

Every recipe starts the same way: build a `Range`, add it to the selection, dispatch `selectionchange`, wait ~350ms, then act. Keep the range inside **one block**; never span lists, tasks or expands (see Gotchas, here and in `SKILL.md`).

| Edit | Recipe |
|---|---|
| Replace text | Range over the words in one text node, then a `text/plain`-only paste. Marks inside a `strong`/`em` are lost; reselect and press real `Meta+b` / `Meta+i`. |
| Delete an inline span (even across a link) | Range from the start offset in the first text node to the end of the last one, all in one block, then a real `Backspace` key. |
| Add a list item after one | Caret at the end of that `li`'s last text node, then paste `<ul><li><p></p></li><li><p>new</p></li></ul>` (match the list tag: `ol` for a numbered list). At the end of a list's last item this can join the **parent** list; check which list grew. |
| Add a paragraph after one | Caret at its end, paste `<p></p><p>new</p>`. |
| Add a decision item | Caret at the end of the last decision, real `Enter`, then paste `<span data-node-type="date" data-timestamp="<ms UTC midnight>"></span> — text` for a date chip. |
| Add table rows | Real `Tab` in the last cell adds a row; paste each cell's text, real `Tab` between cells. |

## Gotchas

- **After a paste, a "Paste actions" (Rovo) menu opens and captures `Enter`.** Press `Escape`
  first. `Enter` after a JS-placed caret was also unreliable; a real click to place the caret,
  then `Enter`, worked every time. Check the caret with `getSelection()` before pressing keys.
- **A collapsed expand hides its body from the selection:** `getSelection().toString()` is empty for text inside it. Open the expand first, and check `toString()` before acting.
- **`Meta+z` after a synthetic paste did not undo it.** Reload the edit URL to see the true saved
  draft before attempting any repair.
