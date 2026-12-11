// app.ts — draws the effort from api/map every few seconds, and loads the questions under it.
import { $$, esc, need } from "@viz/kit";
import { api } from "@viz/kit/api.js";
import { Marked } from "https://esm.sh/marked@12";
import type { MapView, Routes, Ticket } from "./contract.js";
import { clock, dur, finish, range } from "./eta.js";
import { BAR, layout, NODE, runningLabel, type Layout, type Placed } from "./layout.js";

const { get } = api<Routes>();
const POLL = 4000;
// Send closes a viz tab; this one stays, because the next questions land here.
window.close = () => {
  need("#questions").dataset["sent"] = "";
};

const STATE = { done: "done", now: "in progress", ready: "ready to start", blocked: "blocked" };
const turn = (t: Ticket): string =>
  t.state === "done"
    ? "done"
    : t.state === "now"
      ? t.who === "you"
        ? "your turn"
        : "agent's turn"
      : `needs ${t.who === "you" ? "you" : "an agent"}`;
const spent = (t: Ticket): number => t.segments.reduce((m, s) => m + s.end - s.start, 0) / 60_000;
const button = (id: string, label: string, cls: string, inner: string): string =>
  `<g class="${cls}" data-k="${esc(id)}" data-viz-id="ticket-${esc(id)}" data-label="${esc(label)}" role="button" tabindex="0" aria-label="${esc(label)}"><title>${esc(label)}</title>${inner}</g>`;

