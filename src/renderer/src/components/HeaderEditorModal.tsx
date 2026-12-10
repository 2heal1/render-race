import React, { useState } from 'react'
import { ClipboardPaste, Plus, Trash2, X } from 'lucide-react'
import type { HeaderEntry, HeaderScope, SlotConfig } from '../../../shared/types'
import { QUICK_HEADER_TEMPLATES } from '../../../shared/presets'
import { useI18n } from '../i18n'
import { formatShortUrl, makeId, parseHeadersText } from '../utils/format'

interface Props {
  slot: SlotConfig
  onSave: (slotId: string, headers: HeaderEntry[], headerScope: HeaderScope) => void
  onClose: () => void
}

export const HeaderEditorModal: React.FC<Props> = ({ slot, onSave, onClose }) => {
  const { t } = useI18n()
  const [headers, setHeaders] = useState<HeaderEntry[]>(
    slot.headers.length > 0
      ? slot.headers.map((h) => ({ ...h }))
      : [{ id: makeId('hdr'), key: '', value: '', enabled: true }]
  )
  const [scope, setScope] = useState<HeaderScope>(slot.headerScope)
  const [pasteMode, setPasteMode] = useState(false)
  const [pasteText, setPasteText] = useState('')

  const scopeOptions: Array<{ value: HeaderScope; label: string; tip: string }> = [
    { value: 'same-site', label: t.scopeSameSite, tip: t.scopeSameSiteTip },
    { value: 'document-only', label: t.scopeDocumentOnly, tip: t.scopeDocumentOnlyTip },
    { value: 'all', label: t.scopeAll, tip: t.scopeAllTip }
  ]

  const addRow = (key = '', value = '') => {
    setHeaders((prev) => {
      if (prev.length === 1 && !prev[0].key.trim() && !prev[0].value.trim()) {
        return [{ ...prev[0], key, value, enabled: true }]
      }
      return [...prev, { id: makeId('hdr'), key, value, enabled: true }]
    })
  }

  const updateRow = (id: string, patch: Partial<HeaderEntry>) => {
    setHeaders((prev) => prev.map((h) => (h.id === id ? { ...h, ...patch } : h)))
  }

  const removeRow = (id: string) => {
    setHeaders((prev) => prev.filter((h) => h.id !== id))
  }

  const handleApplyPaste = () => {
    const parsed = parseHeadersText(pasteText)
    if (parsed.length === 0) return
    setHeaders((prev) => {
      const existing = prev.filter((h) => h.key.trim().length > 0)
      const next = [...existing]
      for (const item of parsed) {
        const idx = next.findIndex((h) => h.key.toLowerCase() === item.key.toLowerCase())
        if (idx >= 0) {
          next[idx] = { ...next[idx], value: item.value, enabled: true }
        } else {
          next.push({ id: makeId('hdr'), key: item.key, value: item.value, enabled: true })
        }
      }
      return next
    })
    setPasteText('')
    setPasteMode(false)
  }

  const handleConfirm = () => {
    const cleaned = headers.filter((h) => h.key.trim().length > 0)
    onSave(slot.id, cleaned, scope)
    onClose()
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--glass-backdrop)', backdropFilter: 'blur(6px)' }}
      onClick={onClose}
    >
      <div
        className="jo-glass-popover jo-pop-in w-full max-w-[560px] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <h3
              className="truncate text-[15px] font-semibold tracking-tight"
              style={{ color: 'var(--text-primary)' }}
            >
              {t.headerModalTitle} · {slot.name}
            </h3>
            <p className="mt-0.5 truncate text-[12px]" style={{ color: 'var(--text-muted)' }}>
              {formatShortUrl(slot.url)}
            </p>
          </div>
          <button
            type="button"
            aria-label={t.closeAria}
            className="jo-btn-icon h-8 w-8 shrink-0"
            onClick={onClose}
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Scope Segmented Control */}
        <div className="mt-4 flex items-center justify-between gap-2">
          <span className="text-[12px] font-medium" style={{ color: 'var(--text-secondary)' }}>
            {t.headerScopeLabel}
          </span>
          <div
            className="inline-flex rounded-[10px] p-0.5"
            style={{
              backgroundColor: 'var(--surface-pill)',
              border: '1px solid var(--border-hairline)'
            }}
          >
            {scopeOptions.map((opt) => {
              const active = scope === opt.value
              return (
                <button
                  key={opt.value}
                  type="button"
                  title={opt.tip}
                  onClick={() => setScope(opt.value)}
                  className="rounded-[8px] px-2.5 py-1 text-[12px] font-medium transition-all"
                  style={{
                    backgroundColor: active ? 'var(--surface-selected)' : 'var(--surface-clear)',
                    color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                    boxShadow: active ? '0 1px 2px rgba(0,0,0,0.08)' : 'none'
                  }}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        </div>

        {/* Quick Templates */}
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          {QUICK_HEADER_TEMPLATES.map((tpl) => (
            <button
              key={tpl.label}
              type="button"
              onClick={() => addRow(tpl.key, tpl.value)}
              className="jo-pill-btn px-2.5 py-1 text-[11px] font-medium"
              style={{
                backgroundColor: 'var(--surface-pill)',
                color: 'var(--text-secondary)',
                border: '1px solid var(--border-hairline)'
              }}
            >
              <Plus className="h-3 w-3" />
              {tpl.key}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setPasteMode((v) => !v)}
            className="jo-pill-btn ml-auto px-2.5 py-1 text-[11px] font-medium"
            style={{
              backgroundColor: pasteMode ? 'var(--surface-selected)' : 'var(--surface-pill)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-control)'
            }}
          >
            <ClipboardPaste className="h-3 w-3" />
            {t.pasteImport}
          </button>
        </div>

        {/* Paste Drawer */}
        {pasteMode && (
          <div className="mt-3">
            <div className="jo-input-shell p-2.5">
              <textarea
                rows={4}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={t.pastePlaceholder}
                className="jo-bare-input w-full resize-none font-mono text-[12px] leading-relaxed"
              />
            </div>
            <div className="mt-2 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPasteMode(false)}
                className="jo-pill-btn px-3 py-1 text-[12px]"
                style={{ color: 'var(--text-secondary)' }}
              >
                {t.cancel}
              </button>
              <button
                type="button"
                onClick={handleApplyPaste}
                className="jo-pill-btn px-3 py-1 text-[12px] font-medium"
                style={{
                  backgroundColor: 'var(--action-primary)',
                  color: 'var(--action-on-primary)'
                }}
              >
                {t.parseAndAppend}
              </button>
            </div>
          </div>
        )}

        {/* Key-Value Rows */}
        <div className="mt-3 max-h-[260px] space-y-2 overflow-y-auto pr-0.5">
          {headers.map((row) => (
            <div key={row.id} className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={row.enabled}
                onChange={(e) => updateRow(row.id, { enabled: e.target.checked })}
                aria-label={t.enableHeaderAria}
                className="h-3.5 w-3.5 shrink-0 cursor-pointer accent-zinc-700 dark:accent-zinc-200"
              />
              <div className="jo-input-shell flex-1 px-2.5 py-1.5">
                <input
                  type="text"
                  value={row.key}
                  onChange={(e) => updateRow(row.id, { key: e.target.value })}
                  placeholder={t.headerNamePlaceholder}
                  className="jo-bare-input w-full font-mono text-[12px]"
                />
              </div>
              <div className="jo-input-shell flex-[1.3] px-2.5 py-1.5">
                <input
                  type="text"
                  value={row.value}
                  onChange={(e) => updateRow(row.id, { value: e.target.value })}
                  placeholder={t.headerValuePlaceholder}
                  className="jo-bare-input w-full font-mono text-[12px]"
                />
              </div>
              <button
                type="button"
                aria-label={t.deleteHeaderAria}
                onClick={() => removeRow(row.id)}
                className="jo-btn-icon h-7 w-7 shrink-0"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>

        {/* Footer */}
        <div className="mt-5 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => addRow()}
            className="jo-pill-btn px-3 py-1.5 text-[12px] font-medium"
            style={{
              backgroundColor: 'var(--surface-pill)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-hairline)'
            }}
          >
            <Plus className="h-3.5 w-3.5" />
            {t.addRow}
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="jo-pill-btn px-3.5 py-1.5 text-[12px] font-medium"
              style={{
                backgroundColor: 'var(--surface-pill)',
                color: 'var(--text-secondary)'
              }}
            >
              {t.cancel}
            </button>
            <button
              type="button"
              onClick={handleConfirm}
              className="jo-pill-btn px-4 py-1.5 text-[12px] font-medium"
              style={{
                backgroundColor: 'var(--action-primary)',
                color: 'var(--action-on-primary)'
              }}
            >
              {t.saveHeaders}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
