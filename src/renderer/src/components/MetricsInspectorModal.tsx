import React, { useState } from 'react'
import { FileCode2, X } from 'lucide-react'
import type { SlotConfig, SlotMetrics } from '../../../shared/types'
import { formatBytes, formatMs, formatShortUrl } from '../utils/format'

interface Props {
  slot: SlotConfig
  metrics?: SlotMetrics
  onClose: () => void
}

export const MetricsInspectorModal: React.FC<Props> = ({ slot, metrics, onClose }) => {
  const [tab, setTab] = useState<'response' | 'request'>('response')

  const kpis: Array<{ label: string; value: string; sub?: string }> = [
    {
      label: '停止条件耗时',
      value: formatMs(metrics?.stoppedAtMs),
      sub: metrics?.stopReason || '未完成'
    },
    {
      label: 'HTTP 状态 / 缓存',
      value: metrics?.httpStatus ? `${metrics.httpStatus} · ${metrics.httpProtocol || 'http'}` : '—',
      sub:
        metrics?.fromCache && metrics.fromCache !== 'none'
          ? `命中缓存 (${metrics.fromCache})`
          : '回源请求'
    },
    {
      label: 'HTML 传输体积',
      value: formatBytes(metrics?.htmlTransferBytes),
      sub: `编码: ${metrics?.htmlEncoding || '—'}`
    },
    {
      label: 'HTML 原始体积',
      value: formatBytes(metrics?.htmlRawBytes),
      sub: metrics?.domOuterHtmlBytes
        ? `定格 DOM: ${formatBytes(metrics.domOuterHtmlBytes)}`
        : '解压后主文档'
    },
    { label: 'TTFB / FCP', value: `${formatMs(metrics?.ttfbMs)} / ${formatMs(metrics?.fcpMs)}` },
    { label: 'LCP / Load', value: `${formatMs(metrics?.lcpMs)} / ${formatMs(metrics?.loadMs)}` }
  ]

  const headerEntries = Object.entries(
    (tab === 'response' ? metrics?.responseHeaders : metrics?.requestHeaders) || {}
  ).sort(([a], [b]) => a.localeCompare(b))

  const customHeaderKeys = new Set(
    slot.headers.filter((h) => h.enabled && h.key.trim()).map((h) => h.key.trim().toLowerCase())
  )

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--glass-backdrop)', backdropFilter: 'blur(6px)' }}
      onClick={onClose}
    >
      <div
        className="jo-glass-popover jo-pop-in flex max-h-[82vh] w-full max-w-[600px] flex-col p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-2">
            <FileCode2 className="h-4 w-4 shrink-0" style={{ color: 'var(--text-secondary)' }} />
            <div className="min-w-0">
              <h3 className="truncate text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                渲染详情 · {slot.name}
              </h3>
              <p className="truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {formatShortUrl(slot.url)}
              </p>
            </div>
          </div>
          <button type="button" aria-label="关闭" onClick={onClose} className="jo-btn-icon h-7 w-7">
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 2-Col KPI Grid */}
        <div className="mt-4 grid grid-cols-2 gap-2">
          {kpis.map((item) => (
            <div
              key={item.label}
              className="rounded-[12px] px-3 py-2.5"
              style={{
                backgroundColor: 'var(--surface-pill)',
                border: '1px solid var(--border-hairline)'
              }}
            >
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {item.label}
              </div>
              <div
                className="mt-0.5 font-mono text-[14px] font-semibold tabular-nums"
                style={{ color: 'var(--text-primary)' }}
              >
                {item.value}
              </div>
              {item.sub && (
                <div className="mt-0.5 truncate text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  {item.sub}
                </div>
              )}
            </div>
          ))}
        </div>

        {/* Headers Tabs */}
        <div className="mt-4 flex items-center justify-between">
          <div
            className="inline-flex rounded-[10px] p-0.5"
            style={{
              backgroundColor: 'var(--surface-pill)',
              border: '1px solid var(--border-hairline)'
            }}
          >
            {(['response', 'request'] as const).map((t) => {
              const active = tab === t
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTab(t)}
                  className="rounded-[8px] px-3 py-1 text-[12px] font-medium cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--surface-selected)' : 'var(--surface-clear)',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)'
                  }}
                >
                  {t === 'response' ? 'Response Headers' : 'Request Headers'}
                </button>
              )
            })}
          </div>
          <span className="font-mono text-[11px]" style={{ color: 'var(--text-muted)' }}>
            {headerEntries.length} 项
          </span>
        </div>

        {/* Headers List */}
        <div
          className="mt-2.5 flex-1 overflow-y-auto rounded-[12px] p-2.5"
          style={{
            backgroundColor: 'var(--surface-canvas)',
            border: '1px solid var(--border-hairline)'
          }}
        >
          {headerEntries.length === 0 ? (
            <div className="py-6 text-center text-[12px]" style={{ color: 'var(--text-muted)' }}>
              开始渲染后将在此展示主文档真实请求与响应头
            </div>
          ) : (
            <div className="space-y-1">
              {headerEntries.map(([k, v]) => {
                const lower = k.toLowerCase()
                const isHighlighted =
                  (tab === 'request' && customHeaderKeys.has(lower)) ||
                  (tab === 'response' &&
                    (lower.includes('tt-logid') ||
                      lower.includes('tt-env') ||
                      lower === 'content-encoding' ||
                      lower === 'cache-control' ||
                      lower === 'x-cache'))
                return (
                  <div
                    key={k}
                    className="flex items-start gap-2 rounded-[6px] px-2 py-1 font-mono text-[11px] leading-relaxed select-text"
                    style={{
                      backgroundColor: isHighlighted ? 'var(--status-running-bg)' : 'transparent'
                    }}
                  >
                    <span
                      className="w-[175px] shrink-0 break-all font-semibold"
                      style={{
                        color: isHighlighted ? 'var(--status-running)' : 'var(--text-secondary)'
                      }}
                    >
                      {k}
                    </span>
                    <span className="min-w-0 flex-1 break-all" style={{ color: 'var(--text-primary)' }}>
                      {v}
                    </span>
                  </div>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
