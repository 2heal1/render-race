<p align="center">
  <img src="./assets/render-race.png" width="144" alt="Render Race" />
</p>

<h1 align="center">Render Race</h1>

<p align="center">
<b>Race your headers, side by side.</b>
<br/>
A native Chromium desktop workbench for simultaneous multi-header rendering comparison, network jitter simulation, precision stop timers, and HTML payload inspection.
</p>

---

# Render Race

Render Race is a **side-by-side Chromium rendering workbench** built for frontend and SSR engineers testing **same-URL canary / small-traffic headers, cache strategies, and first-screen optimizations**.

Instead of toggling request headers back and forth in a single tab—or guessing whether a streaming SSR change actually improved perceived paint speed—Render Race mounts multiple isolated Chromium viewports in one window, applies uniform cache and network conditions across all of them, and fires every URL on the same tick.

![Render Race side-by-side demo](./assets/demo.gif)

---

## Quick Start

Requires Node.js 20+ and `pnpm`.

```bash
git clone https://github.com/2heal1/render-race.git
cd render-race
pnpm install
pnpm dev
```

Build production artifacts:

```bash
pnpm typecheck
pnpm build
```

> Render Race bundles its own full Chromium engine via Electron—no external Chrome installation or remote debugging flags are required.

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
| Auth Cookie Sync & Native DevTools | Sign in once for protected/SSO pages and replicate cookies across all isolated slots; open full Chrome DevTools per container. | Dedicated `persist:render-race-auth-hub` login window + `webContents.openDevTools()` |

---

## How It Works

### Isolated Partitions & CORS-Safe Header Scope

Every container runs inside `session.fromPartition('persist:slot-' + slotId)`. Even when two containers load the exact same URL with caching enabled, their HTTP caches, connection pools, cookies, and storage never leak into each other.

Because injecting custom headers onto third-party CDN requests triggers CORS preflight failures, each slot defaults to **`same-site` scope**—injecting custom headers on the main document, subframes, and requests matching the target URL's registrable root domain, while leaving external static CDNs untouched. You can switch per container between `same-site`, `document-only`, and `all`.

### Synchronized Network Jitter

When dynamic jitter is enabled, `NetworkJitterEngine` generates a single correlated latency/bandwidth wave at the configured interval (e.g. every `250ms`) and broadcasts the exact same instantaneous `(latency, downloadThroughput, uploadThroughput)` tuple to all active containers in the same tick. Every lane experiences the exact same network dips and spikes.

### Precision Stop Conditions & HTML Size

Visual stopwatches tick at 60fps via `requestAnimationFrame` for immediate feedback, while final freeze times come from an in-page probe injected via CDP `Page.addScriptToEvaluateOnNewDocument` and reported over `Runtime.addBinding` (immune to page CSP policies).

For the main document request (tracking redirects through to the final HTML response), Render Race reports:

1. **Transfer Size (wire)** — actual compressed bytes over the network (`br` / `gzip` / `zstd`), or `0 B` with a cache badge (`disk` / `memory` / `sw`) on cache hits.
2. **Raw HTML Size (decoded)** — exact uncompressed HTML document bytes streamed from the server.
3. **DOM `outerHTML` Size** — serialized DOM size at the moment the stop condition triggers or on `load`.

---

## Architecture

```text
src/
├── shared/
│   ├── types.ts                 # Shared IPC contracts, slot configs, and telemetry models
│   └── presets.ts               # Network presets, stop conditions, and header templates
├── main/
│   ├── index.ts                 # Electron window lifecycle, macOS vibrancy, IPC handlers
│   ├── RaceCoordinator.ts       # Simultaneous launch, warm-up orchestration, auth cookie sync
│   ├── SlotController.ts        # Per-slot isolated partition, header filter, CDP HTML tracking
│   ├── NetworkJitterEngine.ts   # Synchronized RTT/bandwidth jitter broadcaster
│   └── probeBuilder.ts          # CSP-safe PerformanceObserver & MutationObserver probe
├── preload/
│   └── index.ts                 # Context-isolated IPC bridge (window.renderRace)
└── renderer/
    └── src/
        ├── App.tsx              # Unified top bar, collapsible URL pool, responsive slot grid
        ├── styles/jo-tokens.css # Dual-mode Zinc Light & deep charcoal Dark design tokens
        └── components/          # RaceViewportCard, HeaderEditor, Network/Stop popovers, Inspector
```

---

## License

Render Race is [MIT licensed](./LICENSE).
