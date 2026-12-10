import React from 'react'
import { Timer, X } from 'lucide-react'
import type { StopCondition, StopConditionType } from '../../../shared/types'
import { useI18n } from '../i18n'

interface Props {
  condition: StopCondition
  onChange: (next: StopCondition) => void
  onClose: () => void
}

export const StopConditionPopover: React.FC<Props> = ({ condition, onChange, onClose }) => {
  const { t } = useI18n()

  const options: Array<{ type: StopConditionType; label: string; hint: string }> = [
    { type: 'fcp', label: t.stopFcpLabel, hint: t.stopFcpHint },
    { type: 'lcp', label: t.stopLcpLabel, hint: t.stopLcpHint },
    { type: 'ttfb', label: t.stopTtfbLabel, hint: t.stopTtfbHint },
    { type: 'dcl', label: t.stopDclLabel, hint: t.stopDclHint },
    { type: 'load', label: t.stopLoadLabel, hint: t.stopLoadHint },
    { type: 'selector', label: t.stopSelectorLabel, hint: t.stopSelectorHint },
    { type: 'expression', label: t.stopExprLabel, hint: t.stopExprHint }
  ]

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-16 p-4"
      style={{ backgroundColor: 'var(--glass-backdrop)', backdropFilter: 'blur(4px)' }}
      onClick={onClose}
    >
      <div
        className="jo-glass-popover jo-pop-in w-full max-w-[460px] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Timer className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />
            <h3 className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              {t.stopModalTitle}
            </h3>
          </div>
          <button
            type="button"
            aria-label={t.closeAria}
            onClick={onClose}
            className="jo-btn-icon h-7 w-7"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Trigger Grid */}
        <div className="mt-3.5 grid grid-cols-2 gap-1.5">
          {options.map((opt) => {
            const active = condition.type === opt.type
            return (
              <button
                key={opt.type}
                type="button"
                onClick={() => onChange({ ...condition, type: opt.type })}
                className="flex flex-col items-start rounded-[11px] px-3 py-2 text-left transition-all cursor-pointer"
                style={{
                  backgroundColor: active ? 'var(--surface-selected)' : 'var(--surface-pill)',
                  border: active
                    ? '1px solid var(--border-strong)'
                    : '1px solid var(--border-hairline)'
                }}
              >
                <span
                  className="text-[12px] font-semibold"
                  style={{ color: 'var(--text-primary)' }}
                >
                  {opt.label}
                </span>
                <span className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  {opt.hint}
                </span>
              </button>
            )
          })}
        </div>

        {/* Selector input */}
        {condition.type === 'selector' && (
          <div className="mt-3.5 space-y-2">
            <div className="jo-input-shell px-3 py-2">
              <input
                type="text"
                value={condition.selector || ''}
                onChange={(e) => onChange({ ...condition, selector: e.target.value })}
                placeholder={t.selectorPlaceholder}
                className="jo-bare-input w-full font-mono text-[12px]"
              />
            </div>
            <label
              className="flex cursor-pointer items-center gap-2 text-[12px]"
              style={{ color: 'var(--text-secondary)' }}
            >
              <input
                type="checkbox"
                checked={condition.requireVisible !== false}
                onChange={(e) => onChange({ ...condition, requireVisible: e.target.checked })}
                className="h-3.5 w-3.5 accent-zinc-800 dark:accent-zinc-100"
              />
              {t.requireVisibleLabel}
            </label>
          </div>
        )}

        {/* Expression input */}
        {condition.type === 'expression' && (
          <div className="mt-3.5">
            <div className="jo-input-shell px-3 py-2">
              <input
                type="text"
                value={condition.expression || ''}
                onChange={(e) => onChange({ ...condition, expression: e.target.value })}
                placeholder={t.exprPlaceholder}
                className="jo-bare-input w-full font-mono text-[12px]"
              />
            </div>
          </div>
        )}

        {/* Timeout */}
        <div
          className="mt-4 flex items-center justify-between pt-3"
          style={{ borderTop: '1px solid var(--border-hairline)' }}
        >
          <span className="text-[12px]" style={{ color: 'var(--text-secondary)' }}>
            {t.timeoutLabel}
          </span>
          <div className="flex items-center gap-1.5">
            {[10000, 20000, 30000, 60000].map((ms) => {
              const active = condition.timeoutMs === ms
              return (
                <button
                  key={ms}
                  type="button"
                  onClick={() => onChange({ ...condition, timeoutMs: ms })}
                  className="rounded-[8px] px-2.5 py-1 font-mono text-[11px] font-medium cursor-pointer"
                  style={{
                    backgroundColor: active ? 'var(--action-primary)' : 'var(--surface-pill)',
                    color: active ? 'var(--action-on-primary)' : 'var(--text-secondary)'
                  }}
                >
                  {ms / 1000}s
                </button>
              )
            })}
          </div>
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
            {t.done}
          </button>
        </div>
      </div>
    </div>
  )
}
