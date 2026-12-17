# Targets inside web pages

Read this when the target is an element inside a web page (`--web LABEL`, `web:` in `overlay.track`, or a `--rect` measured from a page).

`--web LABEL` (or `web:` in `overlay.track`) searches only below the page's AXWebArea, so a toolbar button with the same label never wins. Chrome exposes page content to Accessibility only for some tabs (it did for one tab and not another in the same session, 2026-11; bigarrow found it needs `--force-renderer-accessibility` or VoiceOver). When it doesn't, the target comes back gone with that reason. Then measure the element with Claude in Chrome (`getBoundingClientRect()` in `javascript_tool`) and pass `--rect`, at 100% zoom:

```
--rect (screenX + r.x),(screenY + outerHeight - innerHeight + r.y),r.width,r.height
```

A rect rides on its window: when the window moves, the rect moves with it. A scroll inside the page does not move it; measure again.
