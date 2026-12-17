// The "what's in here" index: every owned skill and tool, one line each, grouped by what it is for.
// Source of truth for the page's index chapter. Names are the directory names under skills/ and
// tools/; each links to its poster at ../skill-<name>/ or ../tool-<name>/.

export type Kind = "skill" | "tool";

export interface Entry {
  name: string;
  kind: Kind;
  group: string;
  blurb: string;
  /** Poster directory under viz-pages/, when it is not `<kind>-<name>` (ai-sync's one poster covers its skill and its tool). */
  poster?: string;
}

export interface Group {
  id: string;
  title: string;
  note: string;
  color: string;
}

export const groups: Group[] = [
  {
    id: "think",
    title: "Think and plan",
    note: "Pressure-test, grill, plan, and push the work past done.",
    color: "#84dcc6",
  },
  {
    id: "sessions",
    title: "Sessions and handoffs",
    note: "Sessions that outlive their context window, end cleanly, and can be searched afterwards.",
    color: "#70a1ff",
  },
  {
    id: "visuals",
    title: "Make it visible",
    note: "Explain with a page, a diagram, or a whiteboard instead of a wall of text.",
    color: "#b28dff",
  },
  {
    id: "media",
    title: "Media and local AI",
    note: "Reading images and video, and speech in both directions, on local models first.",
    color: "#7bd88f",
  },
  {
    id: "workplace",
    title: "Browser and workplace",
    note: "Slack, Confluence, calendars and recordings, driven through a real signed-in browser.",
    color: "#5fd3f3",
  },
  {
    id: "delivery",
    title: "Delivery and review",
    note: "Idea to reviewed PR, plus the CI/CD routines around it.",
    color: "#ff6b6b",
  },
  {
    id: "cloud",
    title: "Cloud, APIs and ports",
    note: "Credentials, identity-provider APIs, Terraform-provider ports, and the home machines and services.",
    color: "#f6bd60",
  },
  {
    id: "tools",
    title: "Tools around the terminal",
    note: "Programs, not instructions: hooks, keybindings and widgets that run with no model deciding to.",
    color: "#e08bd8",
  },
];

