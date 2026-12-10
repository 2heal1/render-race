<p align="center">
  <img src="./assets/render-race.png" width="144" alt="Render Race" />
</p>

<h1 align="center">Render Race</h1>

<p align="center">
<b>Race your headers, side by side.</b>
<br/>
A native Chromium desktop workbench and agent-friendly CLI for simultaneous multi-header rendering comparison, synchronized network jitter, precision stop timers, and HTML payload inspection.
</p>

---

Agent entry point: [Render Race Skill](./skills/render-race/SKILL.md)

# Render Race

Render Race is a **side-by-side Chromium rendering workbench** built for frontend engineers and coding agents testing **same-URL canary / small-traffic headers, cache strategies, and first-screen optimizations**.

Both the desktop GUI and the CLI run on the **exact same Electron + Chromium CDP engine**. Humans can watch parallel viewports render live at 60fps; coding agents can run headless comparisons in one command, capture screenshots, or pre-configure the GUI and hand control to a human to click Start.

![Render Race side-by-side demo](./assets/demo.gif)

---

## Quick Start

Requires Node.js 20+ and `pnpm`.

```bash
git clone https://github.com/2heal1/render-race.git
cd render-race
pnpm install
pnpm build
```

Launch the desktop GUI:

```bash
pnpm dev
```

Or run directly from the CLI (optionally link globally with `pnpm link --global` to use `render-race` anywhere):

```bash
./bin/render-race.mjs run \
  --url https://example.com \
  --variant "baseline" \
  --variant "canary:x-tt-env=ppe_demo" \
  --stop fcp \
  --network 4g --jitter 35 \
  --no-cache \
  --json
```

> Render Race bundles its own full Chromium engine via Electron—no external Chrome installation or remote debugging flags are required.

---

## CLI & AI Agent Workflows

The CLI is intentionally minimal (`run`, `prepare`, `screenshot`, `last`, `skill`) so everyday coding agents can operate it reliably on the first try without shell JSON-escaping errors. Every command supports `--json` and returns structured self-correcting error hints (`{ ok: false, code, message, hint }`).

### 1. Silent Headless Comparison (Agent-Only)

Spawns an isolated hidden Chromium instance (never disturbs an already-open GUI window), runs all variants simultaneously, prints deterministic JSON to `stdout`, and exits cleanly:

```bash
render-race run \
  --url https://example.com/feed \
  --variant "baseline" \
  --variant "canary:x-tt-env=ppe_demo,x-use-ppe=1" \
  --stop fcp \
  --network 4g --jitter 35 \
  --no-cache \
  --json
```

Example JSON output:

```json
{
  "ok": true,
  "winner": "canary",
  "winnerMs": 140,
  "cache": "disabled",
  "results": [
    {
      "name": "baseline",
      "status": "stopped",
      "stoppedAtMs": 476,
      "deltaMs": 336,
      "isWinner": false,
      "ttfbMs": 429.9,
      "fcpMs": 476,
      "htmlTransferBytes": 482,
      "htmlRawBytes": 14262,
      "htmlEncoding": "gzip",
      "httpStatus": 200
    },
    {
      "name": "canary",
      "status": "stopped",
      "stoppedAtMs": 140,
      "deltaMs": 0,
      "isWinner": true,
      "ttfbMs": 91.2,
      "fcpMs": 140,
      "htmlTransferBytes": 457,
      "htmlRawBytes": 2762,
      "htmlEncoding": "gzip",
      "httpStatus": 200
    }
  ]
}
```

### 2. Visual GUI Run & Screenshot Evidence

Run visibly inside the GUI window (reusing an open window if one exists) and optionally capture a composited PNG screenshot—works in both `--ui` and headless modes:

```bash
render-race run \
  --url https://example.com/feed \
  --variant "baseline" \
  --variant "canary:x-tt-env=ppe_demo" \
  --stop "selector:.feed-card" \
  --ui --screenshot /tmp/race.png \
  --json
```

Because `--ui` keeps the window open by default, external screenshot or screen-recording tools can also capture the live window directly, or you can invoke:

```bash
render-race screenshot /tmp/current.png --json
```

### 3. Prepare GUI for Human Click-to-Run

Have an agent populate all URLs, variant headers, cache settings, network jitter, and stop conditions inside the GUI **without starting the race**, handing the ready window straight to you to click **Start**:

```bash
render-race prepare \
  --url https://example.com/feed \
  --variant "baseline" \
  --variant "canary:x-tt-env=ppe_demo" \
  --stop fcp \
  --network fast-3g --jitter 30 \
  --no-cache \
  --json
```

After you run the race in the GUI, results are automatically persisted to `~/.render-race/last-run.json` so your agent can inspect them directly without screenshots or OCR:

```bash
render-race last --json
render-race last --include-headers --json
```

### 4. Authenticated Pages (Chrome Profiles / `storageState.json`) & Warm Cache Runs

Render Race automatically discovers local Chrome profiles from Chrome's `Local State`—just click the key icon in the GUI to pick a profile and import its live session (`cookies` + `localStorage`, powered by `divebell` / `bytedbrowser` when installed on `PATH`), or import any standard Playwright `storageState.json` file.

From the CLI:

