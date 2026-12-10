#!/usr/bin/env node
import { spawn } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { fileURLToPath } from 'url'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const PROJECT_ROOT = path.resolve(__dirname, '..')
const MAIN_ENTRY = path.join(PROJECT_ROOT, 'out', 'main', 'index.js')
const SKILL_PATH = path.join(PROJECT_ROOT, 'skills', 'render-race', 'SKILL.md')
const DATA_DIR = path.join(os.homedir(), '.render-race')
const DEFAULT_BRIDGE_FILE = path.join(DATA_DIR, 'bridge.json')
const LAST_RUN_FILE = path.join(DATA_DIR, 'last-run.json')

const NETWORK_PRESETS = {
  none: { preset: 'none', latencyMs: 0, downloadKbps: 0, uploadKbps: 0 },
  '4g': { preset: '4g', latencyMs: 40, downloadKbps: 12000, uploadKbps: 4000 },
  'fast-3g': { preset: 'fast-3g', latencyMs: 150, downloadKbps: 1600, uploadKbps: 750 },
  'slow-3g': { preset: 'slow-3g', latencyMs: 400, downloadKbps: 400, uploadKbps: 200 }
}

const HELP_TEXT = `Render Race — Side-by-side Chromium render benchmark CLI & GUI controller

Usage:
  render-race run [options]         Run a simultaneous race and return metrics
  render-race prepare [options]     Configure the GUI with slots & settings, wait for user to click Start
  render-race screenshot [path]     Capture PNG screenshot of the currently open GUI window
  render-race last [options]        Read the latest completed race result (from GUI or CLI)
  render-race profiles [--json]     Discover local Chrome profiles available for auth import
  render-race skill                 Print the absolute path to the bundled agent SKILL.md

Common options (run & prepare):
  --url <url>                       Target URL (repeatable)
  --variant <spec>                  Variant slot (repeatable):
                                      "baseline"
                                      "canary:x-tt-env=ppe_demo,x-use-ppe=1"
                                      "mobile@https://m.example.com:x-env=1"
  --config <file.json>              Load slots & global config from a JSON file
  --state <storageState.json>       Inject cookies & localStorage (Playwright / Divebell format)
  --chrome-profile <name|dir|auto>  Import auth state from a local Chrome profile (cached 24h)
  --refresh-profile                 Bypass local profile cache and re-extract from Chrome
  --header-scope <scope>            same-site (default) | document-only | all
  --stop <condition>                fcp (default) | lcp | ttfb | dcl | load |
                                    selector:<css> | expr:<js>
  --timeout <ms>                    Max wait per run in ms (default: 30000)
  --network <preset>                none (default) | 4g | fast-3g | slow-3g
  --latency <ms>                    Custom base RTT latency in ms
  --download <kbps>                 Custom download throughput in Kbps (0 = unlimited)
  --upload <kbps>                   Custom upload throughput in Kbps (0 = unlimited)
  --jitter <percent>                Enable synchronized network jitter (±%, e.g. 35)
  --jitter-interval <ms>            Jitter update interval in ms (default: 250)
  --cache / --no-cache              Allow or disable HTTP cache (default: --no-cache)
  --warmup                          With --cache, warm up each slot once before timed race
  --mobile                          Use 390px mobile viewport width

Run-only options:
  --ui                              Run visibly inside the GUI window (stays open by default)
  --auto-close                      Close the GUI automatically after --ui run finishes
  --screenshot <path.png>           Save PNG screenshot right after race completes
  --include-headers                 Include full request/response headers in JSON output

Output options:
  --json                            Output strict machine-readable JSON to stdout
  -h, --help                        Show help
`

class CliError extends Error {
  constructor(code, message, hint) {
    super(message)
    this.code = code
    this.hint = hint
  }
}

