import React, { useEffect, useRef, useState } from 'react'
import {
  AlertCircle,
  CopyPlus,
  FileCode2,
  SlidersHorizontal,
  Terminal,
  Trophy,
  X
} from 'lucide-react'
import type { SlotConfig, SlotMetrics, UrlItem, ViewportMode } from '../../../shared/types'
import type { ElectronWebviewElement } from '../types/webview'
import {
  formatBytes,
  formatDurationSeconds,
  formatMs,
  formatShortUrl
} from '../utils/format'

interface Props {
  slot: SlotConfig
  urlPool: UrlItem[]
  metrics?: SlotMetrics
  fastestMs?: number
  viewportMode: ViewportMode
  showHeaderStrip: boolean
  onUpdateSlot: (slotId: string, patch: Partial<SlotConfig>) => void
  onCloneSlot: (slot: SlotConfig) => void
  onRemoveSlot: (slotId: string) => void
  onOpenHeaderEditor: (slot: SlotConfig) => void
  onOpenInspector: (slot: SlotConfig) => void
}

export const RaceViewportCard: React.FC<Props> = ({
  slot,
  urlPool,
  metrics,
  fastestMs,
  viewportMode,
  showHeaderStrip,
  onUpdateSlot,
  onCloneSlot,
  onRemoveSlot,
  onOpenHeaderEditor,
  onOpenInspector
}) => {
  const webviewRef = useRef<ElectronWebviewElement | null>(null)
  const [liveElapsedMs, setLiveElapsedMs] = useState(0)
  const [ready, setReady] = useState(false)

  const partition = `persist:slot-${slot.id}`

  // Register Electron <webview> webContentsId with Main Process CDP controller
  useEffect(() => {
    const el = webviewRef.current
    if (!el) return

    const register = () => {
      try {
        const wcId = el.getWebContentsId()
        if (typeof wcId === 'number' && wcId > 0) {
          void window.renderRace.registerSlot(slot.id, wcId, partition)
          setReady(true)
        }
      } catch {
        // Not ready yet; will retry on dom-ready
      }
    }

    el.addEventListener('dom-ready', register)
    register()

    return () => {
      el.removeEventListener('dom-ready', register)
      void window.renderRace.unregisterSlot(slot.id)
    }
  }, [slot.id, partition])

  // Smooth 60fps stopwatch while status === 'running'
  useEffect(() => {
    const status = metrics?.status
    if (status === 'running' && metrics?.startedAt) {
      let rafId = 0
      const start = metrics.startedAt
      const tick = () => {
        setLiveElapsedMs(Math.max(0, Date.now() - start))
        rafId = requestAnimationFrame(tick)
      }
      rafId = requestAnimationFrame(tick)
      return () => cancelAnimationFrame(rafId)
    }

    if (status === 'stopped' || status === 'timeout') {
      setLiveElapsedMs(metrics?.stoppedAtMs ?? 0)
    } else if (status === 'preparing' || status === 'idle') {
      setLiveElapsedMs(0)
    }
  }, [metrics?.status, metrics?.startedAt, metrics?.stoppedAtMs])

  const activeHeaderCount = slot.headers.filter((h) => h.enabled && h.key.trim().length > 0).length
  const status = metrics?.status ?? 'idle'

  const isWinner =
    status === 'stopped' &&
    typeof metrics?.stoppedAtMs === 'number' &&
    typeof fastestMs === 'number' &&
    Math.abs(metrics.stoppedAtMs - fastestMs) < 0.5

  const deltaMs =
    status === 'stopped' &&
    typeof metrics?.stoppedAtMs === 'number' &&
    typeof fastestMs === 'number' &&
    !isWinner
      ? Math.round(metrics.stoppedAtMs - fastestMs)
      : null

  const displayedTime =
    status === 'stopped'
      ? formatDurationSeconds(metrics?.stoppedAtMs)
      : status === 'running'
        ? formatDurationSeconds(liveElapsedMs)
        : status === 'timeout'
          ? formatDurationSeconds(metrics?.stoppedAtMs)
          : '0.00s'

  const timerColor =
    status === 'stopped'
      ? 'var(--status-success)'
      : status === 'running'
        ? 'var(--status-running)'
        : status === 'timeout' || status === 'error'
          ? 'var(--status-danger)'
          : status === 'warming' || status === 'preparing'
            ? 'var(--status-warning)'
            : 'var(--text-muted)'

  const timerBg =
    status === 'stopped'
      ? 'var(--status-success-bg)'
      : status === 'running'
        ? 'var(--status-running-bg)'
        : status === 'timeout' || status === 'error'
          ? 'var(--status-danger-bg)'
          : status === 'warming' || status === 'preparing'
            ? 'var(--status-warning-bg)'
            : 'var(--surface-pill)'

  return (
    <section
      className="flex min-h-[420px] flex-col overflow-hidden rounded-[14px]"
      style={{
        backgroundColor: 'var(--surface-canvas)',
        border: isWinner
          ? '1px solid var(--status-success)'
          : '1px solid var(--border-hairline)'
      }}
    >
      {/* Row 1: Slot Identity, URL selector, Header trigger, Quick icons */}
      <header
        className="flex h-[42px] shrink-0 items-center gap-2 px-3"
        style={{
          backgroundColor: 'var(--surface-elevated)',
          borderBottom: '1px solid var(--border-hairline)'
        }}
      >
        {/* Editable Slot Name */}
        <input
          type="text"
          value={slot.name}
          onChange={(e) => onUpdateSlot(slot.id, { name: e.target.value })}
          aria-label="容器名称"
          className="jo-bare-input w-[132px] shrink-0 truncate rounded-[6px] px-1.5 py-0.5 text-[12px] font-semibold hover:bg-[var(--surface-hover)] focus:bg-[var(--surface-pill)]"
        />

        {/* URL Selector */}
        <select
          value={slot.url}
          onChange={(e) => {
            const nextUrl = e.target.value
            const found = urlPool.find((u) => u.url === nextUrl)
            onUpdateSlot(slot.id, { url: nextUrl, urlId: found?.id || slot.urlId })
          }}
          aria-label="选择 URL"
          className="min-w-0 flex-1 cursor-pointer truncate rounded-[8px] px-2 py-1 font-mono text-[11px] outline-none"
          style={{
            backgroundColor: 'var(--surface-pill)',
            color: 'var(--text-secondary)',
            border: '1px solid var(--border-hairline)'
          }}
        >
          {!urlPool.some((u) => u.url === slot.url) && slot.url && (
            <option value={slot.url}>{formatShortUrl(slot.url)}</option>
          )}
          {urlPool.map((item) => (
            <option key={item.id} value={item.url}>
              {formatShortUrl(item.url)}
            </option>
          ))}
        </select>

        {/* Header Config Pill */}
        <button
          type="button"
          onClick={() => onOpenHeaderEditor(slot)}
          title="配置该容器专属请求 Header"
          className="jo-pill-btn shrink-0 px-2.5 py-1 text-[11px] font-medium"
          style={{
            backgroundColor: activeHeaderCount > 0 ? 'var(--action-primary)' : 'var(--surface-pill)',
            color: activeHeaderCount > 0 ? 'var(--action-on-primary)' : 'var(--text-secondary)',
            border: activeHeaderCount > 0 ? '1px solid transparent' : '1px solid var(--border-hairline)'
          }}
        >
          <SlidersHorizontal className="h-3 w-3" />
          <span>{activeHeaderCount > 0 ? `Headers · ${activeHeaderCount}` : 'Header'}</span>
        </button>

        {/* Icon Actions */}
        <div className="flex shrink-0 items-center gap-0.5">
          <button
            type="button"
            aria-label="克隆此容器对比"
            title="克隆同 URL 容器（方便改 Header 对照）"
            onClick={() => onCloneSlot(slot)}
            className="jo-btn-icon h-7 w-7"
          >
            <CopyPlus className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="打开 DevTools"
            title="打开此容器原生 Chrome DevTools"
            disabled={!ready}
            onClick={() => void window.renderRace.openDevTools(slot.id)}
            className="jo-btn-icon h-7 w-7"
          >
            <Terminal className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            aria-label="移除容器"
            title="移除容器"
            onClick={() => onRemoveSlot(slot.id)}
            className="jo-btn-icon h-7 w-7"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      </header>

      {/* Row 2: Live Stopwatch & HTML Size Telemetry Strip */}
      <div
        className="flex h-[36px] shrink-0 items-center justify-between gap-2 px-3"
        style={{
          backgroundColor: 'var(--surface-subtle)',
          borderBottom: '1px solid var(--border-hairline)'
        }}
      >
        {/* Stopwatch + Winner/Delta */}
        <div className="flex min-w-0 items-center gap-1.5">
          <div
            className="inline-flex items-center gap-1.5 rounded-[7px] px-2 py-0.5 font-mono text-[12px] font-semibold tabular-nums"
            style={{ backgroundColor: timerBg, color: timerColor }}
          >
            <span
              className={`h-1.5 w-1.5 rounded-full ${status === 'running' ? 'jo-pulse-dot' : ''}`}
              style={{ backgroundColor: timerColor }}
            />
            <span>{displayedTime}</span>
            {status === 'stopped' && metrics?.stopReason && (
              <span className="text-[10px] font-medium opacity-80">· {metrics.stopReason}</span>
            )}
          </div>

          {isWinner && (
            <span
              className="inline-flex items-center gap-0.5 rounded-[6px] px-1.5 py-0.5 text-[10px] font-semibold"
              style={{
                backgroundColor: 'var(--status-success-bg)',
                color: 'var(--status-success)'
              }}
            >
              <Trophy className="h-3 w-3" />
              最快
            </span>
          )}

          {deltaMs !== null && deltaMs > 0 && (
            <span
              className="font-mono text-[11px] font-medium tabular-nums"
              style={{ color: 'var(--text-muted)' }}
            >
              +{formatMs(deltaMs)}
            </span>
          )}
        </div>

        {/* HTML Size Readout & Details */}
        <div className="flex shrink-0 items-center gap-2">
          {metrics?.fromCache && metrics.fromCache !== 'none' && (
            <span
              className="rounded-[5px] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase"
              style={{
                backgroundColor: 'var(--status-warning-bg)',
                color: 'var(--status-warning)'
              }}
            >
              {metrics.fromCache} cache
            </span>
          )}

          <div
            className="flex items-center gap-1.5 font-mono text-[11px] tabular-nums"
            style={{ color: 'var(--text-secondary)' }}
            title="主文档 HTML 网络传输体积 / 解压后原始 HTML 体积"
          >
            <span>
              HTML{' '}
              <strong style={{ color: 'var(--text-primary)' }}>
                {formatBytes(metrics?.htmlTransferBytes)}
              </strong>
              {metrics?.htmlEncoding && metrics.htmlEncoding !== 'identity'
                ? ` (${metrics.htmlEncoding})`
                : ''}
            </span>
            <span style={{ color: 'var(--border-strong)' }}>/</span>
            <span>
              原始{' '}
              <strong style={{ color: 'var(--text-primary)' }}>
                {formatBytes(metrics?.htmlRawBytes)}
              </strong>
            </span>
          </div>

          <button
            type="button"
            aria-label="查看指标与响应头详情"
            title="查看 TTFB / FCP / LCP 与 Request & Response Headers"
            onClick={() => onOpenInspector(slot)}
            className="jo-btn-icon h-6 w-6"
          >
            <FileCode2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {/* Active Custom Header Preview Pills (aligned across all cards when any card has headers) */}
      {showHeaderStrip && (
        <div
          className="flex h-[28px] shrink-0 items-center gap-1.5 overflow-x-auto px-3"
          style={{
            backgroundColor: 'var(--surface-canvas)',
            borderBottom: '1px solid var(--border-hairline)'
          }}
        >
          {activeHeaderCount > 0 ? (
            slot.headers
              .filter((h) => h.enabled && h.key.trim())
              .map((h) => (
                <span
                  key={h.id}
                  onClick={() => onOpenHeaderEditor(slot)}
                  className="shrink-0 cursor-pointer rounded-[6px] px-1.5 py-0.5 font-mono text-[10px]"
                  style={{
                    backgroundColor: 'var(--surface-pill)',
                    color: 'var(--text-secondary)'
                  }}
                >
                  <span style={{ color: 'var(--text-primary)' }}>{h.key}</span>: {h.value || '""'}
                </span>
              ))
          ) : (
            <span
              onClick={() => onOpenHeaderEditor(slot)}
              className="cursor-pointer font-mono text-[10px]"
              style={{ color: 'var(--text-muted)' }}
            >
              默认请求头 (无自定义 Header)
            </span>
          )}
        </div>
      )}

      {/* Row 3: Real Chromium <webview> Stage */}
      <div
        className="relative flex flex-1 justify-center overflow-hidden"
        style={{ backgroundColor: 'var(--surface-app)' }}
      >
        <webview
          ref={webviewRef as unknown as React.Ref<HTMLWebViewElement>}
          src="about:blank"
          partition={partition}
          webpreferences="contextIsolation=yes,nodeIntegration=no,sandbox=yes,backgroundThrottling=no"
          style={{
            width: viewportMode === 'mobile' ? '390px' : '100%',
            height: '100%',
            backgroundColor: '#ffffff',
            borderLeft: viewportMode === 'mobile' ? '1px solid var(--border-hairline)' : 'none',
            borderRight: viewportMode === 'mobile' ? '1px solid var(--border-hairline)' : 'none'
          }}
        />

        {/* Subtle overlay only during preparing / warming / error — never obstructs live rendering */}
        {(status === 'preparing' || status === 'warming') && (
          <div className="pointer-events-none absolute inset-x-0 top-3 flex justify-center">
            <div
              className="jo-glass-popover rounded-full px-3 py-1 text-[11px] font-medium"
              style={{ color: 'var(--text-primary)' }}
            >
              {status === 'warming' ? '正在预热各自泳道缓存…' : '正在重置空白画布并同步发令…'}
            </div>
          </div>
        )}

        {status === 'error' && (
          <div className="absolute inset-x-4 top-4 flex items-center gap-2 rounded-[12px] px-3 py-2 text-[12px]"
            style={{
              backgroundColor: 'var(--status-danger-bg)',
              color: 'var(--status-danger)',
              border: '1px solid var(--border-hairline)'
            }}
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span className="truncate">{metrics?.errorMessage || '页面加载失败'}</span>
          </div>
        )}
      </div>
    </section>
  )
}
