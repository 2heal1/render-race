import React, { useEffect, useMemo, useState } from 'react'
import {
  Activity,
  ChevronDown,
  ChevronUp,
  Eraser,
  Flame,
  Gauge,
  Globe,
  Monitor,
  Play,
  Plus,
  Smartphone,
  Square,
  Timer,
  UserRound,
  X
} from 'lucide-react'
import type {
  GlobalAuthState,
  GlobalRaceConfig,
  HeaderEntry,
  HeaderScope,
  LiveNetworkSample,
  RaceStateEvent,
  SlotConfig,
  SlotMetrics,
  UrlItem
} from '../../shared/types'
import { NETWORK_PRESETS, STOP_CONDITION_OPTIONS } from '../../shared/presets'
import { formatShortUrl, makeId, normalizeUrlInput } from './utils/format'
import { RaceViewportCard } from './components/RaceViewportCard'
import { HeaderEditorModal } from './components/HeaderEditorModal'
import { NetworkPopover } from './components/NetworkPopover'
import { StopConditionPopover } from './components/StopConditionPopover'
import { AuthSyncModal } from './components/AuthSyncModal'
import { MetricsInspectorModal } from './components/MetricsInspectorModal'

const STORAGE_KEY = 'render-race:v1:state'

interface PersistedState {
  urlPool: UrlItem[]
  slots: SlotConfig[]
  globalConfig: GlobalRaceConfig
  warmUpFirst: boolean
}

function createInitialState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<PersistedState>
      if (parsed.urlPool && parsed.slots && parsed.globalConfig) {
        return {
          urlPool: parsed.urlPool,
          slots: parsed.slots,
          globalConfig: parsed.globalConfig,
          warmUpFirst: Boolean(parsed.warmUpFirst)
        }
      }
    }
  } catch {
    // fallback to defaults
  }

  const defaultUrlId = makeId('url')
  const defaultUrl = 'https://example.com/'

  return {
    urlPool: [{ id: defaultUrlId, url: defaultUrl }],
    slots: [
      {
        id: makeId('slot'),
        name: '对照组',
        urlId: defaultUrlId,
        url: defaultUrl,
        headers: [],
        headerScope: 'same-site',
        enabled: true
      },
      {
        id: makeId('slot'),
        name: '小流量实验组',
        urlId: defaultUrlId,
        url: defaultUrl,
        headers: [
          {
            id: makeId('hdr'),
            key: 'x-tt-env',
            value: 'ppe_demo',
            enabled: true
          }
        ],
        headerScope: 'same-site',
        enabled: true
      }
    ],
    globalConfig: {
      allowCache: false,
      network: {
        preset: 'none',
        latencyMs: 0,
        downloadKbps: 0,
        uploadKbps: 0,
        jitterEnabled: false,
        jitterPercent: 35,
        jitterIntervalMs: 250
      },
      stopCondition: {
        type: 'fcp',
        selector: '',
        requireVisible: true,
        expression: '',
        timeoutMs: 30000
      },
      viewportMode: 'auto'
    },
    warmUpFirst: false
  }
}