function makeId(prefix) {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

function normalizeUrl(raw) {
  const trimmed = String(raw || '').trim()
  if (!trimmed) return null
  try {
    return new URL(/^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`).toString()
  } catch {
    return null
  }
}

function parseStopCondition(raw, timeoutMs) {
  const val = String(raw || 'fcp').trim()
  const lower = val.toLowerCase()
  if (['fcp', 'lcp', 'ttfb', 'dcl', 'load'].includes(lower)) {
    return { type: lower, requireVisible: true, timeoutMs }
  }
  if (lower.startsWith('selector:')) {
    const selector = val.slice('selector:'.length).trim()
    if (!selector) {
      throw new CliError(
        'INVALID_STOP_CONDITION',
        'Empty CSS selector in --stop',
        'Example: --stop "selector:.feed-card"'
      )
    }
    return { type: 'selector', selector, requireVisible: true, timeoutMs }
  }
  if (lower.startsWith('expr:')) {
    const expression = val.slice('expr:'.length).trim()
    if (!expression) {
      throw new CliError(
        'INVALID_STOP_CONDITION',
        'Empty JS expression in --stop',
        'Example: --stop "expr:window.__READY__ === true"'
      )
    }
    return { type: 'expression', expression, timeoutMs }
  }
  throw new CliError(
    'INVALID_STOP_CONDITION',
    `Unsupported stop condition: "${val}"`,
    'Use one of: fcp, lcp, ttfb, dcl, load, selector:<css>, expr:<js>'
  )
}

function parseVariantSpec(spec, defaultUrl, headerScope) {
  const raw = String(spec || '').trim()
  if (!raw) {
    throw new CliError(
      'INVALID_VARIANT',
      'Empty --variant specification',
      'Example: --variant "canary:x-tt-env=ppe_demo,x-use-ppe=1"'
    )
  }

  let head = raw
  let headerPart = ''

  // Handle optional inline URL: "name@https://host/path:k=v,k2=v2"
  const atIdx = raw.indexOf('@')
  let explicitUrl = null
  if (atIdx > 0 && /^https?:\/\//i.test(raw.slice(atIdx + 1))) {
    const name = raw.slice(0, atIdx).trim()
    const afterAt = raw.slice(atIdx + 1)
    // Find first ":" after scheme+authority+path that precedes a "key=val" segment
    const match = afterAt.match(/^(https?:\/\/[^\s:]+(?::\d+)?(?:\/[^:\s]*)?)(?::(.*))?$/)
    if (!match) {
      throw new CliError(
        'INVALID_VARIANT',
        `Cannot parse URL in --variant "${raw}"`,
        'Format: "name@https://example.com/path:Key=Val"'
      )
    }
    explicitUrl = normalizeUrl(match[1])
    headerPart = (match[2] || '').trim()
    head = name
  } else {
    const colonIdx = raw.indexOf(':')
    if (colonIdx > 0) {
      head = raw.slice(0, colonIdx).trim()
      headerPart = raw.slice(colonIdx + 1).trim()
    }
  }

  const targetUrl = explicitUrl || defaultUrl
  if (!targetUrl) {
    throw new CliError(
      'MISSING_URL',
      `Variant "${head}" has no URL`,
      'Pass --url https://example.com or use --variant "name@https://example.com:Key=Val"'
    )
  }

  const headers = []
  if (headerPart) {
    for (const pair of headerPart.split(',')) {
      const trimmed = pair.trim()
      if (!trimmed) continue
      const eqIdx = trimmed.indexOf('=')
      if (eqIdx <= 0) {
        throw new CliError(
          'INVALID_HEADER',
          `Invalid header pair "${trimmed}" in variant "${head}"`,
          'Use comma-separated Key=Value pairs, e.g. --variant "canary:x-tt-env=ppe_demo,x-use-ppe=1"'
        )
      }
      headers.push({
        id: makeId('hdr'),
        key: trimmed.slice(0, eqIdx).trim(),
        value: trimmed.slice(eqIdx + 1).trim(),
        enabled: true
      })
    }
  }

  return {
    name: head || 'variant',
    url: targetUrl,
    headers,
    headerScope
  }
}

function parseFlags(argv) {
  const positional = []
  const urls = []
  const variants = []
  const opts = {
    json: false,
    help: false,
    ui: false,
    autoClose: false,
    includeHeaders: false,
    allowCache: false,
    warmUpFirst: false,
    mobile: false,
    headerScope: 'same-site',
    stop: 'fcp',
    timeoutMs: 30000,
    networkPreset: 'none',
    latencyMs: null,
    downloadKbps: null,
    uploadKbps: null,
    jitterPercent: null,
    jitterIntervalMs: 250,
    screenshotPath: null,
    configPath: null,
    stateFilePath: null,
    chromeProfile: null,
    refreshProfile: false
  }

  const takeValue = (i, flag) => {
    if (i + 1 >= argv.length) {
      throw new CliError('MISSING_ARG_VALUE', `Missing value for ${flag}`, `Provide a value after ${flag}`)
    }
    return argv[i + 1]
  }

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (arg === '-h' || arg === '--help') {
      opts.help = true
    } else if (arg === '--json') {
      opts.json = true
    } else if (arg === '--ui') {
      opts.ui = true
    } else if (arg === '--keep-open') {
      opts.autoClose = false
    } else if (arg === '--auto-close') {
      opts.autoClose = true
    } else if (arg === '--include-headers') {
      opts.includeHeaders = true
    } else if (arg === '--cache') {
      opts.allowCache = true
    } else if (arg === '--no-cache') {
      opts.allowCache = false
    } else if (arg === '--warmup') {
      opts.warmUpFirst = true
    } else if (arg === '--mobile') {
      opts.mobile = true
    } else if (arg === '--url') {
      urls.push(takeValue(i++, arg))
    } else if (arg === '--variant') {
      variants.push(takeValue(i++, arg))
    } else if (arg === '--config') {
      opts.configPath = takeValue(i++, arg)
    } else if (arg === '--state') {
      opts.stateFilePath = takeValue(i++, arg)
    } else if (arg === '--chrome-profile') {
      opts.chromeProfile = takeValue(i++, arg)
    } else if (arg === '--refresh-profile') {
      opts.refreshProfile = true
    } else if (arg === '--header-scope') {
      opts.headerScope = takeValue(i++, arg)
    } else if (arg === '--stop') {
      opts.stop = takeValue(i++, arg)
    } else if (arg === '--timeout') {
      opts.timeoutMs = Number(takeValue(i++, arg))
    } else if (arg === '--network') {
      opts.networkPreset = takeValue(i++, arg).toLowerCase()
    } else if (arg === '--latency') {
      opts.latencyMs = Number(takeValue(i++, arg))
    } else if (arg === '--download') {
      opts.downloadKbps = Number(takeValue(i++, arg))
    } else if (arg === '--upload') {
      opts.uploadKbps = Number(takeValue(i++, arg))
    } else if (arg === '--jitter') {
      opts.jitterPercent = Number(takeValue(i++, arg))
    } else if (arg === '--jitter-interval') {
      opts.jitterIntervalMs = Number(takeValue(i++, arg))
    } else if (arg === '--screenshot') {
      opts.screenshotPath = takeValue(i++, arg)
    } else if (arg.startsWith('-')) {
      throw new CliError('UNKNOWN_FLAG', `Unknown option: ${arg}`, 'Run "render-race --help" to see valid options')
    } else {
      positional.push(arg)
    }
  }

  return { positional, urls, variants, opts }
}

function validateStateFilePath(rawPath) {
  if (!rawPath) return undefined
  const resolved = path.resolve(rawPath)
  if (!fs.existsSync(resolved)) {
    throw new CliError(
      'STATE_FILE_NOT_FOUND',
      `Storage state file not found: ${resolved}`,
      'Pass a valid Playwright / bytedbrowser storageState JSON file via --state <path>'
    )
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('Root must be a JSON object')
    }
  } catch (err) {
    throw new CliError(
      'INVALID_STATE_FILE',
      `Invalid JSON in --state file: ${err?.message || resolved}`,
      'Expected standard storageState JSON with { "cookies": [...], "origins": [...] }'
    )
  }
  return resolved
}

function buildConfigPayload(urls, variants, opts) {
  if (opts.configPath) {
    const resolved = path.resolve(opts.configPath)
    if (!fs.existsSync(resolved)) {
      throw new CliError('CONFIG_NOT_FOUND', `Config file not found: ${resolved}`, 'Check the --config file path')
    }
    const raw = JSON.parse(fs.readFileSync(resolved, 'utf8'))
    const urlMap = new Map()
    const ensureUrl = (u) => {
      const norm = normalizeUrl(u)
      if (!norm) throw new CliError('INVALID_URL', `Invalid URL in config: ${u}`, 'Provide full http(s) URLs')
      if (!urlMap.has(norm)) urlMap.set(norm, { id: makeId('url'), url: norm })
      return urlMap.get(norm)
    }
    for (const u of raw.urls || []) ensureUrl(u)

    const rawSlots = Array.isArray(raw.slots) ? raw.slots : []
    if (rawSlots.length === 0) {
      throw new CliError('INVALID_CONFIG', 'Config JSON must contain a non-empty "slots" array', 'Add at least one slot object with { name, url, headers }')
    }

    const slots = rawSlots.map((s, idx) => {
      const uItem = ensureUrl(s.url || (raw.urls && raw.urls[0]))
      const headers = []
      if (Array.isArray(s.headers)) {
        for (const h of s.headers) {
          if (h?.key) headers.push({ id: makeId('hdr'), key: String(h.key), value: String(h.value ?? ''), enabled: h.enabled !== false })
        }
      } else if (s.headers && typeof s.headers === 'object') {
        for (const [k, v] of Object.entries(s.headers)) {
          headers.push({ id: makeId('hdr'), key: k, value: String(v ?? ''), enabled: true })
        }
      }
      return {
        id: s.id || makeId(`slot${idx + 1}`),
        name: s.name || `Variant ${idx + 1}`,
        urlId: uItem.id,
        url: uItem.url,
        headers,
        headerScope: s.headerScope || opts.headerScope || 'same-site',
        enabled: s.enabled !== false
      }
    })

    const netIn = raw.network || {}
    const presetKey = netIn.preset || 'none'
    const presetBase = NETWORK_PRESETS[presetKey] || NETWORK_PRESETS.none
    const jitterPct = typeof netIn.jitterPercent === 'number' ? netIn.jitterPercent : 0

    return {
      urlPool: Array.from(urlMap.values()),
      slots,
      warmUpFirst: Boolean(raw.warmUpFirst ?? opts.warmUpFirst),
      stateFilePath: validateStateFilePath(opts.stateFilePath || raw.stateFile),
      chromeProfile: opts.chromeProfile || raw.chromeProfile || undefined,
      refreshProfile: Boolean(opts.refreshProfile || raw.refreshProfile),
      globalConfig: {
        allowCache: Boolean(raw.allowCache ?? opts.allowCache),
        viewportMode: raw.viewportMode || (opts.mobile ? 'mobile' : 'auto'),
        network: {
          preset: NETWORK_PRESETS[presetKey] ? presetKey : 'custom',
          latencyMs: typeof netIn.latencyMs === 'number' ? netIn.latencyMs : presetBase.latencyMs,
          downloadKbps: typeof netIn.downloadKbps === 'number' ? netIn.downloadKbps : presetBase.downloadKbps,
          uploadKbps: typeof netIn.uploadKbps === 'number' ? netIn.uploadKbps : presetBase.uploadKbps,
          jitterEnabled: Boolean(netIn.jitterEnabled ?? jitterPct > 0),
          jitterPercent: jitterPct > 0 ? jitterPct : 35,
          jitterIntervalMs: typeof netIn.jitterIntervalMs === 'number' ? netIn.jitterIntervalMs : 250
        },
        stopCondition: parseStopCondition(raw.stop || opts.stop, Number(raw.timeoutMs || opts.timeoutMs || 30000))
      }
    }
  }

  if (!['same-site', 'document-only', 'all'].includes(opts.headerScope)) {
    throw new CliError(
      'INVALID_HEADER_SCOPE',
      `Invalid --header-scope: "${opts.headerScope}"`,
      'Use one of: same-site, document-only, all'
    )
  }

  const urlMap = new Map()
  const normalizedUrls = []
  for (const rawUrl of urls) {
    const norm = normalizeUrl(rawUrl)
    if (!norm) {
      throw new CliError('INVALID_URL', `Invalid URL: "${rawUrl}"`, 'Example: --url https://example.com')
    }
    if (!urlMap.has(norm)) {
      urlMap.set(norm, { id: makeId('url'), url: norm })
    }
    normalizedUrls.push(norm)
  }

  const slots = []
  if (variants.length > 0) {
    const defaultUrl = normalizedUrls[0] || null
    for (let i = 0; i < variants.length; i++) {
      const parsed = parseVariantSpec(variants[i], defaultUrl, opts.headerScope)
      if (!urlMap.has(parsed.url)) {
        urlMap.set(parsed.url, { id: makeId('url'), url: parsed.url })
      }
      const uItem = urlMap.get(parsed.url)
      slots.push({
        id: makeId(`slot${i + 1}`),
        name: parsed.name,
        urlId: uItem.id,
        url: uItem.url,
        headers: parsed.headers,
        headerScope: parsed.headerScope,
        enabled: true
      })
    }
  } else if (normalizedUrls.length > 0) {
    for (let i = 0; i < normalizedUrls.length; i++) {
      const u = normalizedUrls[i]
      const uItem = urlMap.get(u)
      let hostLabel = `URL ${i + 1}`
      try {
        hostLabel = new URL(u).host
      } catch {}
      slots.push({
        id: makeId(`slot${i + 1}`),
        name: normalizedUrls.length > 1 ? hostLabel : 'Default',
        urlId: uItem.id,
        url: uItem.url,
        headers: [],
        headerScope: opts.headerScope,
        enabled: true
      })
    }
  } else {
    throw new CliError(
      'MISSING_URL',
      'At least one --url or --config is required',
      'Example: render-race run --url https://example.com --variant "baseline" --variant "canary:x-tt-env=ppe_demo" --json'
    )
  }

  if (!NETWORK_PRESETS[opts.networkPreset]) {
    throw new CliError(
      'INVALID_NETWORK',
      `Unknown network preset: "${opts.networkPreset}"`,
      'Use one of: none, 4g, fast-3g, slow-3g'
    )
  }

  const baseNet = NETWORK_PRESETS[opts.networkPreset]
  const hasCustomNet =
    opts.latencyMs !== null || opts.downloadKbps !== null || opts.uploadKbps !== null
  const jitterEnabled = opts.jitterPercent !== null && opts.jitterPercent > 0

  return {
    urlPool: Array.from(urlMap.values()),
    slots,
    warmUpFirst: opts.warmUpFirst,
    stateFilePath: validateStateFilePath(opts.stateFilePath),
    chromeProfile: opts.chromeProfile || undefined,
    refreshProfile: opts.refreshProfile,
    globalConfig: {
      allowCache: opts.allowCache,
      viewportMode: opts.mobile ? 'mobile' : 'auto',
      network: {
        preset: hasCustomNet ? 'custom' : baseNet.preset,
        latencyMs: opts.latencyMs !== null ? Math.max(0, opts.latencyMs) : baseNet.latencyMs,
        downloadKbps:
          opts.downloadKbps !== null ? Math.max(0, opts.downloadKbps) : baseNet.downloadKbps,
        uploadKbps: opts.uploadKbps !== null ? Math.max(0, opts.uploadKbps) : baseNet.uploadKbps,
        jitterEnabled,
        jitterPercent: jitterEnabled ? Math.min(80, Math.max(5, opts.jitterPercent)) : 35,
        jitterIntervalMs: Math.max(120, opts.jitterIntervalMs || 250)
      },
      stopCondition: parseStopCondition(opts.stop, Math.max(2000, opts.timeoutMs || 30000))
    }
  }
}

function getElectronBinary() {
  const candidates = [
    path.join(PROJECT_ROOT, 'node_modules', '.bin', 'electron'),
    path.join(PROJECT_ROOT, 'node_modules', 'electron', 'dist', 'Electron.app', 'Contents', 'MacOS', 'Electron')
  ]
  for (const c of candidates) {
    if (fs.existsSync(c)) return c
  }
  throw new CliError(
    'ELECTRON_NOT_FOUND',
    'Electron binary not found in project node_modules',
    `Run "pnpm install" inside ${PROJECT_ROOT}`
  )
}

function ensureBuilt() {
  if (!fs.existsSync(MAIN_ENTRY)) {
    throw new CliError(
      'APP_NOT_BUILT',
      `Built Electron entry not found at ${MAIN_ENTRY}`,
      `Run "pnpm build" inside ${PROJECT_ROOT}`
    )
  }
}

async function readAliveBridge(bridgeFile) {
  if (!fs.existsSync(bridgeFile)) return null
  try {
    const meta = JSON.parse(fs.readFileSync(bridgeFile, 'utf8'))
    if (!meta?.port || !meta?.token) return null
    const res = await fetch(`http://127.0.0.1:${meta.port}/health`, {
      headers: { Authorization: `Bearer ${meta.token}` },
      signal: AbortSignal.timeout(1200)
    })
    if (!res.ok) return null
    return meta
  } catch {
    return null
  }
}