// ---- ETA -------------------------------------------------------------------
function drawEta(v: MapView): void {
  const count = (f: (t: Ticket) => boolean): Ticket[] => v.tickets.filter(f);
  const parts: [string, string, number][] = [
    ["done", "done", v.eta.done],
    ["live", "in progress", v.eta.running],
    [
      "you",
      "need you",
      count((t) => t.who === "you" && (t.state === "ready" || t.state === "blocked")).length,
    ],
    [
      "agent",
      "need an agent",
      count((t) => t.who === "agent" && (t.state === "ready" || t.state === "blocked")).length,
    ],
    ["fogbar", "not figured out yet", v.eta.fog],
  ];
  const running = count((t) => t.state === "now").map((t) => {
    const s = t.segments.at(-1);
    const time = s ? `, ${dur((v.now - s.start) / 60_000)} so far this turn` : "";
    const left = t.left ? `${range(t.left)} left` : `time left unknown: ${t.unsized ?? ""}`;
    return `<li><b>${esc(t.name)}</b> <span class="who ${t.who}">${turn(t)}</span>${s?.label ? `: ${esc(s.label)}` : ""}${time}. <span class="m">${esc(left)}</span></li>`;
  });
  const ready = count((t) => t.who === "you" && t.state === "ready");
  const queue = ready.slice(0, 5).map((t) => `<li><b>${esc(t.name)}</b></li>`);
  if (ready.length > 5) queue.push(`<li class="m">and ${ready.length - 5} more on the map</li>`);
  need("#eta").innerHTML =
    `<div class="bar" role="img" aria-label="${parts.map(([, l, n]) => `${n} ${l}`).join(", ")}">${parts
      .filter(([, , n]) => n > 0)
      .map(
        ([c, l, n]) =>
          `<span class="${c}" style="flex-grow:${n}" data-viz-id="bar-${c}" data-label="${l}"><b>${n}</b> ${l}</span>`,
      )
      .join("")}</div>
    <div class="cols">
      <div data-viz-id="eta-finish" data-label="Finish"><h2>Finish</h2><p class="big">${esc(finish(v))}</p>${
        v.eta.why.length > 0
          ? `<details><summary>${v.eta.why.length} reason${v.eta.why.length > 1 ? "s" : ""} it isn't firmer</summary><ul>${v.eta.why.map((w) => `<li>${esc(w)}</li>`).join("")}</ul></details>`
          : ""
      }${v.eta.chain.hi > 0 ? `<p class="m">Longest chain that can be timed: ${range(v.eta.chain)}</p>` : ""}</div>
      <div data-viz-id="eta-running" data-label="In progress"><h2>In progress</h2>${running.length > 0 ? `<ul>${running.join("")}</ul>` : '<p class="m">Nothing</p>'}</div>
      <div data-viz-id="eta-you" data-label="Ready for you"><h2>Ready for you</h2>${queue.length > 0 ? `<ul>${queue.join("")}</ul>` : '<p class="m">Nothing yet</p>'}${changesHtml(v)}</div>
    </div>${v.problems.map((p) => `<p class="problem">${esc(p)}</p>`).join("")}`;
}

// ---- What changed since this browser last left the page ----------------------
const key = `wayfinder-seen:${location.pathname}`;
let baseline: Record<string, string> | null = null;
function changesHtml(v: MapView): string {
  const nowStates = Object.fromEntries(v.tickets.map((t) => [t.id, t.state]));
  if (!baseline) {
    const saved = sessionStorage.getItem(key) ?? localStorage.getItem(key);
    // oxlint-disable-next-line typescript/no-unsafe-type-assertion -- JSON boundary: this page wrote it
    baseline = saved ? (JSON.parse(saved) as Record<string, string>) : nowStates;
    sessionStorage.setItem(key, JSON.stringify(baseline)); // a hot reload is the same visit
  }
  localStorage.setItem(key, JSON.stringify(nowStates));
  const was = baseline;
  const news = v.tickets.filter(
    (t) =>
      was[t.id] !== t.state && (was[t.id] === undefined || t.state === "done" || t.state === "now"),
  );
  return news.length > 0
    ? `<h2>Since your last visit</h2><ul>${news.map((t) => `<li><b>${esc(t.name)}</b> ${was[t.id] === undefined ? "added" : STATE[t.state]}</li>`).join("")}</ul>`
    : "";
}

// ---- The map ---------------------------------------------------------------
const label = (t: Ticket): string => `${t.name}: ${t.type}, ${STATE[t.state]}, ${turn(t)}`;

function drawPast(p: Placed, l: Layout): string {
  const { t } = p;
  const bars = t.segments
    .map((s, i) => {
      const x = l.at(s.start);
      const w = Math.max(l.at(s.end) - x, 6);
      const live = t.state === "now" && i === t.segments.length - 1 ? " live" : "";
      return `<rect class="${s.who}${live}" x="${x}" y="${p.y}" width="${w}" height="${BAR}" rx="4"/>`;
    })
    .join("");
  const mins = spent(t) >= 1 ? ` · ${dur(spent(t))}` : "";
  // A running bar ends at now, where its lines leave, so its label goes before it.
  const text =
    t.state === "now"
      ? `<text class="bold" x="${p.x - 8}" y="${p.y + 18}" text-anchor="end">${esc(runningLabel(t))}</text>`
      : `<text x="${p.end + 6}" y="${p.y + 18}">${esc(t.name)}${mins}</text>`;
  return button(t.id, label(t), `t ${t.state}`, bars + text);
}
const drawBox = (p: Placed): string =>
  button(
    p.t.id,
    label(p.t),
    `t ${p.t.state} ${p.t.type === "build" ? "build" : ""}`,
    `<rect class="box ${p.t.who}${p.t.state === "now" ? " live" : ""}" x="${p.x}" y="${p.y}" width="${p.end - p.x}" height="${BAR + 4}" rx="${p.t.type === "build" ? 0 : 8}"/><foreignObject x="${p.x}" y="${p.y}" width="${p.end - p.x}" height="${BAR + 4}"><div class="name">${esc(p.t.name)}</div></foreignObject>`,
  );
const drawMoment = (p: Placed): string =>
  button(
    p.t.id,
    label(p.t),
    "t done",
    `<path class="dot ${p.t.who}" d="M${p.x + 7} ${p.y + 6}l7 7l-7 7l-7-7z"/><text x="${p.end + 6}" y="${p.y + 18}">${esc(p.t.name)}</text>`,
  );

function arrows(l: Layout, v: MapView): string {
  const by = new Map(l.placed.map((p) => [p.t.id, p]));
  const line = (a: Placed, x2: number, y2: number, cls: string, to: string): string => {
    // Work that began before its blocker ended leaves from inside the blocker's bar: never backward.
    const x1 = Math.min(a.end, x2 - 10);
    const y1 =
      x1 < a.end ? a.y + (y2 > a.y ? BAR : 0) : a.y + (a.kind === "next" ? BAR + 4 : BAR) / 2;
    const m = Math.max(5, Math.min(60, (x2 - x1) / 2));
    // A long line stays level until it is near, so it keeps to its own row past the boxes between.
    const bend = a.t.state === "done" ? x1 : Math.max(x1, x2 - 56);
    return `<path class="e ${cls}" data-a="${esc(a.t.id)}" data-b="${esc(to)}" d="M${x1} ${y1}H${bend}C${bend + Math.min(m, 28)} ${y1} ${x2 - Math.min(m, 28)} ${y2} ${x2} ${y2}"/>`;
  };
  const out = l.placed.flatMap((b) =>
    b.t.dep.flatMap((d) => {
      const a = by.get(d);
      return a
        ? [
            line(
              a,
              b.x,
              b.y + (b.kind === "next" ? BAR + 4 : BAR) / 2,
              a.t.state === "done" ? "old" : a.t.state === "now" ? "hot" : "",
              b.t.id,
            ),
          ]
        : [];
    }),
  );
  const blocking = new Set(v.tickets.flatMap((t) => t.dep));
  const ends = l.placed.filter((p) => p.t.state !== "done" && !blocking.has(p.t.id));
  return [
    ...out,
    ...ends.map((a) => line(a, l.lastX, l.lastY + (BAR + 4) / 2, "", "destination")),
  ].join("");
}

const fogHtml = (v: MapView): string =>
  v.fog.length === 0
    ? ""
    : `<div id="fog"><h2>Not figured out yet</h2><p class="m">Wayfinder calls this fog: work it can see coming but can't yet put as one clear question, so it has no place in the order. Each turns into tickets as decisions land.</p><ul>${v.fog
        .map(
          (f, i) =>
            `<li data-viz-id="fog-${i}" data-label="Not figured out: ${esc(f.text.slice(0, 50))}">${esc(f.text)}${
              f.after.length > 0
                ? `<span class="m"> ${
                    f.after.every((a) => a.done)
                      ? "✓ what it waited on is decided, so it may be ready to become a ticket"
                      : `waiting on ${esc(
                          f.after
                            .filter((a) => !a.done)
                            .map((a) => a.name)
                            .join(", "),
                        )}`
                  }</span>`
                : ""
            }</li>`,
        )
        .join("")}</ul></div>`;

let followed = false;
function drawMap(v: MapView): void {
  const el = need("#map");
  const old = el.querySelector(".scroll");
  const left = old?.scrollLeft ?? 0;
  const focused = document.activeElement?.closest<SVGGElement>("#map [data-k]")?.dataset["k"];
  const l = layout(v.tickets, v.now, el.clientWidth);
  const height = l.height + 6;
  const ticks = l.spans
    .map((s, i) => {
      const prev = l.spans[i - 1];
      const gap = prev
        ? `<text class="m" x="${(prev.x + prev.w + s.x) / 2}" y="${l.height}" text-anchor="middle">⋯</text><title>quiet for ${dur((s.from - prev.to) / 60_000)}</title>`
        : "";
      const roomy = s.w > 90 || i === 0;
      return `<g><path class="grid" d="M${s.x} 30V${l.height}"/>${roomy ? `<text class="m" x="${s.x}" y="20">${esc(clock(s.from, v.now))}</text>` : ""}${gap}</g>`;
    })
    .join("");
  const boxes = l.placed
    .map((p) =>
      p.kind === "past" ? drawPast(p, l) : p.kind === "next" ? drawBox(p) : drawMoment(p),
    )
    .join("");
  const untimed = v.tickets.filter((t) => t.state === "done" && !l.placed.some((p) => p.t === t));
  const nowLabel = `now ${clock(v.now, v.now)}`;
  el.innerHTML = `<div class="key"><span><i class="you"></i>your turn</span><span><i class="agent"></i>agent's turn</span><span><i class="open"></i>not started, outlined in who it needs</span><span><i class="livek"></i>in progress</span>${
    l.placed.some((p) => p.kind === "moment")
      ? '<span><i class="dm"></i>finished then, start not recorded</span>'
      : ""
  }${v.tickets.some((t) => t.type === "build") ? '<span><i class="sq"></i>square corners: build work</span>' : ""}<span class="m">Left of now: clock time. Right: what is left, in order. Hover a ticket for its links, click to read it.</span></div>
  <div class="scroll" tabindex="0" role="group" aria-label="Map, scrolls sideways"><svg width="${l.width}" height="${height}" viewBox="0 0 ${l.width} ${height}">
    <rect class="future" x="${l.nowX}" y="30" width="${l.width - l.nowX}" height="${height - 34}"/>
    ${ticks}<path class="nowline" d="M${l.nowX} 30V${height - 4}"/><text class="bold" x="${l.nowX}" y="20" text-anchor="middle">${nowLabel}</text>
    ${arrows(l, v)}${boxes}
    <g data-viz-id="destination" data-label="Destination" data-dest role="button" tabindex="0" aria-label="Destination"><rect class="dest" x="${l.lastX}" y="${l.lastY - 4}" width="${NODE}" height="${BAR + 12}" rx="8"/><text class="bold" x="${l.lastX + NODE / 2}" y="${l.lastY + 20}" text-anchor="middle">Destination</text></g>
    ${v.fog.length > 0 ? `<g data-viz-id="fog" data-label="Not figured out yet" data-fog role="button" tabindex="0" aria-label="${v.fog.length} not figured out yet: go to the list"><rect class="fogbox" x="${l.lastX}" y="${l.lastY + 46}" width="${NODE}" height="30" rx="15"/><text class="m" x="${l.lastX + NODE / 2}" y="${l.lastY + 66}" text-anchor="middle">+ ${v.fog.length} not figured out yet</text></g>` : ""}
  </svg></div>${untimed.length > 0 ? `<p class="m">Finished, no times recorded: ${untimed.map((t) => `<button class="chip" data-k="${esc(t.id)}">${esc(t.name)}</button>`).join(" ")}</p>` : ""}${fogHtml(v)}`;
  const scroll = need("#map .scroll");
  scroll.scrollLeft = followed
    ? left
    : Math.max(0, l.nowX - (el.clientWidth < 700 ? 30 : el.clientWidth * 0.6));
  followed = true;
  if (focused) el.querySelector<SVGGElement>(`[data-k="${CSS.escape(focused)}"]`)?.focus();
}

// ---- Reading a ticket ------------------------------------------------------
let last: MapView | undefined;
// Raw HTML in a ticket is shown as text, never run.
const md = new Marked({ gfm: true, renderer: { html: (text: string) => esc(text) } });
interface View {
  title: string;
  meta: string;
  body: string;
  /** Where the text's relative links start from: a file in the effort. */
  from: string;
}
let trail: View[] = [];
async function renderView(): Promise<void> {
  const view = trail.at(-1);
  if (!view) return;
  const html = await md.parse(view.body);
  const d = need<HTMLDialogElement>("#detail");
  d.innerHTML = `<form method="dialog"><h2 id="detail-title">${esc(view.title)}</h2><button aria-label="Close">✕</button></form><p class="m">${trail.length > 1 ? '<button type="button" class="chip" data-back>← Back</button> ' : ""}${esc(view.meta)}</p><div class="body">${html}</div>`;
  for (const a of $$<HTMLAnchorElement>(".body a", d)) {
    const href = a.getAttribute("href") ?? "";
    if (/^(?:https?|mailto):/iu.test(href)) a.target = "_blank";
    else if (/^[a-z][a-z+.-]*:|^#/iu.test(href)) a.removeAttribute("href");
    else
      a.dataset["file"] = decodeURIComponent(
        new URL(href, `http://effort/${view.from}`).pathname.slice(1),
      );
  }
  if (!d.open) d.showModal();
  d.scrollTop = 0;
}
const render = (): void => {
  renderView().catch(console.error);
};
function show(title: string, meta: string, body: string, from = "map.md"): void {
  trail = [{ title, meta, body, from }];
  render();
}
async function follow(file: string): Promise<void> {
  const known = last?.tickets.find((t) => t.file === file);
  let next: View = {
    title: known?.title ?? file.split("/").at(-1) ?? file,
    meta: file,
    body: known?.body ?? "",
    from: file,
  };
  if (!known) {
    try {
      const { text } = await get("/file", { query: { path: file } });
      next.body = file.endsWith(".md") ? text : text.replaceAll(/^/gmu, "    ");
    } catch {
      next = {
        ...next,
        body: "This file can't be opened here: it is missing, too big, or outside the effort.",
      };
    }
  }
  trail.push(next);
  render();
}
need("#detail").addEventListener("click", (e) => {
  if (e.altKey || !(e.target instanceof Element)) return; // Alt-click belongs to the feedback widget
  const file = e.target.closest<HTMLAnchorElement>("a[data-file]")?.dataset["file"];
  if (file !== undefined) {
    e.preventDefault();
    follow(file).catch(console.error);
  } else if (e.target.closest("[data-back]")) {
    trail.pop();
    render();
  }
});
function open(el: Element): void {
  const v = last;
  const hit = el.closest<HTMLElement | SVGElement>("[data-k], [data-fog], [data-dest]");
  if (!v || !hit) return;
  const { k, fog } = hit.dataset;
  if (fog !== undefined) need("#fog").scrollIntoView({ block: "center" });
  else if (k === undefined)
    show(
      "Destination",
      v.title,
      `${v.destination}${v.outOfScope.length > 0 ? `\n\nOut of scope:\n${v.outOfScope.map((o) => `- ${o}`).join("\n")}` : ""}`,
    );
  else {
    const t = v.tickets.find((o) => o.id === k);
    const names = t?.dep.map((d) => v.tickets.find((o) => o.id === d)?.name ?? d) ?? [];
    if (t)
      show(
        t.title,
        [
          t.type,
          STATE[t.state],
          turn(t),
          spent(t) >= 1 ? `${dur(spent(t))} spent` : "",
          t.left ? `${range(t.left)} left` : "",
          names.length > 0 ? `after ${names.join(", ")}` : "",
        ]
          .filter((part, i, all) => part && all.indexOf(part) === i)
          .join(" · "),
        t.body,
        t.file,
      );
  }
}
function trace(k: string | null): void {
  const near = new Set(k ? [k] : []);
  for (const e of $$<SVGPathElement>("#map .e")) {
    const { a = "", b = "" } = e.dataset;
    const hit = k !== null && (a === k || b === k);
    e.classList.toggle("on", hit);
    if (hit) near.add(a).add(b);
  }
  for (const g of $$<SVGGElement>("#map .t"))
    g.classList.toggle("dim", k !== null && !near.has(g.dataset["k"] ?? ""));
}
let hovering = false;
const mapEl = need("#map");
mapEl.addEventListener("click", (e) => {
  if (!e.altKey && e.target instanceof Element) open(e.target);
});
mapEl.addEventListener("keydown", (e) => {
  if (
    (e.key !== "Enter" && e.key !== " ") ||
    !(e.target instanceof Element) ||
    !e.target.closest("g")
  )
    return;
  e.preventDefault();
  open(e.target);
});
const over = (e: Event): void => {
  const k =
    e.target instanceof Element
      ? (e.target.closest<SVGGElement>("[data-k]")?.dataset["k"] ?? null)
      : null;
  hovering = k !== null;
  trace(k);
};
mapEl.addEventListener("pointerover", over);
mapEl.addEventListener("focusin", over);
mapEl.addEventListener("pointerleave", () => {
  hovering = false;
  trace(null);
});