export const App: React.FC = () => {
  const initial = useMemo(() => createInitialState(), [])

  const [urlPool, setUrlPool] = useState<UrlItem[]>(initial.urlPool)
  const [slots, setSlots] = useState<SlotConfig[]>(initial.slots)
  const [globalConfig, setGlobalConfig] = useState<GlobalRaceConfig>(initial.globalConfig)
  const [warmUpFirst, setWarmUpFirst] = useState<boolean>(initial.warmUpFirst)
  const [authState, setAuthState] = useState<GlobalAuthState>({ mode: 'none' })

  const [urlInput, setUrlInput] = useState('')
  const [deckOpen, setDeckOpen] = useState(true)

  // Live runtime telemetry
  const [racePhase, setRacePhase] = useState<RaceStateEvent['phase']>('idle')
  const [metricsMap, setMetricsMap] = useState<Record<string, SlotMetrics>>({})
  const [liveNet, setLiveNet] = useState<LiveNetworkSample | null>(null)
  const [cacheFlash, setCacheFlash] = useState(false)

  // Active modals / popovers
  const [editingHeaderSlotId, setEditingHeaderSlotId] = useState<string | null>(null)
  const [inspectingSlotId, setInspectingSlotId] = useState<string | null>(null)
  const [showNetworkPopover, setShowNetworkPopover] = useState(false)
  const [showStopPopover, setShowStopPopover] = useState(false)
  const [showAuthModal, setShowAuthModal] = useState(false)

  // Persist user configuration locally
  useEffect(() => {
    try {
      const data: PersistedState = { urlPool, slots, globalConfig, warmUpFirst }
      localStorage.setItem(STORAGE_KEY, JSON.stringify(data))
    } catch {
      // ignore quota errors
    }
  }, [urlPool, slots, globalConfig, warmUpFirst])

  // Subscribe to Main Process telemetry & external CLI bridge commands
  useEffect(() => {
    const unsubMetrics = window.renderRace.onSlotMetrics((m) => {
      setMetricsMap((prev) => ({ ...prev, [m.slotId]: m }))
    })
    const unsubNet = window.renderRace.onNetworkSample((sample) => {
      setLiveNet(sample)
    })
    const unsubState = window.renderRace.onRaceState((state) => {
      setRacePhase(state.phase)
    })
    const unsubConfig = window.renderRace.onApplyExternalConfig((cfg) => {
      setUrlPool(cfg.urlPool)
      setSlots(cfg.slots)
      setGlobalConfig(cfg.globalConfig)
      setWarmUpFirst(Boolean(cfg.warmUpFirst))
      if (cfg.chromeProfile) {
        setAuthState({
          mode: 'chrome-profile',
          chromeProfile: cfg.chromeProfile,
          chromeProfileName: cfg.chromeProfile
        })
      } else if (cfg.stateFilePath) {
        setAuthState({
          mode: 'state-file',
          stateFilePath: cfg.stateFilePath
        })
      }
      setMetricsMap({})
      setEditingHeaderSlotId(null)
      setInspectingSlotId(null)
      setShowNetworkPopover(false)
      setShowStopPopover(false)
      setShowAuthModal(false)
    })
    return () => {
      unsubMetrics()
      unsubNet()
      unsubState()
      unsubConfig()
    }
  }, [])

  const isRunning = racePhase === 'running' || racePhase === 'preparing' || racePhase === 'warming'

  const handleAddUrls = () => {
    const tokens = urlInput
      .split(/[\s,\n]+/)
      .map((s) => s.trim())
      .filter(Boolean)
    if (tokens.length === 0) return

    const newItems: UrlItem[] = []
    for (const token of tokens) {
      const normalized = normalizeUrlInput(token)
      if (!normalized) continue
      if (
        urlPool.some((u) => u.url === normalized) ||
        newItems.some((u) => u.url === normalized)
      ) {
        continue
      }
      newItems.push({ id: makeId('url'), url: normalized })
    }

    if (newItems.length > 0) {
      setUrlPool((prev) => [...prev, ...newItems])
      // If user currently has no containers, spawn one per newly added URL automatically
      if (slots.length === 0) {
        setSlots(
          newItems.map((item, idx) => ({
            id: makeId('slot'),
            name: `容器 ${idx + 1}`,
            urlId: item.id,
            url: item.url,
            headers: [],
            headerScope: 'same-site',
            enabled: true
          }))
        )
      }
    }
    setUrlInput('')
  }

  const handleSpawnSlotForUrl = (item: UrlItem) => {
    const count = slots.filter((s) => s.url === item.url).length
    const nextSlot: SlotConfig = {
      id: makeId('slot'),
      name: count === 0 ? `容器 ${slots.length + 1}` : `变体 ${count + 1}`,
      urlId: item.id,
      url: item.url,
      headers: [],
      headerScope: 'same-site',
      enabled: true
    }
    setSlots((prev) => [...prev, nextSlot])
  }

  const handleRemoveUrlFromPool = (urlId: string) => {
    setUrlPool((prev) => prev.filter((u) => u.id !== urlId))
  }

  const handleUpdateSlot = (slotId: string, patch: Partial<SlotConfig>) => {
    setSlots((prev) => prev.map((s) => (s.id === slotId ? { ...s, ...patch } : s)))
  }

  const handleCloneSlot = (source: SlotConfig) => {
    const cloned: SlotConfig = {
      ...source,
      id: makeId('slot'),
      name: `${source.name} (副本)`,
      headers: source.headers.map((h) => ({ ...h, id: makeId('hdr') }))
    }
    setSlots((prev) => {
      const idx = prev.findIndex((s) => s.id === source.id)
      const next = [...prev]
      next.splice(idx + 1, 0, cloned)
      return next
    })
  }

  const handleRemoveSlot = (slotId: string) => {
    setSlots((prev) => prev.filter((s) => s.id !== slotId))
    setMetricsMap((prev) => {
      const next = { ...prev }
      delete next[slotId]
      return next
    })
  }

  const handleSaveHeaders = (slotId: string, headers: HeaderEntry[], headerScope: HeaderScope) => {
    handleUpdateSlot(slotId, { headers, headerScope })
  }

  const handleStartRace = async () => {
    if (slots.length === 0) return
    await window.renderRace.startRace({
      slots,
      globalConfig,
      clearCacheBeforeRun: !globalConfig.allowCache,
      warmUpFirst: globalConfig.allowCache && warmUpFirst
    })
  }

  const handleStopRace = async () => {
    await window.renderRace.stopRace()
  }

  const handleClearCaches = async () => {
    await window.renderRace.clearAllCaches(slots.map((s) => s.id))
    setCacheFlash(true)
    setTimeout(() => setCacheFlash(false), 900)
  }

  // Compute fastest completed stop time for winner highlight & deltas
  const fastestMs = useMemo(() => {
    let min: number | undefined
    for (const s of slots) {
      const m = metricsMap[s.id]
      if (m?.status === 'stopped' && typeof m.stoppedAtMs === 'number') {
        if (min === undefined || m.stoppedAtMs < min) {
          min = m.stoppedAtMs
        }
      }
    }
    return min
  }, [slots, metricsMap])

  // Compact label for network pill
  const networkSummary = useMemo(() => {
    if (isRunning && liveNet?.active) {
      const bw =
        liveNet.downloadKbps >= 1000
          ? `${(liveNet.downloadKbps / 1000).toFixed(1)}Mbps`
          : liveNet.downloadKbps > 0
            ? `${liveNet.downloadKbps}Kbps`
            : '不限速'
      return `${liveNet.latencyMs}ms · ${bw}`
    }
    const net = globalConfig.network
    const base =
      net.preset === 'custom'
        ? `${net.latencyMs}ms`
        : NETWORK_PRESETS[net.preset].shortLabel
    return net.jitterEnabled ? `${base} · ±${net.jitterPercent}%` : base
  }, [globalConfig.network, isRunning, liveNet])

  // Compact label for stop condition pill
  const stopSummary = useMemo(() => {
    const sc = globalConfig.stopCondition
    if (sc.type === 'selector') {
      return sc.selector?.trim() ? `元素: ${sc.selector.trim()}` : '元素出现'
    }
    const found = STOP_CONDITION_OPTIONS.find((o) => o.type === sc.type)
    return found?.shortLabel || sc.type.toUpperCase()
  }, [globalConfig.stopCondition])

  // Compact label for global auth / profile pill
  const authSummary = useMemo(() => {
    if (authState.mode === 'chrome-profile') {
      return authState.chromeProfileName || authState.chromeProfile || 'Chrome'
    }
    if (authState.mode === 'state-file') {
      const base = authState.stateFilePath?.split(/[/\\]/).pop() || 'state.json'
      return base
    }
    if (authState.mode === 'login-window') {
      return '已同步 Cookie'
    }
    return 'Profile'
  }, [authState])

  const editingSlot = editingHeaderSlotId
    ? slots.find((s) => s.id === editingHeaderSlotId) || null
    : null
  const inspectingSlot = inspectingSlotId
    ? slots.find((s) => s.id === inspectingSlotId) || null
    : null

  const anySlotHasHeaders = useMemo(
    () => slots.some((s) => s.headers.some((h) => h.enabled && h.key.trim().length > 0)),
    [slots]
  )

  const gridColsClass =
    slots.length <= 1
      ? 'grid-cols-1'
      : slots.length === 2
        ? 'grid-cols-2'
        : slots.length === 3
          ? 'grid-cols-3'
          : slots.length === 4
            ? 'grid-cols-2'
            : 'grid-cols-3'

  return (
    <div className="flex h-screen flex-col" style={{ backgroundColor: 'var(--surface-app)' }}>
      {/* L2 Floating Glass Titlebar & Unified Global Controls */}
      <header
        className="app-drag jo-glass-bar z-20 flex h-[50px] shrink-0 items-center justify-between gap-3 pr-3.5"
        style={{
          paddingLeft: '82px',
          borderBottom: '1px solid var(--border-hairline)'
        }}
      >
        {/* Left: Brand & Collapsible URL Deck Toggle */}
        <div className="app-no-drag flex shrink-0 items-center gap-2">
          <div
            className="flex h-6 w-6 items-center justify-center rounded-[7px]"
            style={{
              backgroundColor: 'var(--action-primary)',
              color: 'var(--action-on-primary)'
            }}
          >
            <Gauge className="h-3.5 w-3.5" />
          </div>
          <span
            className="text-[13px] font-semibold tracking-tight"
            style={{ color: 'var(--text-primary)' }}
          >
            Render Race
          </span>

          <button
            type="button"
            aria-label={deckOpen ? '收起 URL 池' : '展开 URL 池'}
            title={deckOpen ? '收起 URL 配置条以扩大渲染画布' : '展开 URL 配置条'}
            onClick={() => setDeckOpen((v) => !v)}
            className="jo-btn-icon ml-1 h-7 px-2 gap-1 text-[11px]"
          >
            {deckOpen ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            <span>URL ({urlPool.length})</span>
          </button>
        </div>

        {/* Center: Unified Global Controls (Cache / Network Jitter / Stop Condition) */}
        <div className="app-no-drag flex items-center gap-2 overflow-x-auto">
          {/* Cache Segmented Control */}
          <div
            className="inline-flex items-center rounded-full p-0.5"
            style={{
              backgroundColor: 'var(--surface-pill)',
              border: '1px solid var(--border-hairline)'
            }}
          >
            <button
              type="button"
              onClick={() => setGlobalConfig((c) => ({ ...c, allowCache: false }))}
              className="rounded-full px-2.5 py-1 text-[11px] font-medium transition-all cursor-pointer"
              style={{
                backgroundColor: !globalConfig.allowCache
                  ? 'var(--surface-selected)'
                  : 'var(--surface-clear)',
                color: !globalConfig.allowCache ? 'var(--text-primary)' : 'var(--text-secondary)',
                boxShadow: !globalConfig.allowCache ? '0 1px 2px rgba(0,0,0,0.08)' : 'none'
              }}
            >
              无缓存
            </button>
            <button
              type="button"
              onClick={() => setGlobalConfig((c) => ({ ...c, allowCache: true }))}
              className="rounded-full px-2.5 py-1 text-[11px] font-medium transition-all cursor-pointer"
              style={{
                backgroundColor: globalConfig.allowCache
                  ? 'var(--surface-selected)'
                  : 'var(--surface-clear)',
                color: globalConfig.allowCache ? 'var(--text-primary)' : 'var(--text-secondary)',
                boxShadow: globalConfig.allowCache ? '0 1px 2px rgba(0,0,0,0.08)' : 'none'
              }}
            >
              允许缓存
            </button>
          </div>

          {/* Warm-up toggle when allowCache is ON */}
          {globalConfig.allowCache && (
            <button
              type="button"
              onClick={() => setWarmUpFirst((v) => !v)}
              title="开启后先静默预热一轮各自泳道缓存，再正式同时刷新计时"
              className="jo-pill-btn px-2.5 py-1 text-[11px] font-medium"
              style={{
                backgroundColor: warmUpFirst ? 'var(--status-warning-bg)' : 'var(--surface-pill)',
                color: warmUpFirst ? 'var(--status-warning)' : 'var(--text-secondary)',
                border: '1px solid var(--border-hairline)'
              }}
            >
              <Flame className="h-3 w-3" />
              <span>预热</span>
            </button>
          )}

          {/* Clear All Caches icon button */}
          <button
            type="button"
            aria-label="清空全部容器缓存"
            title="清空所有独立容器的浏览器缓存"
            onClick={() => void handleClearCaches()}
            className="jo-btn-icon h-7 w-7"
            style={{
              color: cacheFlash ? 'var(--status-success)' : undefined
            }}
          >
            <Eraser className="h-3.5 w-3.5" />
          </button>

          <div className="h-4 w-px" style={{ backgroundColor: 'var(--border-hairline)' }} />

          {/* Network & Jitter Pill */}
          <button
            type="button"
            onClick={() => setShowNetworkPopover(true)}
            title="统一设置弱网与同步网络波动"
            className="jo-pill-btn px-2.5 py-1 text-[11px] font-medium"
            style={{
              backgroundColor:
                globalConfig.network.preset !== 'none' || globalConfig.network.jitterEnabled
                  ? 'var(--surface-selected)'
                  : 'var(--surface-pill)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-hairline)'
            }}
          >
            <Activity
              className="h-3.5 w-3.5"
              style={{
                color:
                  isRunning && liveNet?.active
                    ? 'var(--status-running)'
                    : 'var(--text-secondary)'
              }}
            />
            <span className="font-mono">{networkSummary}</span>
          </button>

          {/* Stop Condition Pill */}
          <button
            type="button"
            onClick={() => setShowStopPopover(true)}
            title="统一设置计时停止条件 (FCP / LCP / 元素出现等)"
            className="jo-pill-btn max-w-[170px] px-2.5 py-1 text-[11px] font-medium"
            style={{
              backgroundColor: 'var(--surface-pill)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-hairline)'
            }}
          >
            <Timer className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-secondary)' }} />
            <span className="truncate">停: {stopSummary}</span>
          </button>

          {/* Global Auth / Profile Pill (applies across all URLs & containers) */}
          <button
            type="button"
            onClick={() => setShowAuthModal(true)}
            title="全局登录态：选择本机 Chrome Profile 或导入 storageState.json（应用于全部地址和容器）"
            className="jo-pill-btn max-w-[165px] px-2.5 py-1 text-[11px] font-medium"
            style={{
              backgroundColor:
                authState.mode !== 'none' ? 'var(--surface-selected)' : 'var(--surface-pill)',
              color: authState.mode !== 'none' ? 'var(--text-primary)' : 'var(--text-secondary)',
              border:
                authState.mode !== 'none'
                  ? '1px solid var(--border-control)'
                  : '1px solid var(--border-hairline)'
            }}
          >
            {authState.mode !== 'none' ? (
              <span
                className="h-1.5 w-1.5 shrink-0 rounded-full"
                style={{ backgroundColor: 'var(--status-success)' }}
              />
            ) : (
              <UserRound className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-secondary)' }} />
            )}
            <span className="truncate">{authSummary}</span>
          </button>
        </div>

        {/* Right: Viewport Toggle, Primary Run/Stop CTA */}
        <div className="app-no-drag flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            aria-label="切换视口宽度"
            title={
              globalConfig.viewportMode === 'mobile'
                ? '当前: 移动端 390px (点击切换自适应)'
                : '当前: 自适应宽度 (点击切换移动端 390px)'
            }
            onClick={() =>
              setGlobalConfig((c) => ({
                ...c,
                viewportMode: c.viewportMode === 'mobile' ? 'auto' : 'mobile'
              }))
            }
            className="jo-btn-icon h-7 w-7"
          >
            {globalConfig.viewportMode === 'mobile' ? (
              <Smartphone className="h-3.5 w-3.5" />
            ) : (
              <Monitor className="h-3.5 w-3.5" />
            )}
          </button>

          {isRunning ? (
            <button
              type="button"
              onClick={() => void handleStopRace()}
              className="jo-pill-btn ml-1 h-8 px-3.5 text-[12px] font-semibold"
              style={{
                backgroundColor: 'var(--status-danger-bg)',
                color: 'var(--status-danger)',
                border: '1px solid var(--border-hairline)'
              }}
            >
              <Square className="h-3 w-3 fill-current" />
              <span>停止</span>
            </button>
          ) : (
            <button
              type="button"
              disabled={slots.length === 0}
              onClick={() => void handleStartRace()}
              className="jo-pill-btn ml-1 h-8 px-4 text-[12px] font-semibold"
              style={{
                backgroundColor:
                  slots.length > 0 ? 'var(--action-primary)' : 'var(--surface-pill)',
                color: slots.length > 0 ? 'var(--action-on-primary)' : 'var(--text-muted)'
              }}
            >
              <Play className="h-3 w-3 fill-current" />
              <span>开始渲染</span>
            </button>
          )}
        </div>
      </header>

      {/* Collapsible URL Pool & Container Spawner Deck */}
      <div className="jo-collapsible shrink-0" data-open={deckOpen ? 'true' : 'false'}>
        <div>
          <div
            className="flex flex-wrap items-center gap-2 px-3.5 py-2.5"
            style={{
              backgroundColor: 'var(--surface-subtle)',
              borderBottom: '1px solid var(--border-hairline)'
            }}
          >
            {/* URL Input Shell */}
            <form
              className="jo-input-shell flex w-[340px] shrink-0 items-center gap-2 px-2.5 py-1"
              onSubmit={(e) => {
                e.preventDefault()
                handleAddUrls()
              }}
            >
              <Globe className="h-3.5 w-3.5 shrink-0" style={{ color: 'var(--text-muted)' }} />
              <input
                type="text"
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder="输入网站地址回车添加 (支持空格/换行批量粘贴)"
                className="jo-bare-input min-w-0 flex-1 font-mono text-[12px]"
              />
              <button
                type="submit"
                aria-label="添加 URL"
                disabled={!urlInput.trim()}
                className="jo-btn-icon h-6 w-6 shrink-0"
              >
                <Plus className="h-3.5 w-3.5" />
              </button>
            </form>

            {/* URL Pool Chips — Click any chip to spawn a new render container below */}
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              {urlPool.map((item) => (
                <div
                  key={item.id}
                  className="group inline-flex max-w-[260px] items-center rounded-full pl-2.5 pr-1 py-0.5 text-[11px]"
                  style={{
                    backgroundColor: 'var(--surface-elevated)',
                    border: '1px solid var(--border-hairline)',
                    color: 'var(--text-primary)'
                  }}
                >
                  <button
                    type="button"
                    onClick={() => handleSpawnSlotForUrl(item)}
                    title={`点击新增一个加载 ${item.url} 的对比容器`}
                    className="flex min-w-0 items-center gap-1.5 cursor-pointer bg-transparent border-0 p-0 text-left"
                    style={{ color: 'inherit' }}
                  >
                    <Plus className="h-3 w-3 shrink-0" style={{ color: 'var(--text-muted)' }} />
                    <span className="truncate font-mono">{formatShortUrl(item.url)}</span>
                  </button>
                  <button
                    type="button"
                    aria-label="从地址池移除"
                    onClick={() => handleRemoveUrlFromPool(item.id)}
                    className="jo-btn-icon ml-1 h-4 w-4 rounded-full opacity-55 group-hover:opacity-100"
                  >
                    <X className="h-2.5 w-2.5" />
                  </button>
                </div>
              ))}

              {urlPool.length === 0 && (
                <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  先输入一个或多个目标 URL，再点击地址胶囊即可在下方生成对应的渲染容器
                </span>
              )}
            </div>
          </div>
        </div>
      </div>

      {/* Main Stage: Side-by-Side Real Chromium Containers */}
      <main className="min-h-0 flex-1 overflow-auto p-3">
        {slots.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-center">
            <div
              className="flex h-12 w-12 items-center justify-center rounded-[14px]"
              style={{
                backgroundColor: 'var(--surface-subtle)',
                border: '1px solid var(--border-hairline)',
                color: 'var(--text-muted)'
              }}
            >
              <Gauge className="h-6 w-6" />
            </div>
            <div>
              <div className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                暂无渲染容器
              </div>
              <div className="mt-1 text-[12px]" style={{ color: 'var(--text-muted)' }}>
                点击上方任意 URL 胶囊，即可在下方创建独立的对比容器并配置专属 Header
              </div>
            </div>
            {urlPool.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  handleSpawnSlotForUrl(urlPool[0])
                  handleSpawnSlotForUrl(urlPool[0])
                }}
                className="jo-pill-btn mt-1 px-4 py-1.5 text-[12px] font-medium"
                style={{
                  backgroundColor: 'var(--action-primary)',
                  color: 'var(--action-on-primary)'
                }}
              >
                <Plus className="h-3.5 w-3.5" />
                快速生成双容器对照
              </button>
            )}
          </div>
        ) : (
          <div className={`grid h-full min-h-[460px] gap-3 ${gridColsClass}`}>
            {slots.map((slot) => (
              <RaceViewportCard
                key={slot.id}
                slot={slot}
                urlPool={urlPool}
                metrics={metricsMap[slot.id]}
                fastestMs={fastestMs}
                viewportMode={globalConfig.viewportMode}
                showHeaderStrip={anySlotHasHeaders}
                onUpdateSlot={handleUpdateSlot}
                onCloneSlot={handleCloneSlot}
                onRemoveSlot={handleRemoveSlot}
                onOpenHeaderEditor={(s) => setEditingHeaderSlotId(s.id)}
                onOpenInspector={(s) => setInspectingSlotId(s.id)}
              />
            ))}
          </div>
        )}
      </main>

      {/* L4 Popovers & Modals */}
      {editingSlot && (
        <HeaderEditorModal
          slot={editingSlot}
          onSave={handleSaveHeaders}
          onClose={() => setEditingHeaderSlotId(null)}
        />
      )}

      {showNetworkPopover && (
        <NetworkPopover
          config={globalConfig.network}
          onChange={(network) => setGlobalConfig((c) => ({ ...c, network }))}
          onClose={() => setShowNetworkPopover(false)}
        />
      )}

      {showStopPopover && (
        <StopConditionPopover
          condition={globalConfig.stopCondition}
          onChange={(stopCondition) => setGlobalConfig((c) => ({ ...c, stopCondition }))}
          onClose={() => setShowStopPopover(false)}
        />
      )}

      {showAuthModal && (
        <AuthSyncModal
          allUrls={[...slots.map((s) => s.url), ...urlPool.map((u) => u.url)]}
          slotIds={slots.map((s) => s.id)}
          authState={authState}
          onChangeAuthState={setAuthState}
          onClose={() => setShowAuthModal(false)}
        />
      )}

      {inspectingSlot && (
        <MetricsInspectorModal
          slot={inspectingSlot}
          metrics={metricsMap[inspectingSlot.id]}
          onClose={() => setInspectingSlotId(null)}
        />
      )}
    </div>
  )
}