async function waitForBridge(bridgeFile, timeoutMs = 15000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const meta = await readAliveBridge(bridgeFile)
    if (meta) return meta
    await new Promise((r) => setTimeout(r, 150))
  }
  throw new CliError(
    'BRIDGE_TIMEOUT',
    'Timed out waiting for Render Race Electron engine to start',
    `Verify the app starts cleanly with "pnpm dev" in ${PROJECT_ROOT}`
  )
}

async function bridgePost(bridge, endpoint, body, timeoutMs = 120000) {
  const res = await fetch(`http://127.0.0.1:${bridge.port}${endpoint}`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${bridge.token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs)
  })
  const data = await res.json()
  if (!res.ok) {
    throw new CliError(data.code || 'BRIDGE_ERROR', data.message || `HTTP ${res.status}`, data.hint)
  }
  return data
}

function spawnElectron({ headless, bridgeFile, userDataDir, detached }) {
  ensureBuilt()
  const electronBin = getElectronBinary()
  const args = [PROJECT_ROOT]
  if (headless) args.push('--headless')
  if (bridgeFile) args.push(`--bridge-file=${bridgeFile}`)
  if (userDataDir) args.push(`--user-data-dir=${userDataDir}`)

  const child = spawn(electronBin, args, {
    cwd: PROJECT_ROOT,
    detached,
    stdio: 'ignore',
    env: { ...process.env }
  })
  if (detached) {
    child.unref()
  }
  return child
}