```bash
# Discover local Chrome profiles
render-race profiles --json

# Reuse a Chrome profile (or pass --state ./login-state.json) with warm cache
render-race run \
  --chrome-profile auto \
  --url https://app.example.com/dashboard \
  --variant "baseline" \
  --variant "canary:x-tt-env=ppe_demo" \
  --cache --warmup \
  --stop fcp \
  --json
```

Install or point your coding agent to the bundled skill:

```bash
render-race skill
```

---

## Why Render Race

Testing small-traffic experiments (`x-tt-env`, canary lanes, SSR streaming flags, edge caching) in a regular browser is noisy and error-prone:

- **Single-tab serial comparison** makes subtle `100ms–500ms` first-paint gains hard to judge by eye.
- **Naive `<iframe>` setups break immediately**: production sites block framing via `X-Frame-Options` / `CSP`, frames cannot attach independent request headers, and frames share the same browser HTTP cache pool—causing Variant A to pollute Variant B on the same URL.
- **Independent random throttling is unfair**: if two tabs experience different network spikes, timing deltas measure luck rather than code.

Render Race solves this by giving each viewport its own **isolated Chromium Session Partition**, driving every container through **native Chrome DevTools Protocol (CDP)**, and broadcasting **one synchronized network fluctuation curve** to all containers in lockstep.

---

## Core Capabilities

| Module | Responsibility | Underlying Mechanism |
| --- | --- | --- |
| Isolated Multi-Viewport Stage | Render multiple URLs—or the exact same URL with different headers—side by side at native 60fps. | Electron `<webview>` guest processes with independent `persist:slot-<id>` sessions |
| Scoped Header Injection | Attach per-container custom headers (key-value, templates, or raw JSON/text paste) without breaking third-party CDN CORS. | `session.webRequest.onBeforeSendHeaders` with `same-site` root-domain filtering by default |
| Uniform Cache & Warm-Up | Toggle Cold (`no-cache`) vs Warm (`allow-cache`), one-click cache clear, or silent warm-up pass before the timed race. | CDP `Network.setCacheDisabled`, `session.clearCache()`, and two-phase warm-up orchestration |
| Synchronized Network Jitter | Simulate `4G`, `Fast 3G`, `Slow 3G`, or custom RTT/bandwidth with dynamic `±%` jitter applied identically to every slot. | Shared `NetworkJitterEngine` broadcasting CDP `Network.emulateNetworkConditions` |
| Precision Stop Timers | Watch live 60fps stopwatches and automatically freeze each container at exact in-page milestones (`FCP`, `LCP`, `TTFB`, `DCL`, `Load`, CSS Selector, or JS expression). | CDP `Page.addScriptToEvaluateOnNewDocument` + `Runtime.addBinding` (`PerformanceObserver` / `MutationObserver`) |
| Three-Layer HTML Size Telemetry | Measure wire transfer size (compressed `br`/`gzip`), exact decoded response HTML size, and rendered DOM `outerHTML` size—plus live streaming growth. | CDP `Network.dataReceived`, `Network.loadingFinished`, and `Network.getResponseBody` |
| CLI ⇄ GUI Control Bridge | Drive the open GUI (`prepare`, `run --ui`, `screenshot`) or execute isolated headless one-shot runs from coding agents. | Token-authenticated `127.0.0.1` HTTP bridge (`~/.render-race/bridge.json`) + `~/.render-race/last-run.json` |
| Auth State Import & Native DevTools | Import standard Playwright / Divebell `storageState.json` (`cookies` + `localStorage`) via `--state` or GUI, or sign in once with the built-in login window; open full Chrome DevTools per container. | `storageState.ts` (`session.cookies.set` + pre-document `localStorage` injection), `persist:render-race-auth-hub`, `webContents.openDevTools()` |

---

## Architecture

```text
render-race/
├── bin/
│   └── render-race.mjs          # Zero-dependency CLI (run, prepare, screenshot, last, skill)
├── skills/render-race/
│   └── SKILL.md                 # Concise agent entry-point skill
└── src/
    ├── shared/
    │   ├── types.ts             # Shared IPC contracts, slot configs, and RunSummaryResult schema
    │   └── presets.ts           # Network presets, stop conditions, and header templates
    ├── main/
    │   ├── index.ts             # Electron window lifecycle (GUI & headless), IPC handlers
    │   ├── ControlServer.ts     # Local token-authenticated HTTP bridge for CLI ⇄ GUI control
    │   ├── RaceCoordinator.ts   # Simultaneous launch, warm-up, last-run persistence, auth state
    │   ├── storageState.ts      # Playwright / Divebell storageState.json cookie & localStorage loader
    │   ├── chromeProfiles.ts    # Local Chrome profile discovery & isolated session extractor
    │   ├── SlotController.ts    # Per-slot isolated partition, header filter, CDP HTML tracking
    │   ├── NetworkJitterEngine.ts # Synchronized RTT/bandwidth jitter broadcaster
    │   └── probeBuilder.ts      # CSP-safe PerformanceObserver & MutationObserver probe
    ├── preload/
    │   └── index.ts             # Context-isolated IPC bridge (window.renderRace)
    └── renderer/
        └── src/
            ├── App.tsx          # Unified top bar, collapsible URL pool, responsive slot grid
            ├── styles/jo-tokens.css # Dual-mode Zinc Light & deep charcoal Dark design tokens
            └── components/      # RaceViewportCard, HeaderEditor, Network/Stop popovers, Inspector
```

---

## License

Render Race is [MIT licensed](./LICENSE).
