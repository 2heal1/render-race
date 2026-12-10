import React from 'react'
import { Activity, X } from 'lucide-react'
import type { NetworkConfig, NetworkPreset } from '../../../shared/types'
import { NETWORK_PRESETS } from '../../../shared/presets'

interface Props {
  config: NetworkConfig
  onChange: (next: NetworkConfig) => void
  onClose: () => void
}

const PRESET_LIST: Array<Exclude<NetworkPreset, 'custom'>> = ['none', '4g', 'fast-3g', 'slow-3g']

export const NetworkPopover: React.FC<Props> = ({ config, onChange, onClose }) => {
  const selectPreset = (preset: Exclude<NetworkPreset, 'custom'>) => {
    const p = NETWORK_PRESETS[preset]
    onChange({
      ...config,
      preset,
      latencyMs: p.latencyMs,
      downloadKbps: p.downloadKbps,
      uploadKbps: p.uploadKbps,
      jitterEnabled: preset === 'none' ? false : config.jitterEnabled
    })
  }

  const updateNumeric = (field: 'latencyMs' | 'downloadKbps' | 'uploadKbps', raw: string) => {
    const num = Math.max(0, Number(raw) || 0)
    onChange({
      ...config,
      preset: 'custom',
      [field]: num
    })
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-16 p-4"
      style={{ backgroundColor: 'var(--glass-backdrop)', backdropFilter: 'blur(4px)' }}
      onClick={onClose}
    >
      <div
        className="jo-glass-popover jo-pop-in w-full max-w-[440px] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />
            <h3 className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              统一网络环境与波动
            </h3>
          </div>
          <button
            type="button"
            aria-label="关闭"
            onClick={onClose}
            className="jo-btn-icon h-7 w-7"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Preset Pills */}
        <div className="mt-3.5 grid grid-cols-4 gap-1.5">
          {PRESET_LIST.map((key) => {
            const p = NETWORK_PRESETS[key]
            const active = config.preset === key
            return (
              <button
                key={key}
                type="button"
                onClick={() => selectPreset(key)}
                className="rounded-[10px] px-2 py-2 text-[12px] font-medium transition-all cursor-pointer"
                style={{
                  backgroundColor: active ? 'var(--action-primary)' : 'var(--surface-pill)',
                  color: active ? 'var(--action-on-primary)' : 'var(--text-secondary)',
                  border: active ? '1px solid transparent' : '1px solid var(--border-hairline)'
                }}
              >
                {p.shortLabel}
              </button>
            )
          })}
        </div>

        {/* Base Parameters */}
        <div className="mt-3.5 grid grid-cols-3 gap-2">
          <div>
            <label className="mb-1 block text-[11px]" style={{ color: 'var(--text-muted)' }}>
              基准延迟 (ms)
            </label>
            <div className="jo-input-shell px-2.5 py-1.5">
              <input
                type="number"
                min={0}
                step={10}
                value={config.latencyMs}
                onChange={(e) => updateNumeric('latencyMs', e.target.value)}
                className="jo-bare-input w-full font-mono text-[13px]"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px]" style={{ color: 'var(--text-muted)' }}>
              下行 (Kbps)
            </label>
            <div className="jo-input-shell px-2.5 py-1.5">
              <input
                type="number"
                min={0}
                step={100}
                value={config.downloadKbps}
                onChange={(e) => updateNumeric('downloadKbps', e.target.value)}
                placeholder="0=不限"
                className="jo-bare-input w-full font-mono text-[13px]"
              />
            </div>
          </div>

          <div>
            <label className="mb-1 block text-[11px]" style={{ color: 'var(--text-muted)' }}>
              上行 (Kbps)
            </label>
            <div className="jo-input-shell px-2.5 py-1.5">
              <input
                type="number"
                min={0}
                step={100}
                value={config.uploadKbps}
                onChange={(e) => updateNumeric('uploadKbps', e.target.value)}
                placeholder="0=不限"
                className="jo-bare-input w-full font-mono text-[13px]"
              />
            </div>
          </div>
        </div>

        {/* Synchronized Jitter Controls */}
        <div
          className="mt-4 rounded-[12px] p-3"
          style={{
            backgroundColor: 'var(--surface-pill)',
            border: '1px solid var(--border-hairline)'
          }}
        >
          <div className="flex items-center justify-between">
            <div>
              <div className="text-[12px] font-medium" style={{ color: 'var(--text-primary)' }}>
                动态网络波动 (同步 Jitter)
              </div>
              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                所有容器共享同一波动曲线，保持对比公平
              </div>
            </div>
            <button
              type="button"
              role="switch"
              aria-checked={config.jitterEnabled}
              onClick={() => onChange({ ...config, jitterEnabled: !config.jitterEnabled })}
              className="relative h-5 w-9 shrink-0 rounded-full transition-colors cursor-pointer"
              style={{
                backgroundColor: config.jitterEnabled
                  ? 'var(--action-primary)'
                  : 'var(--border-control)'
              }}
            >
              <span
                className="block h-3.5 w-3.5 rounded-full transition-transform"
                style={{
                  backgroundColor: config.jitterEnabled
                    ? 'var(--action-on-primary)'
                    : 'var(--surface-canvas)',
                  transform: config.jitterEnabled ? 'translateX(19px)' : 'translateX(3px)'
                }}
              />
            </button>
          </div>

          {config.jitterEnabled && (
            <div className="mt-3 space-y-2.5 pt-2.5" style={{ borderTop: '1px solid var(--border-hairline)' }}>
              <div className="flex items-center justify-between gap-3">
                <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  波动幅度
                </span>
                <input
                  type="range"
                  min={10}
                  max={80}
                  step={5}
                  value={config.jitterPercent}
                  onChange={(e) =>
                    onChange({ ...config, jitterPercent: Number(e.target.value) })
                  }
                  className="flex-1 accent-zinc-800 dark:accent-zinc-100"
                />
                <span
                  className="w-11 text-right font-mono text-[12px] font-medium"
                  style={{ color: 'var(--text-primary)' }}
                >
                  ±{config.jitterPercent}%
                </span>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px]" style={{ color: 'var(--text-secondary)' }}>
                  采样频率
                </span>
                <div className="flex gap-1.5">
                  {[150, 250, 500].map((ms) => {
                    const active = config.jitterIntervalMs === ms
                    return (
                      <button
                        key={ms}
                        type="button"
                        onClick={() => onChange({ ...config, jitterIntervalMs: ms })}
                        className="rounded-[7px] px-2 py-0.5 font-mono text-[11px] cursor-pointer"
                        style={{
                          backgroundColor: active ? 'var(--surface-selected)' : 'var(--surface-clear)',
                          color: active ? 'var(--text-primary)' : 'var(--text-muted)',
                          border: active
                            ? '1px solid var(--border-control)'
                            : '1px solid transparent'
                        }}
                      >
                        {ms}ms
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>
          )}
        </div>

        <div className="mt-4 flex justify-end">
          <button
            type="button"
            onClick={onClose}
            className="jo-pill-btn px-4 py-1.5 text-[12px] font-medium"
            style={{
              backgroundColor: 'var(--action-primary)',
              color: 'var(--action-on-primary)'
            }}
          >
            完成
          </button>
        </div>
      </div>
    </div>
  )
}