function formatBytes(b) {
  if (!b || b <= 0) return '0 B'
  if (b < 1024) return `${b} B`
  const kb = b / 1024
  if (kb < 1024) return `${kb.toFixed(1)} KB`
  return `${(kb / 1024).toFixed(2)} MB`
}

function printHumanSummary(summary) {
  console.log(
    `Render Race (${summary.stopCondition?.type?.toUpperCase() || 'FCP'} · cache=${summary.cache} · network=${summary.network?.preset || 'none'}${summary.network?.jitterEnabled ? ` ±${summary.network.jitterPercent}%` : ''})`
  )
  for (const r of summary.results || []) {
    const timeStr = r.stoppedAtMs !== null ? `${r.stoppedAtMs}ms` : r.status
    const badge = r.isWinner ? ' [WINNER]' : r.deltaMs !== null && r.deltaMs > 0 ? ` (+${r.deltaMs}ms)` : ''
    console.log(
      `  - ${r.name}: ${timeStr}${badge} | TTFB ${r.ttfbMs ?? '-'}ms | HTML ${formatBytes(r.htmlTransferBytes)} / raw ${formatBytes(r.htmlRawBytes)} | HTTP ${r.httpStatus ?? '-'}`
    )
  }
  if (summary.screenshotPath) {
    console.log(`Screenshot: ${summary.screenshotPath}`)
  }
}

