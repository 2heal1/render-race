---
name: render-race
description: >-
  Use Render Race to run side-by-side Chromium rendering benchmarks comparing multiple URLs
  or the same URL with different request headers (canary / small-traffic lanes such as x-tt-env),
  under uniform cache control, synchronized network throttling/jitter, precision stop timers
  (FCP/LCP/TTFB/DCL/Load/CSS selector/JS expression), and HTML transfer/raw payload size telemetry.
  Activate whenever the user wants to compare rendering speed or HTML size across headers/URLs,
  test small-traffic/SSR performance (小流量/泳道首屏对比、弱网波动测试、有缓存/无缓存对比),
  capture side-by-side render screenshots, pre-configure the Render Race GUI for manual click-to-run,
  or inspect the latest Render Race run results.
---

# Render Race Skill

Use the `render-race` CLI to run side-by-side Chromium render benchmarks, capture visual comparisons, or prepare the Render Race desktop GUI for the user.

Always pass `--json` for machine-readable output.

## 3 Core Workflows

### 1. Silent Headless Comparison (Agent-Only)

Runs isolated hidden Chromium viewports (does not disturb any open GUI window), returns exact metrics JSON, and exits cleanly:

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

Opens (or reuses) the GUI window, runs visibly, saves a PNG screenshot, and returns JSON with `screenshotPath`:

```bash
render-race run \
  --url https://example.com/feed \
  --variant "baseline" \
  --variant "canary:x-tt-env=ppe_demo" \
  --stop fcp \
  --ui --screenshot /tmp/render-race.png \
  --json
```

Capture the currently open GUI at any time:

```bash
render-race screenshot /tmp/current.png --json
```

### 3. Prepare GUI for Human Click-to-Run

Populates all URLs, variant headers, cache mode, network jitter, and stop condition in the GUI **without starting the race**, leaving the window ready for the user to click Start:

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

After the user runs the race in the GUI, read their completed results directly without screenshots or OCR:

```bash
render-race last --json
render-race last --include-headers --json
```

## Key Flags

- `--variant "<name>[:Key=Val,Key2=Val2]"` — repeatable; add `@https://...` before `:` to bind a variant to a different URL.
- `--chrome-profile <name|dir|auto>` — auto-discover and import live auth state (`cookies` + `localStorage`) from a local Chrome profile (requires `divebell` or `bytedbrowser` on `PATH`; check available profiles via `render-race profiles --json`).
- `--state <storageState.json>` — inject cookies and `localStorage` from a Playwright / Divebell `storageState` JSON file into all isolated slots.
- `--stop` — `fcp` (default), `lcp`, `ttfb`, `dcl`, `load`, `selector:<css>`, or `expr:<js>`.
- `--network` — `none`, `4g`, `fast-3g`, `slow-3g`; add `--jitter <percent>` for synchronized fluctuation.
- `--no-cache` (default) or `--cache` (add `--warmup` to populate each variant's cache once before the timed race).
- `--header-scope` — `same-site` (default, prevents CDN CORS errors), `document-only`, or `all`.

## Verification & Troubleshooting

- Verify `ok: true` and compare `winner`, `results[].stoppedAtMs`, `results[].deltaMs`, `results[].htmlTransferBytes` (compressed wire bytes), and `results[].htmlRawBytes` (decoded HTML bytes).
- For authenticated pages, first run `render-race profiles --json` and pass `--chrome-profile <name|dir|auto>`, or pass `--state <storageState.json>`. If still redirected to login (`httpStatus` 302/401), run `render-race prepare ...` and ask the user to sign in or import auth via the GUI key icon.
- If `render-race` reports `APP_NOT_BUILT`, run `pnpm build` in the `render-race` repo directory first.
