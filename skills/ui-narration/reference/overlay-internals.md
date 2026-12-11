# Changing the overlay: load-bearing details

- **`realClick` resolves the element at the coordinates.** Dispatching a synthetic event on an element a framework re-rendered hits a detached node, so `realClick` finds the element with `elementFromPoint` instead, and React and friends see a click where a user would have made one.
- **Click via the full pointer-event sequence at `elementFromPoint`**, not a bare `el.click()`: component libraries nest the real interactive node inside the wrapper.
- **`typeInto()` takes the native value setter from the matching prototype.** An `HTMLInputElement` setter applied to a `<textarea>` is ignored silently and React snaps the text back on the next render, with no error anywhere.
- **Step tweens with `setTimeout(~16ms)`, never `requestAnimationFrame`.** rAF is throttled or paused in headless and background tabs, so an rAF tween silently stalls. And don't use a CSS transition: it lags behind what it's chasing, so the cursor and its ring drift apart.
- **Hide the highlight box *before* the click, with no fade**, or it ghosts onto the next page.
- **`drag()` rides the dragged element's live rect**, not the straight line between endpoints, because a rotate handle travels an arc and interpolation detaches the cursor from it. And aim along `handleCentre − elementCentre`: a handle named *"right edge"* is named in its element's **own frame**, so on a turned element it points down the screen and a screen-right drag resizes by exactly zero pixels.