async function cmdPrepare(urls, variants, opts) {
  const config = buildConfigPayload(urls, variants, opts)
  let bridge = await readAliveBridge(DEFAULT_BRIDGE_FILE)
  if (!bridge) {
    spawnElectron({ headless: false, bridgeFile: DEFAULT_BRIDGE_FILE, detached: true })
    bridge = await waitForBridge(DEFAULT_BRIDGE_FILE)
  }

  const res = await bridgePost(bridge, '/prepare', config, config.chromeProfile ? 65000 : 20000)
  if (opts.json) {
    console.log(JSON.stringify(res, null, 2))
  } else {
    console.log(`GUI ready with ${res.slotCount} container(s). Click "开始渲染" in the Render Race window.`)
    for (const s of res.slots) {
      console.log(`  - ${s.name}: ${s.url}`)
    }
  }
}

async function cmdRun(urls, variants, opts) {
  const config = buildConfigPayload(urls, variants, opts)

  if (opts.ui) {
    let bridge = await readAliveBridge(DEFAULT_BRIDGE_FILE)
    let launchedByCli = false
    if (!bridge) {
      spawnElectron({ headless: false, bridgeFile: DEFAULT_BRIDGE_FILE, detached: true })
      bridge = await waitForBridge(DEFAULT_BRIDGE_FILE)
      launchedByCli = true
    }

    const result = await bridgePost(
      bridge,
      '/run',
      {
        config,
        clearCacheBeforeRun: !config.globalConfig.allowCache,
        warmUpFirst: config.globalConfig.allowCache && config.warmUpFirst,
        screenshotPath: opts.screenshotPath ? path.resolve(opts.screenshotPath) : undefined,
        includeHeaders: opts.includeHeaders
      },
      Math.max(45000, (config.globalConfig.stopCondition.timeoutMs || 30000) + 25000)
    )

    if (launchedByCli && opts.autoClose) {
      await bridgePost(bridge, '/quit', {}).catch(() => {})
    }

    if (opts.json) {
      console.log(JSON.stringify(result, null, 2))
    } else {
      printHumanSummary(result)
    }
    return
  }

  // Headless one-shot isolated run (never touches an already-open GUI window)
  const runSuffix = `${process.pid}-${Date.now()}`
  const tmpBridgeFile = path.join(os.tmpdir(), `render-race-headless-${runSuffix}.json`)
  const tmpUserDataDir = path.join(os.tmpdir(), `render-race-profile-${runSuffix}`)
  const child = spawnElectron({
    headless: true,
    bridgeFile: tmpBridgeFile,
    userDataDir: tmpUserDataDir,
    detached: false
  })

  try {
    const bridge = await waitForBridge(tmpBridgeFile, 20000)
    const result = await bridgePost(
      bridge,
      '/run',
      {
        config,
        clearCacheBeforeRun: !config.globalConfig.allowCache,
        warmUpFirst: config.globalConfig.allowCache && config.warmUpFirst,
        screenshotPath: opts.screenshotPath ? path.resolve(opts.screenshotPath) : undefined,
        includeHeaders: opts.includeHeaders
      },
      Math.max(45000, (config.globalConfig.stopCondition.timeoutMs || 30000) + 25000)
    )

    await bridgePost(bridge, '/quit', {}).catch(() => {})

    if (opts.json) {
      console.log(JSON.stringify(result, null, 2))
    } else {
      printHumanSummary(result)
    }
  } finally {
    setTimeout(() => {
      try {
        child.kill('SIGTERM')
      } catch {}
      try {
        fs.rmSync(tmpUserDataDir, { recursive: true, force: true })
      } catch {}
    }, 350).unref()
    try {
      if (fs.existsSync(tmpBridgeFile)) fs.unlinkSync(tmpBridgeFile)
    } catch {}
  }
}