// ---- Live ------------------------------------------------------------------
async function tick(): Promise<void> {
  const error = need("#error");
  try {
    const v = await get("/map");
    last = v;
    if (!document.title.includes(v.title)) document.title = v.title;
    need("#title").textContent = v.title;
    need("#destination").textContent = v.destination;
    // A redraw under the pointer or an open detail would pull the map away mid-read.
    if (!hovering && !need<HTMLDialogElement>("#detail").open) {
      drawMap(v);
      const reading = need("#eta").querySelector("details")?.open;
      drawEta(v);
      const why = need("#eta").querySelector("details");
      if (reading && why) why.open = true;
    }
    error.hidden = true;
  } catch (e) {
    error.textContent = `The map below may be out of date: ${e instanceof Error ? e.message : String(e)}`;
    error.hidden = false;
  }
}
const loop = async (): Promise<void> => {
  if (!document.hidden || !last) await tick();
  setTimeout(start, POLL);
};
// tick() reports its own failures on the page, so these never reject.
const start = (): void => {
  loop().catch(console.error);
};
const refresh = (): void => {
  tick().catch(console.error);
};
addEventListener("resize", () => last && drawMap(last));
document.addEventListener("visibilitychange", refresh);

await tick();
need("#questions").innerHTML = await (await fetch("questions.html", { cache: "no-store" })).text();
if ($$("#questions .round").length === 0)
  need("#questions").innerHTML =
    '<p class="m none">No questions waiting. They will appear here.</p>';
dispatchEvent(new Event("grill:start"));
start();
