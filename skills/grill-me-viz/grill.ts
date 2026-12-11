// grill.ts — pick and Send buttons for a grill-me-viz page. A classic script: the page loads it
// last as <script src="grill.js"> (the viz server strips the types; fallback mode pastes the
// generated grill.js, from `npm run sync:kit` in the viz skill).
//
// Answers go through the viz feedback widget (viz kit feedback.js, ADR 0021), which the viz
// server injects on every live page: every pick and every Send is one line in
// <viz>/.viz-data/feedback.jsonl, beside what the user said or typed. Markup contract (SKILL.md):
//   <section class="round" data-round="2"> … </section>
//   <div class="q"><h3>…</h3> … <button data-pick="Q3:B">…</button> … </div>
//   <button data-send="2">Send round 2</button>
//   <svg><g data-layer="B">…</g></svg>  inside a .q: only the hovered (else picked, else recommended) option's layer shows
//   <section class="sofar"><figure class="frame" data-label="after round 1">…</figure>…</section>  stepped, newest shown
// Grill cards (not spec mode's .q.ex) also get "Explain it simpler" (logs Qn:simpler) and an
// Other box (logs Qn:other:<text>), and each unsent round a tally of what is still open.
// Picks restore from the widget's log on load, so they survive hot reloads (and, with no
// server, closing the tab). A round's Send and the
// widget's Send are the same action: either one waits for speech still being transcribed.

/** What this page uses of the viz feedback widget (kit feedback.ts declares the whole of it). */
type Feedback = {
  log(e: { type: string; [k: string]: unknown }): Promise<void>;
  send(extra?: { round?: number }): Promise<void>;
  ready: Promise<LogEntry[]>;
};
// oxlint-disable-next-line typescript/no-unsafe-type-assertion -- the kit's feedback.ts declares window.vizFeedback in full; this page types only the part it uses
const feedback = (): Feedback | undefined => (window as { vizFeedback?: Feedback }).vizFeedback;
declare global {
  interface Window {
    grill?: {
      log: (entry: { type: string; [k: string]: unknown }) => Promise<void>;
      check: () => { issue: string; text: string }[];
    };
    /** A page can say a logged pick no longer stands (spec mode: the agent answered it), so restore skips it. */
    grillSkip?: (entry: LogEntry, all: LogEntry[]) => boolean;
  }
}
// A type-only export: it makes this file a module for the type checker and Oxlint, and is erased, so the page still loads it as a classic script.
export type IconKind = "attention" | "yours" | "waiting";
declare global {
  interface WindowEventMap {
    "viz-feedback:sent": CustomEvent<{ round?: number }>;
  }
}
type LogEntry = { type: string; at?: string; q?: string; opt?: string; round?: number | null };