async function cmdScreenshot(positional, opts) {
  const outputPath =
    positional[1] ||
    opts.screenshotPath ||
    path.join(os.tmpdir(), `render-race-${Date.now()}.png`)

  const bridge = await readAliveBridge(DEFAULT_BRIDGE_FILE)
  if (!bridge) {
    throw new CliError(
      'GUI_NOT_RUNNING',
      'No active Render Race GUI window found',
      'Open the GUI first using "render-race prepare ..." or "render-race run ... --ui"'
    )
  }

  const res = await bridgePost(bridge, '/screenshot', { outputPath: path.resolve(outputPath) })
  if (opts.json) {
    console.log(JSON.stringify(res, null, 2))
  } else {
    console.log(`Saved screenshot: ${res.path}`)
  }
}

function discoverLocalChromeProfiles() {
  const home = os.homedir()
  let userDataDir = null
  if (process.platform === 'darwin') {
    userDataDir = path.join(home, 'Library', 'Application Support', 'Google', 'Chrome')
  } else if (process.platform === 'win32' && process.env.LOCALAPPDATA) {
    userDataDir = path.join(process.env.LOCALAPPDATA, 'Google', 'Chrome', 'User Data')
  } else {
    const xdg = process.env.XDG_CONFIG_HOME || path.join(home, '.config')
    userDataDir = path.join(xdg, 'google-chrome')
  }

  const profiles = []
  if (userDataDir && fs.existsSync(path.join(userDataDir, 'Local State'))) {
    try {
      const raw = JSON.parse(fs.readFileSync(path.join(userDataDir, 'Local State'), 'utf8'))
      const lastUsed = raw?.profile?.last_used || ''
      const infoCache = raw?.profile?.info_cache || {}
      for (const [directory, meta] of Object.entries(infoCache)) {
        if (!meta || typeof meta !== 'object') continue
        const fullDir = path.join(userDataDir, directory)
        if (!fs.existsSync(fullDir)) continue
        profiles.push({
          directory,
          name: meta.name || meta.gaia_name || directory,
          userName: meta.user_name || undefined,
          isLastUsed: directory === lastUsed,
          activeTime: typeof meta.active_time === 'number' ? meta.active_time : -Infinity
        })
      }
      profiles.sort((a, b) => (a.isLastUsed !== b.isLastUsed ? (a.isLastUsed ? -1 : 1) : b.activeTime - a.activeTime))
    } catch {}
  }

  return profiles.map(({ activeTime: _at, ...p }) => p)
}

