import React, { useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  FileJson,
  KeyRound,
  RefreshCw,
  X
} from 'lucide-react'
import type { ImportStateResult } from '../../../shared/types'

interface Props {
  defaultUrl: string
  slotIds: string[]
  onClose: () => void
}

export const AuthSyncModal: React.FC<Props> = ({ defaultUrl, slotIds, onClose }) => {
  const [loginUrl, setLoginUrl] = useState(defaultUrl || 'https://example.com')
  const [syncing, setSyncing] = useState(false)
  const [importing, setImporting] = useState(false)
  const [result, setResult] = useState<{ syncedCount: number; domains: string[] } | null>(null)
  const [importRes, setImportRes] = useState<ImportStateResult | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const handleOpenLogin = async () => {
    setErrorMsg(null)
    await window.renderRace.openAuthWindow(loginUrl)
  }

  const handleSync = async () => {
    setErrorMsg(null)
    setSyncing(true)
    try {
      const res = await window.renderRace.syncAuthCookies(loginUrl, slotIds)
      setResult(res)
    } catch (err: unknown) {
      const e = err as { message?: string }
      setErrorMsg(e?.message || '同步失败')
    } finally {
      setSyncing(false)
    }
  }

  const handleImportState = async () => {
    setErrorMsg(null)
    setImporting(true)
    try {
      const res = await window.renderRace.importStorageState(slotIds)
      if (!res.canceled) {
        setImportRes(res)
      }
    } catch (err: unknown) {
      const e = err as { message?: string }
      setErrorMsg(e?.message || '导入状态文件失败')
    } finally {
      setImporting(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--glass-backdrop)', backdropFilter: 'blur(6px)' }}
      onClick={onClose}
    >
      <div
        className="jo-glass-popover jo-pop-in w-full max-w-[460px] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />
            <h3 className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              登录态同步与导入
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

        {/* Section 1: Import Playwright / bytedbrowser storageState.json */}
        <div
          className="mt-4 flex items-center justify-between gap-3 rounded-[12px] p-3"
          style={{
            backgroundColor: 'var(--surface-pill)',
            border: '1px solid var(--border-hairline)'
          }}
        >
          <div className="min-w-0">
            <div className="text-[12px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              导入 storageState.json
            </div>
            <div className="mt-0.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              兼容 bytedbrowser / Playwright 导出文件（Cookie + localStorage）
            </div>
          </div>
          <button
            type="button"
            disabled={importing || slotIds.length === 0}
            onClick={handleImportState}
            className="jo-pill-btn shrink-0 px-3 py-1.5 text-[12px] font-medium"
            style={{
              backgroundColor: 'var(--action-primary)',
              color: 'var(--action-on-primary)'
            }}
          >
            <FileJson className="h-3.5 w-3.5" />
            <span>{importing ? '导入中…' : '选择文件'}</span>
          </button>
        </div>

        {importRes && (
          <div
            className="mt-2.5 flex items-start gap-2 rounded-[12px] p-3 text-[12px]"
            style={{
              backgroundColor: 'var(--status-success-bg)',
              color: 'var(--status-success)'
            }}
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="min-w-0">
              <div className="font-medium">
                已导入 {importRes.cookieCount} 条 Cookie · {importRes.localStorageCount} 条 localStorage
                （{importRes.originCount} 个源）
              </div>
              {importRes.filePath && (
                <div className="mt-0.5 truncate font-mono text-[10px] opacity-80">
                  {importRes.filePath}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Section 2: Built-in Login Window Sync */}
        <div
          className="mt-4 pt-3.5"
          style={{ borderTop: '1px solid var(--border-hairline)' }}
        >
          <label className="mb-1.5 block text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
            或使用内置登录窗口采集 Cookie
          </label>
          <div className="jo-input-shell px-3 py-2">
            <input
              type="text"
              value={loginUrl}
              onChange={(e) => setLoginUrl(e.target.value)}
              placeholder="https://..."
              className="jo-bare-input w-full font-mono text-[12px]"
            />
          </div>

          <div className="mt-2.5 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={handleOpenLogin}
              className="jo-pill-btn py-2 text-[12px] font-medium"
              style={{
                backgroundColor: 'var(--surface-pill)',
                color: 'var(--text-primary)',
                border: '1px solid var(--border-control)'
              }}
            >
              <ExternalLink className="h-3.5 w-3.5" />
              1. 打开登录窗口
            </button>
            <button
              type="button"
              disabled={syncing || slotIds.length === 0}
              onClick={handleSync}
              className="jo-pill-btn py-2 text-[12px] font-medium"
              style={{
                backgroundColor: 'var(--surface-selected)',
                color: 'var(--text-primary)',
                border: '1px solid var(--border-control)'
              }}
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              2. 同步到容器 ({slotIds.length})
            </button>
          </div>
        </div>

        {result && (
          <div
            className="mt-3 flex items-start gap-2 rounded-[12px] p-3 text-[12px]"
            style={{
              backgroundColor: 'var(--status-success-bg)',
              color: 'var(--status-success)'
            }}
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="min-w-0">
              <div className="font-medium">
                已同步 {result.syncedCount} 条 Cookie 到 {slotIds.length} 个独立容器
              </div>
              {result.domains.length > 0 && (
                <div className="mt-0.5 truncate text-[11px] opacity-85">
                  域名: {result.domains.join(', ')}
                </div>
              )}
            </div>
          </div>
        )}

        {errorMsg && (
          <div
            className="mt-3 flex items-center gap-2 rounded-[12px] p-3 text-[12px]"
            style={{
              backgroundColor: 'var(--status-danger-bg)',
              color: 'var(--status-danger)'
            }}
          >
            <AlertCircle className="h-4 w-4 shrink-0" />
            <span className="min-w-0 break-all">{errorMsg}</span>
          </div>
        )}
      </div>
    </div>
  )
}
