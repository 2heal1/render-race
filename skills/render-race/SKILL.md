---
name: render-race
description: >-
  Run side-by-side Chromium rendering benchmarks with isolated per-variant request headers,
  uniform cache control, synchronized network jitter, precision stop conditions (FCP/LCP/TTFB/DCL/Load/Selector/JS),
  and HTML payload size comparison. Supports silent headless runs, visual GUI runs with screenshots,
  and preparing the GUI for human click-to-run inspection.
---

# Render Race CLI Skill

Use `render-race` (or `node ./bin/render-race.mjs` inside the repository) to compare web page rendering performance across different request headers or URLs.

Always pass `--json` for structured output.

## 3 Core Workflows

### 1. Silent Headless Comparison (Agent-Only)

Runs isolated Chromium viewports invisibly, returns exact metrics JSON, and exits cleanly:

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

### 2. Visual Run + Screenshot Evidence

Opens (or reuses) the GUI window, runs the race visibly, saves a PNG screenshot, and returns JSON + `screenshotPath`:

```bash
render-race run \
  --url https://example.com/feed \
  --variant "baseline" \
  --variant "canary:x-tt-env=ppe_demo" \
  --stop fcp \
  --ui --screenshot /tmp/render-race.png \
  --json
```

You can also capture the currently open GUI at any time:

```bash
render-race screenshot /tmp/current.png --json
```

### 3. Prepare GUI for Human to Click Start

Configures all URLs, headers, cache, network jitter, and stop condition in the GUI without starting the race, handing control to the user:

```bash
render-race prepare \
  --url https://example.com/feed \
  --variant "baseline" \
  --variant "canary:x-tt-env=ppe_demo" \
  --stop "selector:.feed-card" \
  --network fast-3g --jitter 30 \
  --no-cache \
  --json
```

After the user clicks Start in the GUI, read their completed results directly without OCR:

```bash
render-race last --json
render-race last --include-headers --json
```

## Key Flags

- `--variant "<name>[:Key=Val,Key2=Val2]"` — repeatable; add `@https://...` before `:` to bind a variant to a different URL.
- `--chrome-profile <name|dir|auto>` — auto-discover and import auth state (`cookies` + `localStorage`) from a local Chrome profile (requires `divebell` or `bytedbrowser` on `PATH`; run `render-race profiles --json` to list available profiles).
- `--state <storageState.json>` — inject cookies and `localStorage` from a Playwright / Divebell `storageState` JSON file into all isolated slots.
- `--stop` — `fcp` (default), `lcp`, `ttfb`, `dcl`, `load`, `selector:<css>`, or `expr:<js>`.
- `--network` — `none`, `4g`, `fast-3g`, `slow-3g`; add `--jitter <percent>` for synchronized fluctuation.
- `--no-cache` (default) or `--cache` (add `--warmup` to populate each variant's cache once before the timed race).
- `--header-scope` — `same-site` (default, prevents CDN CORS errors), `document-only`, or `all`.

## Reading Results & Troubleshooting

- Compare `winner`, `results[].stoppedAtMs`, `results[].deltaMs`, `results[].htmlTransferBytes` (compressed wire size), and `results[].htmlRawBytes` (uncompressed HTML size).
- For authenticated pages, first check `render-race profiles --json` and pass `--chrome-profile <name|dir|auto>`, or pass `--state <storageState.json>`. If neither is available and `httpStatus` redirects to a login page, run `render-race prepare ...` and ask the user to select a Chrome Profile or sign in via the GUI key icon.