type Finding = { issue: string; text: string };
const finding = (issue: string, el: Element): Finding => ({
  issue,
  text: (el.textContent ?? "").trim().slice(0, 40),
});
const rgb = (c: string): number[] => (c.match(/[\d.]+/gu) ?? []).map(Number);
const W = [0.2126, 0.7152, 0.0722];
const lum = (c: number[]): number => {
  let t = 0;
  for (const [i, w] of W.entries()) {
    const v = (c[i] ?? 0) / 255;
    t += w * (v <= 0.039_28 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  }
  return t;
};
// shortcut: takes the nearest non-transparent background as opaque; a translucent tint over an image can pass wrongly.
const bgOf = (el: Element): number[] => {
  for (let e: Element | null = el; e; e = e.parentElement) {
    const c = rgb(getComputedStyle(e).backgroundColor);
    if (c.length >= 3 && (c[3] ?? 1) > 0) return c;
  }
  return [255, 255, 255];
};
const contrast = (a: number[], b: number[]): number => {
  const [hi = 0, lo = 0] = [lum(a), lum(b)].toSorted((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};
/** What is wrong with one element that owns text: too small, spilling out, too faint. */
const textFindings = (el: Element): Finding[] => {
  const cs = getComputedStyle(el);
  const svg = el instanceof SVGElement;
  // oxlint-disable-next-line unicorn/prefer-number-coercion -- parseFloat on purpose: "12px" must read as 12, where Number() gives NaN
  const h = svg ? el.getBoundingClientRect().height : Number.parseFloat(cs.fontSize);
  const fg = rgb(svg ? cs.fill : cs.color);
  const out: Finding[] = [];
  if (h && h < 11) out.push(finding(`text ${+h.toFixed(1)}px tall, under 11`, el));
  if (
    !svg &&
    cs.display !== "inline" &&
    el.scrollWidth > el.clientWidth + 1 &&
    !/auto|scroll/u.test(cs.overflowX)
  )
    out.push(finding("text overflows its box", el));
  if (fg.length >= 3 && (fg[3] ?? 1) > 0.5 && contrast(fg, bgOf(el)) < 4.5)
    out.push(finding("contrast under 4.5:1", el));
  return out;
};
const meets = (a: DOMRect, b: DOMRect): boolean =>
  a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
/** SVG labels that stick out of their picture or sit on each other. */
const svgFindings = (svgEl: SVGSVGElement): Finding[] => {
  const box = svgEl.getBoundingClientRect();
  const texts = [...svgEl.querySelectorAll("text")].filter((t) => t.getClientRects().length > 0);
  const rects = texts.map((t) => t.getBoundingClientRect());
  const out: Finding[] = [];
  texts.forEach((t, i) => {
    const a = rects[i] ?? t.getBoundingClientRect();
    if (
      a.left < box.left - 1 ||
      a.right > box.right + 1 ||
      a.top < box.top - 1 ||
      a.bottom > box.bottom + 1
    )
      out.push(finding("label clipped by its picture", t));
    texts.slice(i + 1).forEach((u, k) => {
      const b = rects[i + 1 + k];
      if (b && meets(a, b))
        out.push(finding(`overlaps "${(u.textContent ?? "").slice(0, 20)}"`, t));
    });
  });
  return out;
};
/**
 * Readability check for the agent, run before a round is handed over; it must return [].
 * Newest round: text under 11 px, text spilling out of its box, overlapping or clipped SVG
 * labels, contrast under 4.5:1, a question with no number (so no Explain-simpler / Other).
 * Whole page: a question swallowed by another one's fold.
 */
const check = (): Finding[] => {
  const round = [...document.querySelectorAll("[data-round]")].pop();
  const owners = [
    ...(round?.querySelectorAll(
      "text, tspan, p, span, div, li, td, label, button, a, b, i, code",
    ) ?? []),
  ].filter(
    (el) =>
      [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent?.trim()) &&
      !el.closest(".original, [hidden]") &&
      el.getClientRects().length > 0,
  );
  return [
    ...owners.flatMap(textFindings),
    ...[...(round?.querySelectorAll("svg") ?? [])].flatMap(svgFindings),
    // an open card whose number couldn't be found has no Explain-simpler / Other row
    ...[...(round?.querySelectorAll<HTMLElement>(".q:not(.ex):not(.original .q)") ?? [])]
      .filter((q) => q.querySelector(".opts") && !q.querySelector(".more-opts"))
      .map((q) => finding("question has no number (start its <h3> with Q<n>), so no Explain-simpler / Other", q.querySelector("h3") ?? q)),
    ...[...document.querySelectorAll(".original")].flatMap((o) =>
      [...o.querySelectorAll(".q")]
        .slice(1)
        .map((q) => finding("question hidden inside another's fold", q.querySelector("h3") ?? q)),
    ),
  ];
};

// Beside each unsent round's Send: how many are answered, with a jump to each still open.
const tally = (): void => {
  document.querySelectorAll<HTMLButtonElement>("[data-send]").forEach((sb) => {
    const round = sb.closest("[data-round]");
    let t = sb.parentElement?.querySelector<HTMLElement>(".tally");
    if (!round || sb.disabled) return t?.remove();
    const cards = [...round.querySelectorAll<HTMLElement>(".q:not(.original .q)")];
    const open = cards.filter((c) => !c.querySelector("[data-pick].picked"));
    if (t === null || t === undefined)
      sb.after((t = Object.assign(document.createElement("span"), { className: "tally" })));
    t.innerHTML =
      `<b>${cards.length - open.length} / ${cards.length}</b> answered` +
      (open.length > 0 ? ` · still open: ` : "");
    for (const c of open) {
      const go = Object.assign(document.createElement("button"), {
        type: "button",
        className: "goto",
        textContent: c.querySelector("h3 .n")?.textContent?.trim() ?? "?",
      });
      go.addEventListener("click", () => {
        c.classList.remove("collapsed");
        c.scrollIntoView({ block: "start", behavior: "smooth" });
      });
      t.append(go, " ");
    }
  });
};

/**
 * Every card's number lives in `h3 .n`: the tally, the feedback anchors and the extra answers
 * all read it there. A heading written as plain "Q3 · Title" (or with no number, as long as its
 * picks say data-pick="Q3:…") gets the tag added here, so no page loses its extras over markup.
 */
const tagNumbers = (): void => {
  document.querySelectorAll<HTMLElement>(".q").forEach((card) => {
    const h3 = card.querySelector("h3");
    if (!h3 || h3.querySelector(".n")) return;
    const lead = h3.firstChild?.nodeType === 3 ? h3.firstChild : null;
    const m = /^\s*(Q\d+)\b\s*[·:.\-–—]?\s*/u.exec(lead?.textContent ?? "");
    const n = m?.[1] ?? card.querySelector<HTMLElement>("[data-pick]")?.dataset["pick"]?.split(":")[0];
    if (!n) return;
    if (m && lead) lead.textContent = (lead.textContent ?? "").slice(m[0].length);
    h3.prepend(Object.assign(document.createElement("span"), { className: "n", textContent: n }), " ");
  });
};

/** Grill cards get two more answers: "Explain it simpler" and a typed Other. */
const addMoreOpts = (): void => {
  document.querySelectorAll<HTMLElement>(".q:not(.ex):not(.original .q)").forEach((card) => {
    const n = card.querySelector("h3 .n")?.textContent?.trim();
    const opts = card.querySelector(".opts");
    if (!n || !opts || card.querySelector(".more-opts")) return;
    const more = Object.assign(document.createElement("div"), { className: "more-opts" });
    more.innerHTML =
      `<button type="button" data-pick="${n}:simpler" data-label="${n}: explain it simpler"><span class="opt-label"><span class="k">?</span><span>Explain it simpler</span></span></button>` +
      `<input type="text" placeholder="Other: type your own answer, Enter to use it" aria-label="Other answer for ${n}">` +
      `<button type="button" data-pick="${n}:other" data-label="${n}: other answer"><span class="opt-label"><span class="k">✎</span><span class="t">Use this</span></span></button>`;
    opts.after(more);
  });
  document.addEventListener("keydown", (e) => {
    const input = e.target instanceof HTMLInputElement ? e.target.closest(".more-opts") : null;
    if (input && e.key === "Enter")
      input.querySelector<HTMLElement>('[data-pick$=":other"]')?.click();
  });
};

/** A picture drawn in layers shows only the hovered option's part, else the picked, else the recommended. */
const showLayer = (card: Element | null, opt?: string): void => {
  if (!card) return;
  const layers = [...card.querySelectorAll<HTMLElement | SVGElement>("[data-layer]")];
  const letter = (sel: string) =>
    card.querySelector<HTMLElement>(sel)?.dataset["pick"]?.split(":")[1];
  // Other / Explain it simpler have no layer, so they fall through to the recommendation's.
  const want = [opt, letter("[data-pick].picked"), letter("[data-pick][data-rec]")].find((w) =>
    layers.some((l) => l.dataset["layer"] === w),
  );
  if (want === undefined) return;
  layers.forEach((l) => {
    l.style.display = l.dataset["layer"] === want ? "" : "none";
  });
};
const initLayers = (): void => {
  document.querySelectorAll(".q").forEach((c) => showLayer(c));
  document.addEventListener("mouseover", (e) => {
    const b = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-pick]") : null;
    if (b) showLayer(b.closest(".q"), (b.dataset["pick"] ?? "").split(":")[1]);
  });
  document.addEventListener("mouseout", (e) => {
    const b = e.target instanceof Element ? e.target.closest<HTMLElement>("[data-pick]") : null;
    if (b) showLayer(b.closest(".q"));
  });
};

/** The design so far: one frame per round, newest shown, stepped back with ◀ ▶. */
const initSofar = (): void => {
  document.querySelectorAll(".sofar").forEach((sec) => {
    const frames = [...sec.querySelectorAll<HTMLElement>(".frame")];
    if (frames.length === 0) return;
    let at = frames.length - 1;
    const bar = Object.assign(document.createElement("div"), { className: "sofar-bar" });
    const prev = Object.assign(document.createElement("button"), {
      type: "button",
      textContent: "◀",
      ariaLabel: "Earlier",
    });
    const next = Object.assign(document.createElement("button"), {
      type: "button",
      textContent: "▶",
      ariaLabel: "Later",
    });
    const label = document.createElement("span");
    bar.append(prev, label, next);
    const show = () => {
      frames.forEach((f, i) => {
        f.hidden = i !== at;
      });
      label.textContent = `${frames[at]?.dataset["label"] ?? ""} · ${at + 1} / ${frames.length}`;
      prev.disabled = at === 0;
      next.disabled = at === frames.length - 1;
    };
    prev.addEventListener("click", () => {
      at = Math.max(0, at - 1);
      show();
    });
    next.addEventListener("click", () => {
      at = Math.min(frames.length - 1, at + 1);
      show();
    });
    frames[0]?.before(bar);
    show();
  });
};

const initGrill = (): void => {
  tagNumbers();
  // Newest round at the bottom: jump to it once, the first time it appears, so
  // hot reloads of the same round keep the reader's scroll position.
  const rounds = document.querySelectorAll<HTMLElement>("[data-round]");
  const newest = [...rounds].at(-1);
  const seenKey = `grill-seen:${location.pathname}`;
  if (newest && sessionStorage.getItem(seenKey) !== newest.dataset["round"]) {
    sessionStorage.setItem(seenKey, newest.dataset["round"] ?? "");
    newest.scrollIntoView({ block: "start" });
    if (document.hidden || !document.hasFocus()) queueMicrotask(() => callForAttention());
  }

  // The favicon says whose turn it is: orange "?" = a round you haven't looked at,
  // blue = your turn, grey "…" = sent, Claude's turn. The title carries the same cue.
  const ICONS: Record<IconKind, [string, string]> = {
    attention: ["#ff8c1a", "?"],
    yours: ["#58a6ff", "✎"],
    waiting: ["#6e7681", "…"],
  };
  const baseTitle = document.title;
  function setIcon(kind: IconKind): void {
    const [fill, glyph] = ICONS[kind];
    let link = document.querySelector<HTMLLinkElement>("link[rel~='icon']");
    if (!link) {
      link = Object.assign(document.createElement("link"), { rel: "icon" });
      document.head.append(link);
    }
    link.href =
      "data:image/svg+xml," +
      encodeURIComponent(
        `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 32 32'><circle cx='16' cy='16' r='15' fill='${fill}'/><text x='16' y='23' font-size='20' font-weight='900' text-anchor='middle' fill='white' font-family='sans-serif'>${glyph}</text></svg>`,
      );
    document.title =
      (kind === "attention" ? "● Your turn · " : kind === "waiting" ? "… " : "") + baseTitle;
  }
  function callForAttention(): void {
    setIcon("attention");
    const seen = () => {
      if (document.hidden) return;
      setIcon("yours");
      removeEventListener("focus", seen);
      document.removeEventListener("visibilitychange", seen);
    };
    addEventListener("focus", seen);
    document.addEventListener("visibilitychange", seen);
  }
  const lastSend = [...document.querySelectorAll<HTMLButtonElement>("[data-send]")].pop();
  if (!document.title.startsWith("● ")) setIcon(lastSend?.disabled ? "waiting" : "yours");

  // A page that opted out of the widget (or fallback mode, with no kit) has nowhere to save:
  // the buttons still work visually but save nothing.
  const log = async (entry: { type: string; [k: string]: unknown }): Promise<void> => {
    await feedback()?.log(entry);
  };
  window.grill = { log, check };

  // Each question card is a feedback anchor, so a line said over it is tagged "Q3".
  document.querySelectorAll<HTMLElement>(".q:not(.original .q)").forEach((card) => {
    const n = card.querySelector("h3 .n")?.textContent?.trim();
    if (n && !card.dataset["vizId"]) card.dataset["vizId"] = n;
  });

  // Mark the pick among its siblings and fold its question down to "header → answer".
  const mark = (btn: HTMLElement): HTMLElement | undefined => {
    const q = (btn.dataset["pick"] ?? "").split(":")[0];
    document.querySelectorAll(`[data-pick^="${q}:"]`).forEach((b) => {
      b.classList.toggle("picked", b === btn);
    });
    const card = btn.closest<HTMLElement>(".q");
    if (!card) return undefined;
    let ans = card.querySelector<HTMLElement>("h3 .answer");
    if (!ans)
      card
        .querySelector("h3")
        ?.append((ans = Object.assign(document.createElement("span"), { className: "answer" })));
    if (ans) {
      // "Record, transcribe on Send  [A]": text, then the letter as a right-edge badge.
      const label = btn.querySelector(".opt-label");
      const letter =
        label?.querySelector(".k")?.textContent?.trim() ??
        (btn.dataset["pick"] ?? "").split(":")[1] ??
        "";
      const text = label
        ? [...label.childNodes]
            .filter((n) => !(n instanceof Element && n.classList.contains("k")))
            .map((n) => n.textContent)
            .join("")
            .trim()
        : "";
      const span = (cls: string, txt: string) =>
        Object.assign(document.createElement("span"), { className: cls, textContent: txt });
      ans.replaceChildren(span("t", text), span("k", letter));
    }
    showLayer(card);
    tally();
    return card;
  };
  addMoreOpts();
  initLayers();
  initSofar();
  // Wrap everything after the header in .body > div once, so the fold can animate its height.
  document.querySelectorAll(".q:not(.original .q)").forEach((card) => {
    const rest = [...card.children].filter((el) => el.tagName !== "H3");
    const body = Object.assign(document.createElement("div"), { className: "body" });
    const inner = document.createElement("div");
    inner.append(...rest);
    body.append(inner);
    card.append(body);
  });
  const fold = (card: HTMLElement | null | undefined, delay: number) =>
    card && setTimeout(() => card.classList.add("collapsed"), delay);

  // oxlint-disable-next-line typescript/no-misused-promises, typescript/strict-void-return -- event handlers cannot be awaited; a rejection surfaces as an unhandled rejection, as it always did
  document.addEventListener("click", async (e) => {
    const target = e.target instanceof Element ? e.target : null;
    if (!target || e.altKey) return; // Alt-click belongs to the feedback widget
    if (target.closest(".original")) return; // an archived question: look, don't answer
    const folded = target.closest(".q.collapsed");
    if (folded) {
      folded.classList.remove("collapsed");
      return;
    }
    const pick = target.closest<HTMLElement>("[data-pick]");
    const send = target.closest<HTMLElement>("[data-send]");
    if (pick) {
      let [q, opt] = (pick.dataset["pick"] ?? "").split(":");
      if (opt === "other") {
        const input = pick.parentElement?.querySelector("input");
        const text = input?.value.trim();
        if (!text) return input?.focus();
        setOther(pick, text);
        opt = `other:${text}`;
      } else if (pick.classList.contains("picked")) {
        fold(pick.closest<HTMLElement>(".q"), 0); // same answer again: just fold
        return;
      }
      fold(mark(pick), 450); // a beat to see the highlight before it folds
      await log({
        type: "pick",
        q,
        opt,
        round: +(pick.closest<HTMLElement>("[data-round]")?.dataset["round"] ?? "") || null,
      });
    } else if (send) {
      await feedback()?.send({ round: +(send.dataset["send"] ?? "") });
    }
  });

  // However the round was sent (its button or the widget's), show it as sent.
  const markSent = (round: number | null | undefined): void => {
    const sb = document.querySelector<HTMLButtonElement>(`[data-send="${round}"]`);
    if (sb) {
      sb.disabled = true;
      sb.textContent = "Sent ✓";
    }
    if (sb && sb === lastSend && !document.title.startsWith("● ")) setIcon("waiting");
    tally();
  };
  window.addEventListener("viz-feedback:sent", (e) => {
    markSent(e.detail.round);
  });

  const setOther = (btn: HTMLElement, text: string): void => {
    const input = btn.parentElement?.querySelector("input");
    if (input) input.value = text;
    const t = btn.querySelector(".opt-label .t");
    if (t) t.textContent = `Other: ${text}`;
  };

  // Restore: replay picks oldest-first so the latest per question ends up marked,
  // and show already-sent rounds as sent. The widget holds the log wherever it keeps it
  // (the viz server live, the browser in a build); it may start before or after this script.
  const restore = (all: LogEntry[]): void => {
    for (const e of all) {
      if (window.grillSkip?.(e, all)) continue;
      const other = e.opt?.startsWith("other:") ? e.opt.slice(6) : undefined;
      const btn =
        e.type === "pick" &&
        document.querySelector<HTMLElement>(
          `[data-pick="${e.q}:${other === undefined ? e.opt : "other"}"]`,
        );
      if (btn) {
        if (other !== undefined) setOther(btn, other);
        if (btn.closest(".original")) mark(btn);
        else fold(mark(btn), 0);
      }
      if (e.type === "send") markSent(e.round);
    }
  };
  const whenReady = (): void => {
    feedback()
      ?.ready.then(restore)
      .catch((e: unknown) => {
        console.warn("grill:", e);
      });
  };
  tally();
  if (feedback()) whenReady();
  else addEventListener("viz-feedback:ready", whenReady, { once: true });
};
// A page that renders its cards after load (spec mode: <body data-grill-late>) starts this with a
// "grill:start" event once they exist.
addEventListener(
  Object.hasOwn(document.body.dataset, "grillLate") ? "grill:start" : "DOMContentLoaded",
  initGrill,
  { once: true },
);
