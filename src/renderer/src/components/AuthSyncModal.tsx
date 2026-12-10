import React, { useEffect, useState } from 'react'
import {
  AlertCircle,
  CheckCircle2,
  ExternalLink,
  FileJson,
  Globe,
  Loader2,
  RefreshCw,
  Trash2,
  UserRound,
  X
} from 'lucide-react'
import type {
  ChromeProfilesDiscovery,
  GlobalAuthState,
  ImportStateResult
} from '../../../shared/types'
import { useI18n } from '../i18n'

interface Props {
  allUrls: string[]
  slotIds: string[]
  authState: GlobalAuthState
  onChangeAuthState: (next: GlobalAuthState) => void
  onClose: () => void
}

export const AuthSyncModal: React.FC<Props> = ({
  allUrls,
  slotIds,
  authState,
  onChangeAuthState,
  onClose
}) => {
  const { t } = useI18n()
  const [discovery, setDiscovery] = useState<ChromeProfilesDiscovery | null>(null)
  const [selectedProfile, setSelectedProfile] = useState<string>(
    authState.mode === 'chrome-profile' ? authState.chromeProfile || '' : ''
  )
  const [loadingProfiles, setLoadingProfiles] = useState(true)

  const [chromeAction, setChromeAction] = useState<'idle' | 'apply' | 'refresh'>('idle')
  const [importingFile, setImportingFile] = useState(false)
  const [syncingWindow, setSyncingWindow] = useState(false)
  const [clearing, setClearing] = useState(false)

  const [importRes, setImportRes] = useState<ImportStateResult | null>(null)
  const [windowSyncRes, setWindowSyncRes] = useState<{
    syncedCount: number
    domains: string[]
  } | null>(null)
  const [resetDone, setResetDone] = useState(false)
  const [errorMsg, setErrorMsg] = useState<string | null>(null)

  const uniqueUrls = Array.from(new Set(allUrls.filter(Boolean)))
  const primaryUrl = uniqueUrls[0] || 'https://example.com'
  const isBusy = chromeAction !== 'idle' || importingFile || syncingWindow || clearing

  useEffect(() => {
    let active = true
    setLoadingProfiles(true)
    void window.renderRace
      .listChromeProfiles()
      .then((res) => {
        if (!active) return
        setDiscovery(res)
      })
      .catch((err: unknown) => {
        if (!active) return
        const e = err as { message?: string }
        setErrorMsg(e?.message || 'Failed to read Chrome profiles')
      })
      .finally(() => {
        if (active) setLoadingProfiles(false)
      })
    return () => {
      active = false
    }
  }, [])

  const handleApplyChromeProfile = async (forceRefresh = false) => {
    setErrorMsg(null)
    setImportRes(null)
    setWindowSyncRes(null)
    setResetDone(false)

    if (!selectedProfile) {
      await handleClearAuth()
      return
    }

    setChromeAction(forceRefresh ? 'refresh' : 'apply')
    try {
      const res = await window.renderRace.importChromeProfile(
        selectedProfile,
        uniqueUrls.length > 0 ? uniqueUrls : [primaryUrl],
        slotIds,
        forceRefresh
      )
      setImportRes(res)
      onChangeAuthState({
        mode: 'chrome-profile',
        chromeProfile: res.profileDirectory || selectedProfile,
        chromeProfileName: res.profileName || selectedProfile,
        cookieCount: res.cookieCount,
        localStorageCount: res.localStorageCount
      })
    } catch (err: unknown) {
      const e = err as { message?: string }
      setErrorMsg(e?.message || 'Failed to import Chrome profile')
    } finally {
      setChromeAction('idle')
    }
  }

  const handleImportStateFile = async () => {
    setErrorMsg(null)
    setImportRes(null)
    setWindowSyncRes(null)
    setResetDone(false)
    setImportingFile(true)
    try {
      const res = await window.renderRace.importStorageState(slotIds)
      if (!res.canceled) {
        setImportRes(res)
        onChangeAuthState({
          mode: 'state-file',
          stateFilePath: res.filePath,
          cookieCount: res.cookieCount,
          localStorageCount: res.localStorageCount
        })
      }
    } catch (err: unknown) {
      const e = err as { message?: string }
      setErrorMsg(e?.message || 'Failed to import storageState file')
    } finally {
      setImportingFile(false)
    }
  }

  const handleOpenLogin = async () => {
    setErrorMsg(null)
    await window.renderRace.openAuthWindow(primaryUrl)
  }

  const handleSyncWindow = async () => {
    setErrorMsg(null)
    setImportRes(null)
    setResetDone(false)
    setSyncingWindow(true)
    try {
      const res = await window.renderRace.syncAuthCookies(primaryUrl, slotIds)
      setWindowSyncRes(res)
      onChangeAuthState({
        mode: 'login-window',
        cookieCount: res.syncedCount
      })
    } catch (err: unknown) {
      const e = err as { message?: string }
      setErrorMsg(e?.message || 'Failed to sync cookies')
    } finally {
      setSyncingWindow(false)
    }
  }

  const handleClearAuth = async () => {
    setErrorMsg(null)
    setClearing(true)
    try {
      await window.renderRace.clearAuthState(slotIds)
      setImportRes(null)
      setWindowSyncRes(null)
      setSelectedProfile('')
      setResetDone(true)
      onChangeAuthState({ mode: 'none' })
    } finally {
      setClearing(false)
    }
  }

  const profiles = discovery?.profiles || []
  const hasExtractor = Boolean(discovery?.extractor)
  const canApplySelection =
    !isBusy &&
    slotIds.length > 0 &&
    (!selectedProfile || hasExtractor)
  const canForceRefresh = !isBusy && hasExtractor && Boolean(selectedProfile) && slotIds.length > 0

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-16 p-4"
      style={{ backgroundColor: 'var(--glass-backdrop)', backdropFilter: 'blur(4px)' }}
      onClick={() => {
        if (!isBusy) onClose()
      }}
    >
      <div
        className="jo-glass-popover jo-pop-in w-full max-w-[490px] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <UserRound className="h-4 w-4" style={{ color: 'var(--text-secondary)' }} />
            <div>
              <h3 className="text-[14px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                {t.authModalTitle}
              </h3>
              <p className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                {t.authModalSub(uniqueUrls.length || 1, slotIds.length)}
              </p>
            </div>
          </div>
          <button
            type="button"
            aria-label={t.closeAria}
            disabled={isBusy}
            onClick={onClose}
            className="jo-btn-icon h-7 w-7 shrink-0"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Section 1: Single-Select Local Chrome Profile Dropdown */}
        <div
          className="mt-4 rounded-[14px] p-3"
          style={{
            backgroundColor: 'var(--surface-pill)',
            border:
              authState.mode === 'chrome-profile'
                ? '1px solid var(--status-success)'
                : '1px solid var(--border-hairline)'
          }}
        >
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <Globe className="h-3.5 w-3.5" style={{ color: 'var(--text-secondary)' }} />
              <span className="text-[12px] font-semibold" style={{ color: 'var(--text-primary)' }}>
                {t.selectChromeProfile}
              </span>
              {discovery?.extractor && (
                <span
                  className="rounded-[6px] px-1.5 py-0.5 font-mono text-[10px]"
                  style={{
                    backgroundColor: 'var(--surface-selected)',
                    color: 'var(--text-muted)'
                  }}
                >
                  {discovery.extractor}
                </span>
              )}
            </div>
            <span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
              {t.cache24hHint}
            </span>
          </div>

          {loadingProfiles ? (
            <div className="mt-2.5 flex items-center gap-1.5 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              <Loader2 className="h-3 w-3 animate-spin" />
              <span>{t.discoveringProfiles}</span>
            </div>
          ) : profiles.length === 0 ? (
            <div className="mt-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {t.noProfilesFound}
            </div>
          ) : (
            <div className="mt-2.5 flex items-center gap-2">
              <div className="jo-input-shell flex min-w-0 flex-1 items-center px-2.5 py-1.5">
                <select
                  value={selectedProfile}
                  disabled={isBusy}
                  onChange={(e) => setSelectedProfile(e.target.value)}
                  aria-label={t.selectChromeProfile}
                  className="jo-bare-input w-full cursor-pointer text-[12px] font-medium disabled:opacity-50"
                >
                  <option value="">{t.noProfileOption}</option>
                  {profiles.map((p) => (
                    <option key={p.directory} value={p.directory}>
                      {p.name} ({p.directory}
                      {p.isLastUsed ? ` · ${t.profileRecentTag}` : ''}
                      {p.userName ? ` · ${p.userName}` : ''})
                    </option>
                  ))}
                </select>
              </div>

              <button
                type="button"
                disabled={!canApplySelection}
                onClick={() => void handleApplyChromeProfile(false)}
                className="jo-pill-btn shrink-0 px-3.5 py-1.5 text-[12px] font-medium"
                style={{
                  backgroundColor: canApplySelection ? 'var(--action-primary)' : 'var(--surface-hover)',
                  color: canApplySelection ? 'var(--action-on-primary)' : 'var(--text-muted)'
                }}
              >
                {chromeAction === 'apply' || clearing ? (
                  <>
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    <span>{clearing ? t.resettingBtn : t.syncingBtn}</span>
                  </>
                ) : (
                  <span>{t.applyBtn}</span>
                )}
              </button>

              <button
                type="button"
                disabled={!canForceRefresh}
                onClick={() => void handleApplyChromeProfile(true)}
                aria-label={t.forceRefreshAria}
                title={t.forceRefreshTip}
                className="jo-btn-icon h-8 w-8 shrink-0"
                style={{
                  backgroundColor: 'var(--surface-canvas)',
                  border: '1px solid var(--border-hairline)'
                }}
              >
                <RefreshCw className={`h-3.5 w-3.5 ${chromeAction === 'refresh' ? 'animate-spin' : ''}`} />
              </button>
            </div>
          )}

          {!loadingProfiles && profiles.length > 0 && !hasExtractor && (
            <div className="mt-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {t.noExtractorHint}
            </div>
          )}
        </div>

        {/* Section 2: Import storageState.json */}
        <div
          className="mt-3 flex items-center justify-between gap-3 rounded-[12px] px-3 py-2.5"
          style={{
            backgroundColor: 'var(--surface-pill)',
            border:
              authState.mode === 'state-file'
                ? '1px solid var(--status-success)'
                : '1px solid var(--border-hairline)'
          }}
        >
          <div className="min-w-0">
            <div className="text-[12px] font-medium" style={{ color: 'var(--text-primary)' }}>
              {t.importStateTitle}
            </div>
            <div className="truncate text-[11px]" style={{ color: 'var(--text-muted)' }}>
              {authState.mode === 'state-file' && authState.stateFilePath
                ? authState.stateFilePath
                : t.importStateDesc}
            </div>
          </div>
          <button
            type="button"
            disabled={isBusy || slotIds.length === 0}
            onClick={handleImportStateFile}
            className="jo-pill-btn shrink-0 px-3 py-1 text-[11px] font-medium"
            style={{
              backgroundColor: 'var(--surface-selected)',
              color: isBusy ? 'var(--text-muted)' : 'var(--text-primary)',
              border: '1px solid var(--border-control)',
              opacity: isBusy ? 0.55 : 1
            }}
          >
            <FileJson className="h-3.5 w-3.5" />
            <span>{importingFile ? t.importingBtn : t.chooseFile}</span>
          </button>
        </div>

        {/* Section 3: Built-in Login Window */}
        <div
          className="mt-3 flex items-center gap-2 pt-3"
          style={{ borderTop: '1px solid var(--border-hairline)' }}
        >
          <button
            type="button"
            disabled={isBusy}
            onClick={handleOpenLogin}
            className="jo-pill-btn flex-1 py-1.5 text-[11px] font-medium"
            style={{
              backgroundColor: 'var(--surface-pill)',
              color: 'var(--text-secondary)',
              border: '1px solid var(--border-hairline)',
              opacity: isBusy ? 0.5 : 1
            }}
          >
            <ExternalLink className="h-3.5 w-3.5" />
            {t.openLoginWindow}
          </button>
          <button
            type="button"
            disabled={isBusy || slotIds.length === 0}
            onClick={handleSyncWindow}
            className="jo-pill-btn flex-1 py-1.5 text-[11px] font-medium"
            style={{
              backgroundColor: 'var(--surface-pill)',
              color: 'var(--text-secondary)',
              border: '1px solid var(--border-hairline)',
              opacity: isBusy ? 0.5 : 1
            }}
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingWindow ? 'animate-spin' : ''}`} />
            {t.syncWindowCookies}
          </button>
        </div>

        {/* Feedback */}
        {importRes && (
          <div
            className="mt-3 flex items-start gap-2 rounded-[12px] p-2.5 text-[12px]"
            style={{
              backgroundColor: 'var(--status-success-bg)',
              color: 'var(--status-success)'
            }}
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="min-w-0 font-medium">
              {importRes.profileName
                ? t.appliedChromeMsg(
                    importRes.profileName,
                    Boolean(importRes.fromCache),
                    importRes.cookieCount,
                    importRes.localStorageCount
                  )
                : t.appliedFileMsg(importRes.cookieCount, importRes.localStorageCount)}
            </div>
          </div>
        )}

        {windowSyncRes && (
          <div
            className="mt-3 flex items-start gap-2 rounded-[12px] p-2.5 text-[12px]"
            style={{
              backgroundColor: 'var(--status-success-bg)',
              color: 'var(--status-success)'
            }}
          >
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="min-w-0 font-medium">
              {t.syncedWindowMsg(windowSyncRes.syncedCount, slotIds.length)}
            </div>
          </div>
        )}

        {resetDone && (
          <div
            className="mt-3 flex items-center gap-2 rounded-[12px] p-2.5 text-[12px]"
            style={{
              backgroundColor: 'var(--surface-pill)',
              color: 'var(--text-secondary)',
              border: '1px solid var(--border-hairline)'
            }}
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" style={{ color: 'var(--status-success)' }} />
            <span>{t.resetDoneMsg}</span>
          </div>
        )}

        {errorMsg && (
          <div
            className="mt-3 flex items-start gap-2 rounded-[12px] p-2.5 text-[12px]"
            style={{
              backgroundColor: 'var(--status-danger-bg)',
              color: 'var(--status-danger)'
            }}
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span className="min-w-0 break-all">{errorMsg}</span>
          </div>
        )}

        {/* Footer */}
        <div
          className="mt-4 flex items-center justify-between pt-3"
          style={{ borderTop: '1px solid var(--border-hairline)' }}
        >
          <button
            type="button"
            disabled={isBusy}
            onClick={() => void handleClearAuth()}
            title={t.resetAuthTip}
            className="jo-pill-btn px-3 py-1.5 text-[11px] font-medium"
            style={{
              backgroundColor:
                authState.mode !== 'none' ? 'var(--status-danger-bg)' : 'var(--surface-pill)',
              color:
                authState.mode !== 'none' ? 'var(--status-danger)' : 'var(--text-secondary)',
              border: '1px solid var(--border-hairline)',
              opacity: isBusy ? 0.5 : 1
            }}
          >
            <Trash2 className="h-3 w-3" />
            <span>{clearing ? t.resettingBtn : t.resetAuthBtn}</span>
          </button>

          <button
            type="button"
            disabled={isBusy}
            onClick={onClose}
            className="jo-pill-btn px-4 py-1.5 text-[12px] font-medium"
            style={{
              backgroundColor: isBusy ? 'var(--surface-pill)' : 'var(--action-primary)',
              color: isBusy ? 'var(--text-muted)' : 'var(--action-on-primary)'
            }}
          >
            {t.done}
          </button>
        </div>
      </div>
    </div>
  )
}