export const entries: Entry[] = [
  // Think and plan
  {
    name: "steelman",
    kind: "skill",
    group: "think",
    blurb: "Argues the strongest case for and against a decision, then hands over the verdict.",
  },
  {
    name: "plus-ultra",
    kind: "skill",
    group: "think",
    blurb:
      "After work is done: what would make it genuinely better, priced and ranked. May conclude ship it.",
  },
  {
    name: "dredge",
    kind: "skill",
    group: "think",
    blurb:
      "Looks back over everything since it last looked and proposes what to do next. Kelpie runs it when a project runs dry.",
  },
  {
    name: "grill-me-viz",
    kind: "skill",
    group: "think",
    blurb:
      "Grilling on a live page: prototypes to react to, options side by side, answers picked or spoken.",
  },
  {
    name: "spec-viz",
    kind: "skill",
    group: "think",
    blurb:
      "A task becomes a spec page you sign off before building: who it changes, a clickable demo, examples to judge. Runs on grill-me-viz's page code.",
  },
  {
    name: "demo-viz",
    kind: "skill",
    group: "think",
    blurb:
      "The demo of a change, by persona, before and after: promised on the spec page, then live on the finished build, ending in one Accept or Changes.",
  },
  {
    name: "timeline-studio-tasks",
    kind: "skill",
    group: "think",
    blurb:
      "One task plan with real dependencies, so nothing mentioned or left unfinished dies with the session.",
  },
  {
    name: "delegate-to-codex",
    kind: "skill",
    group: "think",
    blurb:
      "Hands a scoped task to the headless Codex CLI, billed to ChatGPT instead of Claude tokens.",
  },
  {
    name: "delegate-to-local",
    kind: "skill",
    group: "think",
    blurb:
      "Hands a small, well-specified coding task to Qwen running locally through Ollama, so it costs no Claude or ChatGPT quota.",
  },
  {
    name: "ai-setup-audit",
    kind: "skill",
    group: "think",
    blurb:
      "The recurring health check for this whole setup: symlinks, skills, MCP, settings, subagents.",
  },
  {
    name: "ai-sync",
    kind: "skill",
    group: "think",
    blurb:
      "Keeps this setup's repos in step between a Mac and a Windows PC through a private git hub, every 30 minutes, never resetting work away.",
  },
  {
    name: "squire",
    kind: "skill",
    group: "think",
    blurb:
      "A live third member for a pairing session or a meeting: listens to the mic (and the call), watches the screen and repo, and puts answers on a page on the second screen before you ask.",
  },
  {
    name: "upgrade-ai-setup",
    kind: "skill",
    group: "think",
    blurb:
      "Reads what shipped in AI since the last run and proposes the new capabilities this setup lacks.",
  },
  {
    name: "documandments",
    kind: "skill",
    group: "think",
    blurb: "Documentation discipline: first decide whether the doc should exist at all.",
  },
  {
    name: "dream",
    kind: "skill",
    group: "think",
    blurb:
      "Mines past sessions for recurring mistakes overnight and files each as one item in the weekly review queue, then checks four weeks after a fix lands whether it helped.",
  },
  // Sessions and handoffs
  {
    name: "r2-handoff",
    kind: "skill",
    group: "sessions",
    blurb:
      "Hands a conversation to a fresh agent; splits it per parallel stream; rescues an abandoned session.",
  },
  {
    name: "spawn-herdr-tab",
    kind: "skill",
    group: "sessions",
    blurb:
      "Opens a new herdr tab running a fresh Claude Code or Codex session, with model, effort and first prompt.",
  },
  {
    name: "end-session",
    kind: "skill",
    group: "sessions",
    blurb: "Closes this session's herdr pane, on a direct command and nothing softer.",
  },
  {
    name: "recall",
    kind: "skill",
    group: "sessions",
    blurb:
      "Searches past Claude Code and Codex chats by meaning, exact phrase, date or machine, plus what was on screen in recordings.",
  },
  // Make it visible
  {
    name: "viz",
    kind: "skill",
    group: "visuals",
    blurb:
      "Live HTML/CSS/JS pages, diagrams and decks with a local server, a verify gate, and publishing. This tour is one.",
  },
  {
    name: "viz-overlay",
    kind: "skill",
    group: "visuals",
    blurb:
      "Draws a viz over the real macOS screen, aligned to app windows and page elements, to annotate or tour a running app in place.",
  },
  {
    name: "tldraw-canvas",
    kind: "skill",
    group: "visuals",
    blurb: "Reads and edits a tldraw whiteboard: shapes, sticky notes, arrows, frames.",
  },
  {
    name: "model-real-things-3d",
    kind: "skill",
    group: "visuals",
    blurb:
      "Builds a true-size 3D model of a real object as a re-runnable Blender script, so a fix is an edit, not a regeneration.",
  },
  {
    name: "product-tour",
    kind: "skill",
    group: "visuals",
    blurb:
      "Tours and walkthroughs in any app: driver.js, the house theme, and steps that move on when you act.",
  },
  {
    name: "visual-critic-loop",
    kind: "skill",
    group: "visuals",
    blurb:
      "Before visual work is handed over: a critic that sees only screenshots scores visual work and boxes what is wrong, round after round, until nothing serious is left.",
  },
  {
    name: "wayfinder-viz",
    kind: "skill",
    group: "visuals",
    blurb:
      "A live page for a Wayfinder effort: its tickets in clock time then dependency order, whose turn each is, an honest ETA, and the questions waiting, through to the PRs.",
  },
  {
    name: "visual-diff-viz",
    kind: "skill",
    group: "visuals",
    blurb:
      "One web page from several sources (live site, PR preview, mockup) compared section by section: side by side, swipe, flip, a diff heatmap, and a setup you edit from the page.",
  },
  // Media and local AI
  {
    name: "read-image-locally",
    kind: "skill",
    group: "media",
    blurb:
      "Structured extraction from a screenshot on a local vision model, before spending Claude vision tokens.",
  },
  {
    name: "render-image-in-terminal",
    kind: "skill",
    group: "media",
    blurb: "Shows an image inline in the Claude Code transcript when you ask to see one.",
  },
  {
    name: "read-video-locally",
    kind: "skill",
    group: "media",
    blurb: "Says what a video shows, narrated or silent, as text, with no vision tokens.",
  },
  {
    name: "transcribe-media",
    kind: "skill",
    group: "media",
    blurb: "The one speech-to-text engine: Parakeet v3 first, Whisper as the fallback.",
  },
  {
    name: "steno",
    kind: "skill",
    group: "media",
    blurb:
      "Gets the transcript of a recording or meeting already in the steno catalog, instead of transcribing it again.",
  },
  {
    name: "sysone",
    kind: "skill",
    group: "media",
    blurb:
      "Local typed decisions (yes or no, pick one, a score) with probabilities from one forward pass and no text generation.",
  },
  {
    name: "sysone-browser",
    kind: "skill",
    group: "media",
    blurb:
      "Drives a website with a local model that clicks and types while the agent plans and verifies, so a form-filling flow costs no Claude tokens.",
  },
  {
    name: "trace-to-svg",
    kind: "skill",
    group: "media",
    blurb: "Turns a logo, icon or diagram image into an editable SVG on the home PC's GPU.",
  },
  {
    name: "r2-tts",
    kind: "skill",
    group: "media",
    blurb:
      "Speaks text to a file or serves voicemode, picking the voice by who hears it: Joseph gets Harper, everyone else gets Joseph's clone.",
  },
  {
    name: "extract-video-subtitles",
    kind: "skill",
    group: "media",
    blurb: "Pulls embedded caption tracks out of a video with FFmpeg; falls back to transcription.",
  },
  {
    name: "extract-gdrive-transcript",
    kind: "skill",
    group: "media",
    blurb: "Gets the full, speaker-attributed transcript of a recording on Google Drive.",
  },
  // Browser and workplace
  {
    name: "browser-capture",
    kind: "skill",
    group: "workplace",
    blurb: "Screenshots, GIFs and smooth video of your own signed-in Chrome, saved to disk.",
  },
  {
    name: "browser",
    kind: "skill",
    group: "workplace",
    blurb:
      "Drives a web browser for the agent, signed in as you or headless: reads and acts on pages, tests web apps, fills forms, takes screenshots.",
  },
  {
    name: "ui-narration",
    kind: "skill",
    group: "workplace",
    blurb:
      "A synthetic cursor, highlight box and click pulse, so a recording shows what was clicked and when.",
  },
  {
    name: "google",
    kind: "skill",
    group: "workplace",
    blurb:
      "Gmail, Calendar, Drive, Docs and Sheets across all your Google accounts via the gws CLI.",
  },
  {
    name: "slack-in-browser",
    kind: "skill",
    group: "workplace",
    blurb: "Reads and reacts in Slack by calling its web API from inside your signed-in tab.",
  },
  {
    name: "confluence-editor",
    kind: "skill",
    group: "workplace",
    blurb:
      "Surgical edits to an existing Confluence page in Chrome, left as a draft for a human to publish.",
  },
  {
    name: "publish-markdown-to-confluence",
    kind: "skill",
    group: "workplace",
    blurb: "Replaces a Confluence page's body from a local markdown file, tables and links kept.",
  },
  {
    name: "sync-webex-to-google-calendar",
    kind: "skill",
    group: "workplace",
    blurb: "Mirrors meetings from the Webex desktop app into Google Calendar, one way.",
  },
  // Delivery and review
  {
    name: "r2-sdlc",
    kind: "skill",
    group: "delivery",
    blurb: "Story to PR: understand, design, strict TDD, simplify, then two tiers of review.",
  },
  {
    name: "r2-gauntlet",
    kind: "skill",
    group: "delivery",
    blurb: "Runs every reviewer and auditor on a change and returns one deduped, ranked report.",
  },
  {
    name: "r2-pr",
    kind: "skill",
    group: "delivery",
    blurb:
      "Opens or updates a PR the house way: a local draft you approve, a pr-viz walkthrough on top.",
  },
  {
    name: "pr-viz",
    kind: "skill",
    group: "delivery",
    blurb:
      "Turns a PR or diff into a narrated review film plus a page a reviewer can approve from.",
  },
  {
    name: "hunk-review-viz",
    kind: "skill",
    group: "delivery",
    blurb:
      "A local page for reviewing commits hunk by hunk in reading order, marking each approve, change or question by a speakable ID that survives rewrites.",
  },
  {
    name: "pr-shape",
    kind: "skill",
    group: "delivery",
    blurb:
      "Rebuilds a branch as one reviewable commit per idea, in reading order, or cuts it into smaller PRs; either way the pieces sum back to the original exactly.",
  },
  {
    name: "r2-app-stack",
    kind: "skill",
    group: "delivery",
    blurb: "The house stack by kind of app: language, framework, lint, types, tests and gates.",
  },
  {
    name: "r2-adr",
    kind: "skill",
    group: "delivery",
    blurb:
      "Architecture Decision Records the house way: written in the same change as the decision another developer would question.",
  },
  {
    name: "r2-testing-paradigm",
    kind: "skill",
    group: "delivery",
    blurb:
      "The testing philosophy: what scope to test at, real versus fake, coverage and mutation.",
  },
  {
    name: "r2-sdlc-documentation-philosophy",
    kind: "skill",
    group: "delivery",
    blurb:
      "The documentation contract r2-sdlc adds on top of documandments: doc strings and review checklists.",
  },
  {
    name: "github-attach-media",
    kind: "skill",
    group: "delivery",
    blurb: "Gets a renderable GitHub URL for an image or video, including in private repos.",
  },
  {
    name: "trigger-github-deploy",
    kind: "skill",
    group: "delivery",
    blurb: "Kicks off a deploy workflow against the current branch and watches it.",
  },
  {
    name: "wait-for-github-workflow",
    kind: "skill",
    group: "delivery",
    blurb: "Polls a GitHub Actions run until it finishes.",
  },
  {
    name: "analyze-github-workflow-failure",
    kind: "skill",
    group: "delivery",
    blurb: "Reads a failed Actions run's logs and finds the root cause.",
  },
  {
    name: "diagnose-azure-container-app",
    kind: "skill",
    group: "delivery",
    blurb: "Finds why a container app will not start, from system events and console logs.",
  },
  {
    name: "diagnose-terraform-unknown-error",
    kind: "skill",
    group: "delivery",
    blurb: "Extracts the real HTTP request and response behind an opaque Terraform provider error.",
  },
  {
    name: "reorder-github-project-board-by-depth",
    kind: "skill",
    group: "delivery",
    blurb:
      "Sorts a Projects board column by blocking depth, so the first card is what can start now.",
  },
  // Cloud, APIs and ports
  {
    name: "aws-creds",
    kind: "skill",
    group: "cloud",
    blurb:
      "Short-lived AWS credentials from any IAM Identity Center portal, usable from the shell.",
  },
  {
    name: "okta-api",
    kind: "skill",
    group: "cloud",
    blurb: "The Okta management API as named operations.",
  },
  {
    name: "ping-api",
    kind: "skill",
    group: "cloud",
    blurb: "The PingOne management API as named operations.",
  },
  {
    name: "port-terraform-provider-to-ansible",
    kind: "skill",
    group: "cloud",
    blurb: "Ports a Terraform provider to an Ansible collection with measured parity.",
  },
  {
    name: "port-terraform-provider-to-k8s-operator",
    kind: "skill",
    group: "cloud",
    blurb: "Ports a Terraform provider to a Kubernetes operator with measured parity.",
  },
  {
    name: "port-terraform-provider-to-powershell-dsc",
    kind: "skill",
    group: "cloud",
    blurb: "Ports a Terraform provider to a PowerShell DSC module with measured parity.",
  },
  {
    name: "omnissa-horizon-vdi",
    kind: "skill",
    group: "cloud",
    blurb: "Drives a remote Windows desktop through Horizon Client on a virtual display.",
  },
  {
    name: "home-pc",
    kind: "skill",
    group: "cloud",
    blurb:
      "Runs commands on, and moves files to and from, the home Windows desktop over Tailscale SSH.",
  },
  {
    name: "caretaker",
    kind: "skill",
    group: "cloud",
    blurb:
      "Hands home lab work (the NAS, its apps, the front server) to a long-lived assistant on the home PC and reads its answer.",
  },
  {
    name: "grocy",
    kind: "skill",
    group: "cloud",
    blurb:
      "Answers and changes the household inventory in Grocy: stock, locations, add, consume, what is due soon, the shopping list.",
  },
  // Tools
  {
    name: "auto-handoff",
    kind: "tool",
    group: "tools",
    blurb:
      "Auto-compact, but with a handoff: at 250k context it writes one, clears, and continues from it.",
  },
  {
    name: "claude-tab",
    kind: "tool",
    group: "tools",
    blurb:
      "prefix+a: a popup for the first prompt, model and effort, then a new tab running Claude Code.",
  },
  {
    name: "openlive-herdr",
    kind: "tool",
    group: "tools",
    blurb:
      "Makes an OpenLive voice session visible in herdr: a tab per session with a live chat view you can type into.",
  },
  {
    name: "sed-inplace",
    kind: "tool",
    group: "tools",
    blurb:
      "A macOS hook that refuses GNU-style in-place `sed -i`, which BSD sed misreads, and says how to write it instead.",
  },
  {
    name: "chrome-reaper",
    kind: "tool",
    group: "tools",
    blurb:
      "Every 60 s, kills automation browsers whose parent died and deletes the temp profiles they left.",
  },
  {
    name: "json-capture",
    kind: "tool",
    group: "tools",
    blurb:
      "Blocks piping a command straight into json.load, so an error page or login message isn't lost behind a parse error.",
  },
  {
    name: "agent-run",
    kind: "tool",
    group: "tools",
    blurb:
      "A reusable GitHub Actions workflow that runs Claude Code on an issue with a read-only agent and a non-AI publisher, and hands back one branch.",
  },
  {
    name: "speedbump",
    kind: "tool",
    group: "tools",
    blurb:
      "Blocks a shell command once when the Mac is strained, names what is hogging it, then lets the retry through.",
  },
  {
    name: "veil",
    kind: "tool",
    group: "tools",
    blurb:
      "A local model reads every tool output against your private list and withholds matching chunks before Claude sees them. Off by default.",
  },
  {
    name: "ringside",
    kind: "tool",
    group: "tools",
    blurb:
      "A live seat at a Claude Code session for a room: everyone watches what it does and why, or replays a past one.",
  },
  {
    name: "run-tab",
    kind: "tool",
    group: "tools",
    blurb: "prefix+c: type a command, and it runs in a new tab in the ~ workspace (always $HOME).",
  },
  {
    name: "herdr-autolabel",
    kind: "tool",
    group: "tools",
    blurb:
      "A Stop hook that renames the tab to what the conversation is about now, via a local model.",
  },
  {
    name: "kelpie",
    kind: "tool",
    group: "tools",
    blurb:
      "Hands Timeline Studio tasks marked For: Agent to Claude Code agents, one herdr tab per run.",
  },
  {
    name: "ttyimgspool",
    kind: "tool",
    group: "tools",
    blurb:
      "Every image the agent sees appears inline in the transcript; prefix+i browses them all.",
  },
  {
    name: "voicemode-hold",
    kind: "tool",
    group: "tools",
    blurb:
      "A pane that highlights the agent's speech word by word, and a key that holds it mid-word.",
  },
  {
    name: "statusline",
    kind: "tool",
    group: "tools",
    blurb: "The Claude Code status line: context, cost, usage windows, cache countdown.",
  },
  {
    name: "ai-tidemark",
    kind: "tool",
    group: "tools",
    blurb: "Records how much of each rate-limit window you used, with a dashboard.",
  },
  {
    name: "agent-skill-to-gemini-skill",
    kind: "tool",
    group: "tools",
    blurb:
      "Turns an agent skill into a zip the Gemini app accepts. Parked until Gemini skills can use Canvas.",
  },
  {
    name: "watch-for",
    kind: "skill",
    group: "media",
    blurb:
      "Waits until a screen, window, video, camera or image folder shows something, judged by a local model with no vision tokens.",
  },
  {
    name: "watch-for",
    kind: "tool",
    group: "tools",
    blurb:
      "The engine behind the skill: judges a stream of frames on this Mac until a condition holds, then exits.",
  },
  {
    name: "cdp-relay",
    kind: "tool",
    group: "tools",
    blurb:
      "Lets agent-browser drive your real, signed-in Chrome without pulling it to the front or hiding your tab.",
  },
  {
    name: "r2-test-kit",
    kind: "tool",
    group: "tools",
    blurb:
      "One check command for a Vite app: every test in one list, one coverage report across runners, one exit code.",
  },
  {
    name: "supervisor",
    kind: "tool",
    group: "tools",
    blurb:
      "A hook that refuses a tool call before it runs when the call is wrong whoever asked, even in bypass mode.",
  },
  {
    name: "circle-crop-clipboard",
    kind: "tool",
    group: "tools",
    blurb:
      "Turns the round profile photo on the clipboard into a PNG with transparent corners, in place.",
  },
  {
    name: "screenshot-ocr-queue",
    kind: "tool",
    group: "tools",
    blurb:
      "OCRs each screenshot you copy, locally in the background, and puts all the text back on the clipboard in order.",
  },
  {
    name: "simple-gepa-example",
    kind: "tool",
    group: "tools",
    blurb: "A minimal GEPA prompt-optimisation run in DSPy, on a toy task, against a local model.",
  },
  {
    name: "ai-sync",
    kind: "tool",
    group: "tools",
    blurb:
      "A 30-minute job on each machine that fetches and fast-forwards or rebases each repo from a private hub, stashing edits and never resetting work away.",
    poster: "skill-ai-sync",
  },
];

/** Poster path for an entry, relative to this page. */
export const posterHref = (e: Entry): string => `../${e.poster ?? `${e.kind}-${e.name}`}/`;