function cmdProfiles(opts) {
  const profiles = discoverLocalChromeProfiles()
  if (opts.json) {
    console.log(JSON.stringify({ ok: true, profiles }, null, 2))
    return
  }
  if (profiles.length === 0) {
    console.log('No local Chrome profiles found.')
    return
  }
  for (const p of profiles) {
    console.log(`  - ${p.directory}: ${p.name}${p.userName ? ` (${p.userName})` : ''}${p.isLastUsed ? ' [last-used]' : ''}`)
  }
}

function cmdLast(opts) {
  if (!fs.existsSync(LAST_RUN_FILE)) {
    throw new CliError(
      'NO_LAST_RUN',
      'No completed race found yet',
      'Run "render-race run --url https://example.com --json" or click Start in the GUI first'
    )
  }
  const summary = JSON.parse(fs.readFileSync(LAST_RUN_FILE, 'utf8'))
  const output = opts.includeHeaders
    ? summary
    : {
        ...summary,
        results: (summary.results || []).map((r) => {
          const { requestHeaders: _req, responseHeaders: _res, ...rest } = r
          return rest
        })
      }

  if (opts.json) {
    console.log(JSON.stringify(output, null, 2))
  } else {
    printHumanSummary(output)
  }
}

async function main() {
  const { positional, urls, variants, opts } = parseFlags(process.argv.slice(2))
  const cmd = positional[0]

  if (opts.help || !cmd) {
    console.log(HELP_TEXT)
    process.exit(0)
  }

  if (cmd === 'skill') {
    if (opts.json) {
      console.log(JSON.stringify({ ok: true, path: SKILL_PATH }))
    } else {
      console.log(SKILL_PATH)
    }
    return
  }

  if (cmd === 'prepare') {
    await cmdPrepare(urls, variants, opts)
    return
  }

  if (cmd === 'run') {
    await cmdRun(urls, variants, opts)
    return
  }

  if (cmd === 'screenshot') {
    await cmdScreenshot(positional, opts)
    return
  }

  if (cmd === 'last') {
    cmdLast(opts)
    return
  }

  if (cmd === 'profiles') {
    cmdProfiles(opts)
    return
  }

  throw new CliError(
    'UNKNOWN_COMMAND',
    `Unknown command: "${cmd}"`,
    'Valid commands: run, prepare, screenshot, last, profiles, skill'
  )
}

main().catch((err) => {
  const wantsJson = process.argv.includes('--json')
  const code = err?.code || 'CLI_ERROR'
  const message = err?.message || String(err)
  const hint = err?.hint || undefined
  if (wantsJson) {
    console.log(JSON.stringify({ ok: false, code, message, ...(hint ? { hint } : {}) }, null, 2))
  } else {
    console.error(`Error [${code}]: ${message}`)
    if (hint) console.error(`Hint: ${hint}`)
  }
  process.exit(1)
})
