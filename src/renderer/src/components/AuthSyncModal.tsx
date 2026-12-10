import React, { useState } from 'react'
import { CheckCircle2, ExternalLink, KeyRound, RefreshCw, X } from 'lucide-react'

interface Props {
  defaultUrl: string
  slotIds: string[]
  onClose: () => void
}

export const AuthSyncModal: React.FC<Props> = ({ defaultUrl, slotIds, onClose }) => {
  const [loginUrl, setLoginUrl] = useState(defaultUrl || 'https://example.com')
  const [syncing, setSyncing] = useState(false)
  const [result, setResult] = useState<{ syncedCount: number; domains: string[] } | null>(null)

  const handleOpenLogin = async () => {
    await window.renderRace.openAuthWindow(loginUrl)
  }

  const handleSync = async () => {
    setSyncing(true)
    try {
      const res = await window.renderRace.syncAuthCookies(loginUrl, slotIds)
      setResult(res)
    } finally {
      setSyncing(false)
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--glass-backdrop)', backdropFilter: 'blur(6px)' }}
      onClick={onClose}
    >
      <div
        className="jo-glass-popover jo-pop-in w-full max-w-[440px] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <KeyRound className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />
            <h3 className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
              登录态同步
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

        <div className="mt-3.5">
          <label className="mb-1 block text-[11px]" style={{ color: 'var(--text-muted)' }}>
            登录入口地址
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
        </div>

        <div className="mt-3.5 grid grid-cols-2 gap-2">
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
              backgroundColor: 'var(--action-primary)',
              color: 'var(--action-on-primary)'
            }}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
            2. 同步到全部容器 ({slotIds.length})
          </button>
        </div>

        {result && (
          <div
            className="mt-3.5 flex items-start gap-2 rounded-[12px] p-3 text-[12px]"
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
      </div>
    </div>
  )
}
