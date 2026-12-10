import React, { useEffect, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  FileJson,
  Globe,
  KeyRound,
  Loader2,
  RefreshCw,
  X
} from 'lucide-react'
import type { ChromeProfilesDiscovery, ImportStateResult } from '../../../shared/types'

interface Props {
  defaultUrl: string
  slotIds: string[]
  onClose: () => void
}

export const AuthSyncModal: React.FC<Props> = ({ defaultUrl, slotIds, onClose }) => {
  const [targetUrl, setTargetUrl] = useState(defaultUrl || 'https://example.com')
  const [discovery, setDiscovery] = useState<ChromeProfilesDiscovery | null>(null)
  const [selectedProfile, setSelectedProfile] = useState<string>('')
  const [loadingProfiles, setLoadingProfiles] = useState(true)

  const [importingChrome, setImportingChrome] = useState(false)
  const [importingFile, setImportingFile] = useState(false)
  const [syncingWindow, setSyncingWindow] = useState(false)

  const [importRes, setImportRes] = useState<ImportStateResult | null>(null)
  const [windowSyncRes, setWindowSyncRes] = useState<{
    syncedCount: number
    domains: string[]
  } | null>(null)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setLoadingProfiles(true)
    void window.renderRace
      .listChromeProfiles()
      .then((res) => {
        if (!active) return
        setDiscovery(res)
        const def = res.profiles.find((p) => p.isLastUsed) || res.profiles[0]
        if (def) setSelectedProfile(def.directory)
      })
      .catch((err: unknown) => {
        if (!active) return
        const e = err as { message?: string }
        setErrorMsg(e?.message || '读取本机 Chrome Profile 失败')
      })
      .finally(() => {
        if (active) setLoadingProfiles(false)
      })
    return () => {
      active = false
    }
  }, [])

  const handleImportChromeProfile = async () => {
    if (!selectedProfile || !targetUrl.trim()) return
    setErrorMsg(null)
    setImportRes(null)
    setWindowSyncRes(null)
    setImportingChrome(true)
    try {
      const res = await window.renderRace.importChromeProfile(
        selectedProfile,
        targetUrl.trim(),
        slotIds
      )
      setImportRes(res)
    } catch (err: unknown) {
      const e = err as { message?: string }
      setErrorMsg(e?.message || '从 Chrome Profile 导入失败')
    } finally {
      setImportingChrome(false)
    }
  }

  const handleImportStateFile = async () => {
    setErrorMsg(null)
    setImportRes(null)
    setWindowSyncRes(null)
    setImportingFile(true)
    try {
      const res = await window.renderRace.importStorageState(slotIds)
      if (!res.canceled) {
        setImportRes(res)
      }
    } catch (err: unknown) {
      const e = err as { message?: string }
      setErrorMsg(e?.message || '导入状态文件失败')
    } finally {
      setImportingFile(false)
    }
  }

  const handleOpenLogin = async () => {
    setErrorMsg(null)
    await window.renderRace.openAuthWindow(targetUrl)
  }

  const handleSyncWindow = async () => {
    setErrorMsg(null)
    setImportRes(null)
    setSyncingWindow(true)
    try {
      const res = await window.renderRace.syncAuthCookies(targetUrl, slotIds)
      setWindowSyncRes(res)
    } catch (err: unknown) {
      const e = err as { message?: string }
      setErrorMsg(e?.message || '同步失败')
    } finally {
      setSyncingWindow(false)
    }
  }

  const profiles = discovery?.profiles || []
  const hasExtractor = Boolean(discovery?.extractor)
  const canImportChrome =
    !importingChrome && hasExtractor && Boolean(selectedProfile) && slotIds.length > 0 && Boolean(targetUrl.trim())

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--glass-backdrop)', backdropFilter: 'blur(6px)' }}
      onClick={onClose}
    >
      <div
        className="jo-glass-popover jo-pop-in w-full max-w-[490px] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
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

        {/* Target URL Input (shared by Chrome Profile import & built-in login window) */}
        <div className="mt-3.5">
          <label className="mb-1 block text-[11px] font-medium" style={{ color: 'var(--text-muted)' }}>
            目标页面地址
          </label>
          <div className="jo-input-shell px-3 py-1.5">
            <input
              type="text"
              value={targetUrl}
              onChange={(e) => setTargetUrl(e.target.value)}
              placeholder="https://..."
              className="jo-bare-input w-full font-mono text-[12px]"
            />
          </div>
        </div>

        {/* Section 1: Auto-discovered Local Chrome Profiles */}
        <div
          className="mt-3.5 rounded-[14px] p-3"
          style={{
            backgroundColor: 'var(--surface-pill)',
            border: '1px solid var(--border-hairline)'
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Globe className="h-3.5 w-3.5" style={{ color: 'var(--text-secondary)' }} />
              <span className="text-[12px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                复用本机 Chrome Profile
              </span>
              {discovery?.extractor && (
                <span
                  className="rounded-[6px] px-1.5 py-0.5 font-mono text-[10px]"
                  style={{
                    backgroundColor: 'var(--surface-selected)',
                    color: 'var(--text-muted)'
                  }}
                >
                  via {discovery.extractor}
                </span>
              )}
            </div>

            <button
              type="button"
              disabled={!canImportChrome}
              onClick={handleImportChromeProfile}
              className="jo-pill-btn shrink-0 px-3 py-1 text-[11px] font-medium"
              style={{
                backgroundColor: canImportChrome ? 'var(--action-primary)' : 'var(--surface-hover)',
                color: canImportChrome ? 'var(--action-on-primary)' : 'var(--text-muted)'
              }}
            >
              {importingChrome ? (
                <>
                  <Loader2 className="h-3 w-3 animate-spin" />
                  <span>提取中…</span>
                </>
              ) : (
                <span>一键导入 ({slotIds.length})</span>
              )}
            </button>
          </div>

          {loadingProfiles ? (
            <div className="mt-2.5 flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>正在探寻本机 Chrome Profile…</span>
            </div>
          ) : profiles.length === 0 ? (
            <div className="mt-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              未检测到本机 Chrome Profile 目录
            </div>
          ) : (
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {profiles.map((p) => {
                const active = selectedProfile === p.directory
                return (
                  <button
                    key={p.directory}
                    type="button"
                    onClick={() => setSelectedProfile(p.directory)}
                    title={p.userName ? `${p.directory} · ${p.userName}` : p.directory}
                    className="jo-pill-btn px-2.5 py-1 text-[11px] font-medium"
                    style={{
                      backgroundColor: active ? 'var(--surface-selected)' : 'var(--surface-canvas)',
                      color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                      border: active
                        ? '1px solid var(--border-strong)'
                        : '1px solid var(--border-hairline)'
                    }}
                  >
                    <span>{p.name}</span>
                    <span className="font-mono text-[10px] opacity-60">{p.directory}</span>
                    {p.isLastUsed && (
                      <span
                        className="rounded-full px-1.5 py-0.2 text-[9px] font-semibold"
                        style={{
                          backgroundColor: 'var(--status-success-bg)',
                          color: 'var(--status-success)'
                        }}
                      >
                        最近
                      </span>
                    )}
                  </button>
                )
              })}
            </div>
          )}

          {!loadingProfiles && profiles.length > 0 && !hasExtractor && (
            <div className="mt-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              未检测到 <code className="font-mono">divebell</code> / <code className="font-mono">bytedbrowser</code> CLI，请使用下方导入或内置登录窗口
            </div>
          )}
        </div>

        {/* Section 2: Import storageState.json */}
        <div
          className="mt-3 flex items-center justify-between gap-3 rounded-[12px] px-3 py-2.5"
          style={{
            backgroundColor: 'var(--surface-pill)',
            border: '1px solid var(--border-hairline)'
          }}
        >
          <div className="min-w-0">
            <div className="text-[12px] font-medium" style={{ color: 'var(--text-primary)' }}>
              导入 storageState.json
            </div>
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              Playwright / Divebell 导出格式（Cookie + localStorage）
            </div>
          </div>
          <button
            type="button"
            disabled={importingFile || slotIds.length === 0}
            onClick={handleImportStateFile}
            className="jo-pill-btn shrink-0 px-3 py-1 text-[11px] font-medium"
            style={{
              backgroundColor: 'var(--surface-selected)',
              color: 'var(--text-primary)',
              border: '1px solid var(--border-control)'
            }}
          >
            <FileJson className="h-3.5 w-3.5" />
            <span>{importingFile ? '导入中…' : '选择文件'}</span>
          </button>
        </div>

        {/* Section 3: Built-in Login Window */}
        <div
          className="mt-3 flex items-center gap-2 pt-3"
          style={{ borderTop: '1px solid var(--border-hairline)' }}
        >
          <button
            type="button"
            onClick={handleOpenLogin}
            className="jo-pill-btn flex-1 py-1.5 text-[12px] font-medium"
            style={{
              backgroundColor: 'var(--surface-pill)',
              color: 'var(--text-secondary)',
              border: '1px solid var(--border-hairline)'
            }}
          >
            <ExternalLink className="h-3.5 w-3.5" />
            打开内置登录窗口
          </button>
          <button
            type="button"
            disabled={syncingWindow || slotIds.length === 0}
            onClick={handleSyncWindow}
            className="jo-pill-btn flex-1 py-1.5 text-[12px] font-medium"
            style={{
              backgroundColor: 'var(--surface-pill)',
              color: 'var(--text-secondary)',
              border: '1px solid var(--border-hairline)'
            }}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingWindow ? 'animate-spin' : ''}`} />
            同步登录窗口 Cookie
          </button>
        </div>

        {/* Status Feedback */}
        {importRes && (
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
                {importRes.profileName
                  ? `已从 Chrome「${importRes.profileName}」导入 `
                  : '已导入 '}
                {importRes.cookieCount} 条 Cookie · {importRes.localStorageCount} 条 localStorage
              </div>
              {importRes.filePath && (
                <div className="mt-0.5 truncate font-mono text-[10px] opacity-80">
                  {importRes.filePath}
                </div>
              )}
            </div>
          </div>
        )}

        {windowSyncRes && (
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
                已同步 {windowSyncRes.syncedCount} 条 Cookie 到 {slotIds.length} 个独立容器
              </div>
              {windowSyncRes.domains.length > 0 && (
                <div className="mt-0.5 truncate text-[11px] opacity-85">
                  域名: {windowSyncRes.domains.join(', ')}
                </div>
              )}
            </div>
          </div>
        )}

        {errorMsg && (
          <div
            className="mt-3 flex items-start gap-2 rounded-[12px] p-3 text-[12px]"
            style={{
              backgroundColor: 'var(--status-danger-bg)',
              color: 'var(--status-danger)'
            }}
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="min-w-0 break-all">{errorMsg}</span>
          </div>
        )}
      </div>
    </div>
  )
}
