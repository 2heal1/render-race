import { BrowserWindow, dialog, session, type CookiesSetDetails } from 'electron'
import fs from 'fs'
import os from 'os'
import path from 'path'
import type {
  ChromeProfilesDiscovery,
  ImportStateResult,
  LiveNetworkSample,
  RaceStateEvent,
  RunSummaryResult,
  SlotConfig,
  SlotMetrics,
  StartRacePayload,
  StorageStateCookie,
  VariantResultSummary
} from '../shared/types'
import { NetworkJitterEngine } from './NetworkJitterEngine'
import { SlotController } from './SlotController'
import {
  applyCookiesToSlotSessions,
  buildLocalStorageInitScript,
  loadStorageStateFile,
  toImportStateResult
} from './storageState'
import {
  discoverChromeProfiles,
  extractStorageStateFromChromeProfile
} from './chromeProfiles'

const AUTH_PARTITION = 'persist:render-race-auth-hub'
const DATA_DIR = path.join(os.homedir(), '.render-race')
export const LAST_RUN_FILE = path.join(DATA_DIR, 'last-run.json')

export class RaceCoordinator {
  private controllers = new Map<string, SlotController>()
  private jitterEngine: NetworkJitterEngine
  private activeRunId = ''
  private activePhase: RaceStateEvent['phase'] = 'idle'
  private activePayload: StartRacePayload | null = null
  private activeSlotIds = new Set<string>()
  private completedSlotIds = new Set<string>()
  private raceTimeoutTimer: NodeJS.Timeout | null = null
  private authWindow: BrowserWindow | null = null
  private getMainWindow: () => BrowserWindow | null

  private lastRunSummary: RunSummaryResult | null = null
  private activeCookies: StorageStateCookie[] = []
  private activeLocalStorageScript: string | null = null
  private runCompletionWaiters = new Map<string, Array<(summary: RunSummaryResult) => void>>()
  private slotRegisterListeners = new Set<() => void>()

  constructor(getMainWindow: () => BrowserWindow | null) {
    this.getMainWindow = getMainWindow
    this.jitterEngine = new NetworkJitterEngine((sample) => {
      this.sendToRenderer('race:network-sample', sample)
    })
  }

  registerSlot(slotId: string, webContentsId: number, partition: string): { ok: boolean } {
    const existing = this.controllers.get(slotId)
    if (existing) {
      existing.updateWebContentsId(webContentsId)
    } else {
      const ctrl = new SlotController(
        slotId,
        webContentsId,
        partition,
        (metrics) => this.sendToRenderer('race:slot-metrics', metrics),
        (finishedSlotId, runId) => this.handleSlotStopped(finishedSlotId, runId)
      )
      if (this.activeLocalStorageScript) {
        ctrl.setLocalStorageInitScript(this.activeLocalStorageScript)
      }
      if (this.activeCookies.length > 0) {
        void applyCookiesToSlotSessions(this.activeCookies, [slotId])
      }
      this.controllers.set(slotId, ctrl)
    }

    for (const listener of this.slotRegisterListeners) {
      listener()
    }
    return { ok: true }
  }

  unregisterSlot(slotId: string): void {
    const ctrl = this.controllers.get(slotId)
    if (ctrl) {
      ctrl.dispose()
      this.controllers.delete(slotId)
    }
  }

  getPhase(): RaceStateEvent['phase'] {
    return this.activePhase
  }

  getRegisteredSlotIds(): string[] {
    const ids: string[] = []
    for (const [id, ctrl] of this.controllers.entries()) {
      if (ctrl.getWebContents()) ids.push(id)
    }
    return ids
  }

  getLastRunSummary(): RunSummaryResult | null {
    if (this.lastRunSummary) return this.lastRunSummary
    try {
      if (fs.existsSync(LAST_RUN_FILE)) {
        return JSON.parse(fs.readFileSync(LAST_RUN_FILE, 'utf8')) as RunSummaryResult
      }
    } catch {
      // ignore corrupted file
    }
    return null
  }

  async waitForSlotsRegistered(slotIds: string[], timeoutMs = 8000): Promise<boolean> {
    if (slotIds.length === 0) return true
    const allReady = () =>
      slotIds.every((id) => {
        const ctrl = this.controllers.get(id)
        return Boolean(ctrl && ctrl.getWebContents())
      })

    if (allReady()) return true

    return new Promise<boolean>((resolve) => {
      let done = false
      const finish = (ok: boolean) => {
        if (done) return
        done = true
        clearTimeout(timer)
        this.slotRegisterListeners.delete(check)
        resolve(ok)
      }
      const check = () => {
        if (allReady()) finish(true)
      }
      const timer = setTimeout(() => finish(allReady()), timeoutMs)
      this.slotRegisterListeners.add(check)
      check()
    })
  }

  async clearAllCaches(slotIds: string[]): Promise<void> {
    await Promise.allSettled(
      slotIds.map(async (id) => {
        const ctrl = this.controllers.get(id)
        if (ctrl) {
          await ctrl.clearCache()
        } else {
          await session.fromPartition(`persist:slot-${id}`).clearCache()
        }
      })
    )
  }

  openDevTools(slotId: string): void {
    this.controllers.get(slotId)?.openDevTools()
  }

  async runAndWait(payload: StartRacePayload): Promise<RunSummaryResult> {
    const { runId } = await this.startRace(payload)

    if (this.activeSlotIds.size === 0) {
      return {
        ok: false,
        runId,
        timestamp: new Date().toISOString(),
        winner: null,
        winnerMs: null,
        cache: payload.globalConfig.allowCache ? 'allowed' : 'disabled',
        warmUpFirst: Boolean(payload.warmUpFirst),
        network: payload.globalConfig.network,
        stopCondition: payload.globalConfig.stopCondition,
        results: []
      }
    }

    if (this.lastRunSummary && this.lastRunSummary.runId === runId) {
      return this.lastRunSummary
    }

    return new Promise<RunSummaryResult>((resolve) => {
      const list = this.runCompletionWaiters.get(runId) || []
      list.push(resolve)
      this.runCompletionWaiters.set(runId, list)
    })
  }

  async startRace(payload: StartRacePayload): Promise<{ runId: string }> {
    this.clearTimers()
    this.jitterEngine.stop()

    const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    this.activeRunId = runId
    this.activePayload = payload
    this.activeSlotIds.clear()
    this.completedSlotIds.clear()

    const runnable: Array<{ config: SlotConfig; ctrl: SlotController }> = []
    for (const slot of payload.slots) {
      if (!slot.enabled || !slot.url.trim()) continue
      const ctrl = this.controllers.get(slot.id)
      if (!ctrl || !ctrl.getWebContents()) continue
      runnable.push({ config: slot, ctrl })
      this.activeSlotIds.add(slot.id)
    }

    if (runnable.length === 0) {
      this.emitRaceState({ runId, phase: 'idle' })
      return { runId }
    }

    const targets = runnable.map((r) => r.ctrl)

    // Optional warm-up pass when testing cached performance
    if (payload.warmUpFirst && payload.globalConfig.allowCache) {
      this.emitRaceState({ runId, phase: 'warming' })
      await this.jitterEngine.resetTargets(targets)
      await Promise.all(
        runnable.map((r) =>
          r.ctrl.prepareForRun(
            `${runId}-warmup`,
            r.config.url,
            r.config.headers,
            r.config.headerScope,
            payload.globalConfig,
            { isWarmUp: true, clearCache: false }
          )
        )
      )
      await Promise.all(runnable.map((r) => r.ctrl.resetToBlank()))
      if (this.activeRunId !== runId) return { runId }

      await Promise.all(
        runnable.map((r) => this.loadAndWaitShort(r.ctrl, r.config.url, 8000))
      )
      if (this.activeRunId !== runId) return { runId }
    }

    // Prepare timed race
    this.emitRaceState({ runId, phase: 'preparing' })

    await Promise.all(
      runnable.map((r) =>
        r.ctrl.prepareForRun(
          runId,
          r.config.url,
          r.config.headers,
          r.config.headerScope,
          payload.globalConfig,
          {
            isWarmUp: false,
            clearCache: Boolean(payload.clearCacheBeforeRun)
          }
        )
      )
    )

    // Bring all slots to clean blank page before starting network throttle & simultaneous launch
    await this.jitterEngine.resetTargets(targets)
    await Promise.all(runnable.map((r) => r.ctrl.resetToBlank()))
    if (this.activeRunId !== runId) return { runId }

    // Apply synchronized network conditions / jitter engine
    await this.jitterEngine.start(targets, payload.globalConfig.network)
    if (this.activeRunId !== runId) return { runId }

    const startedAt = Date.now()
    this.emitRaceState({ runId, phase: 'running', startedAt })

    // Timeout guard
    const timeoutMs = Math.max(2000, payload.globalConfig.stopCondition.timeoutMs || 30000)
    this.raceTimeoutTimer = setTimeout(() => {
      if (this.activeRunId !== runId) return
      for (const r of runnable) {
        if (!this.completedSlotIds.has(r.config.id)) {
          r.ctrl.markTimeout(timeoutMs)
          this.completedSlotIds.add(r.config.id)
        }
      }
      this.finishRace(runId)
    }, timeoutMs)

    // Simultaneous ignition on the exact same tick
    void Promise.allSettled(
      runnable.map((r) => r.ctrl.launchUrl(r.config.url, startedAt))
    )

    return { runId }
  }

  async stopRace(): Promise<void> {
    this.clearTimers()
    const targets = Array.from(this.controllers.values())
    await this.jitterEngine.resetTargets(targets)
    for (const ctrl of targets) {
      ctrl.stopLoading()
    }
    const prevRunId = this.activeRunId
    this.activeRunId = ''
    this.emitRaceState({ runId: prevRunId, phase: 'idle' })
  }

  async openAuthWindow(initialUrl?: string): Promise<void> {
    if (this.authWindow && !this.authWindow.isDestroyed()) {
      this.authWindow.focus()
      if (initialUrl) {
        void this.authWindow.loadURL(initialUrl).catch(() => {})
      }
      return
    }

    const parent = this.getMainWindow()
    this.authWindow = new BrowserWindow({
      width: 1080,
      height: 760,
      title: 'Render Race — 登录态采集窗口 (登录完成后回主界面点同步 Cookie)',
      parent: parent ?? undefined,
      webPreferences: {
        partition: AUTH_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true
      }
    })

    this.authWindow.on('closed', () => {
      this.authWindow = null
    })

    const target = initialUrl && /^https?:\/\//i.test(initialUrl) ? initialUrl : 'https://example.com'
    void this.authWindow.loadURL(target).catch(() => {})
  }

  async syncAuthCookies(
    targetUrl: string,
    slotIds: string[]
  ): Promise<{ syncedCount: number; domains: string[] }> {
    const authSession = session.fromPartition(AUTH_PARTITION)
    const allCookies = await authSession.cookies.get({})

    let filterHost = ''
    try {
      filterHost = new URL(targetUrl).hostname.toLowerCase()
    } catch {
      filterHost = ''
    }

    const cookiesToSync = allCookies.filter((cookie) => {
      if (!filterHost) return true
      const domain = (cookie.domain || '').replace(/^\./, '').toLowerCase()
      if (!domain) return false
      return (
        filterHost === domain ||
        filterHost.endsWith('.' + domain) ||
        domain.endsWith('.' + filterHost.split('.').slice(-2).join('.'))
      )
    })

    const effectiveCookies = cookiesToSync.length > 0 ? cookiesToSync : allCookies
    const domainSet = new Set<string>()
    let syncedCount = 0

    for (const slotId of slotIds) {
      const slotSession = session.fromPartition(`persist:slot-${slotId}`)
      for (const c of effectiveCookies) {
        if (!c.domain) continue
        const cleanDomain = c.domain.replace(/^\./, '')
        const scheme = c.secure ? 'https' : 'http'
        const cookieUrl = `${scheme}://${cleanDomain}${c.path || '/'}`
        const details: CookiesSetDetails = {
          url: cookieUrl,
          name: c.name,
          value: c.value,
          domain: c.domain,
          path: c.path,
          secure: c.secure,
          httpOnly: c.httpOnly,
          expirationDate: c.expirationDate,
          sameSite: c.sameSite
        }
        try {
          await slotSession.cookies.set(details)
          domainSet.add(cleanDomain)
          syncedCount += 1
        } catch {
          // Skip host-only or invalid cookie combinations silently
        }
      }
    }

    return {
      syncedCount: effectiveCookies.length,
      domains: Array.from(domainSet).slice(0, 12)
    }
  }

  async importStorageState(slotIds: string[], filePath?: string): Promise<ImportStateResult> {
    let targetPath = filePath
    if (!targetPath) {
      const parent = this.getMainWindow()
      const res = await dialog.showOpenDialog(parent ?? undefined as unknown as BrowserWindow, {
        title: '选择登录态文件 (storageState.json)',
        properties: ['openFile'],
        filters: [{ name: 'JSON Storage State', extensions: ['json'] }]
      })
      if (res.canceled || res.filePaths.length === 0) {
        return { canceled: true, cookieCount: 0, originCount: 0, localStorageCount: 0 }
      }
      targetPath = res.filePaths[0]
    }

    const parsed = loadStorageStateFile(targetPath)
    const appliedCookies = await applyCookiesToSlotSessions(parsed.cookies, slotIds)
    const lsScript = buildLocalStorageInitScript(parsed.originLocalStorage)

    this.activeCookies = parsed.cookies
    this.activeLocalStorageScript = lsScript
    for (const ctrl of this.controllers.values()) {
      ctrl.setLocalStorageInitScript(lsScript)
    }

    return toImportStateResult(parsed, appliedCookies)
  }

  listChromeProfiles(): ChromeProfilesDiscovery {
    return discoverChromeProfiles()
  }

  async importChromeProfile(
    profile: string,
    targetUrls: string[],
    slotIds: string[],
    forceRefresh?: boolean
  ): Promise<ImportStateResult> {
    const extracted = await extractStorageStateFromChromeProfile(profile, targetUrls, {
      forceRefresh
    })
    try {
      const imported = await this.importStorageState(slotIds, extracted.stateFilePath)
      return {
        ...imported,
        filePath: undefined,
        profileName: extracted.profile.name,
        profileDirectory: extracted.profile.directory,
        fromCache: extracted.fromCache
      }
    } finally {
      extracted.cleanup()
    }
  }

  async clearAuthState(slotIds: string[]): Promise<void> {
    this.activeCookies = []
    this.activeLocalStorageScript = null
    for (const ctrl of this.controllers.values()) {
      ctrl.setLocalStorageInitScript(null)
    }
    const allIds = Array.from(new Set([...slotIds, ...this.controllers.keys()]))
    await Promise.allSettled(
      allIds.map(async (id) => {
        const ses = session.fromPartition(`persist:slot-${id}`)
        await ses.clearStorageData({ storages: ['cookies', 'localstorage'] })
      })
    )
  }

  dispose(): void {
    this.clearTimers()
    this.jitterEngine.stop()
    for (const ctrl of this.controllers.values()) {
      ctrl.dispose()
    }
    this.controllers.clear()
    if (this.authWindow && !this.authWindow.isDestroyed()) {
      this.authWindow.close()
    }
  }

  private handleSlotStopped(slotId: string, runId: string): void {
    if (runId !== this.activeRunId) return
    this.completedSlotIds.add(slotId)
    if (this.completedSlotIds.size >= this.activeSlotIds.size && this.activeSlotIds.size > 0) {
      this.finishRace(runId)
    }
  }

  private finishRace(runId: string): void {
    if (this.activeRunId !== runId) return
    this.clearTimers()
    this.emitRaceState({ runId, phase: 'completed' })

    // Allow ~350ms for async CDP Network.loadingFinished / getResponseBody / DOM-size telemetry to settle
    setTimeout(() => {
      if (this.activeRunId !== runId) return
      const summary = this.buildRunSummary(runId)
      this.lastRunSummary = summary
      this.persistLastRun(summary)

      const waiters = this.runCompletionWaiters.get(runId)
      if (waiters) {
        this.runCompletionWaiters.delete(runId)
        for (const resolve of waiters) resolve(summary)
      }
    }, 350)

    // Keep network emulation briefly for trailing subresources, then stop jitter loop
    setTimeout(() => {
      if (this.activeRunId === runId) {
        this.jitterEngine.stop()
      }
    }, 1500)
  }

  private buildRunSummary(runId: string): RunSummaryResult {
    const payload = this.activePayload
    const slots = (payload?.slots || []).filter((s) => s.enabled && s.url.trim())

    let fastestMs: number | null = null
    for (const slot of slots) {
      const m = this.controllers.get(slot.id)?.getMetrics()
      if (m?.status === 'stopped' && typeof m.stoppedAtMs === 'number') {
        if (fastestMs === null || m.stoppedAtMs < fastestMs) {
          fastestMs = m.stoppedAtMs
        }
      }
    }

    let winner: string | null = null
    const results: VariantResultSummary[] = slots.map((slot) => {
      const m = this.controllers.get(slot.id)?.getMetrics()
      const stoppedAtMs = typeof m?.stoppedAtMs === 'number' ? m.stoppedAtMs : null
      const isWinner =
        m?.status === 'stopped' &&
        stoppedAtMs !== null &&
        fastestMs !== null &&
        Math.abs(stoppedAtMs - fastestMs) < 0.5
      if (isWinner && winner === null) {
        winner = slot.name
      }
      const deltaMs =
        m?.status === 'stopped' && stoppedAtMs !== null && fastestMs !== null
          ? Math.round((stoppedAtMs - fastestMs) * 10) / 10
          : null

      const activeHeaders: Record<string, string> = {}
      for (const h of slot.headers) {
        if (h.enabled && h.key.trim()) {
          activeHeaders[h.key.trim()] = h.value
        }
      }

      return {
        slotId: slot.id,
        name: slot.name,
        url: slot.url,
        headers: activeHeaders,
        headerScope: slot.headerScope,
        status: m?.status ?? 'idle',
        stoppedAtMs,
        deltaMs,
        isWinner,
        stopReason: m?.stopReason ?? null,
        errorMessage: m?.errorMessage ?? null,
        ttfbMs: typeof m?.ttfbMs === 'number' ? m.ttfbMs : null,
        fcpMs: typeof m?.fcpMs === 'number' ? m.fcpMs : null,
        lcpMs: typeof m?.lcpMs === 'number' ? m.lcpMs : null,
        dclMs: typeof m?.dclMs === 'number' ? m.dclMs : null,
        loadMs: typeof m?.loadMs === 'number' ? m.loadMs : null,
        htmlTransferBytes: m?.htmlTransferBytes ?? 0,
        htmlRawBytes: m?.htmlRawBytes ?? 0,
        domOuterHtmlBytes: typeof m?.domOuterHtmlBytes === 'number' ? m.domOuterHtmlBytes : null,
        htmlEncoding: m?.htmlEncoding ?? null,
        httpStatus: typeof m?.httpStatus === 'number' ? m.httpStatus : null,
        httpProtocol: m?.httpProtocol ?? null,
        fromCache: m?.fromCache ?? 'none',
        requestHeaders: m?.requestHeaders,
        responseHeaders: m?.responseHeaders
      }
    })

    return {
      ok: results.some((r) => r.status === 'stopped'),
      runId,
      timestamp: new Date().toISOString(),
      winner,
      winnerMs: fastestMs,
      cache: payload?.globalConfig.allowCache ? 'allowed' : 'disabled',
      warmUpFirst: Boolean(payload?.warmUpFirst),
      network: payload?.globalConfig.network ?? {
        preset: 'none',
        latencyMs: 0,
        downloadKbps: 0,
        uploadKbps: 0,
        jitterEnabled: false,
        jitterPercent: 0,
        jitterIntervalMs: 250
      },
      stopCondition: payload?.globalConfig.stopCondition ?? {
        type: 'fcp',
        timeoutMs: 30000
      },
      results
    }
  }

  private persistLastRun(summary: RunSummaryResult): void {
    try {
      fs.mkdirSync(DATA_DIR, { recursive: true })
      fs.writeFileSync(LAST_RUN_FILE, JSON.stringify(summary, null, 2), 'utf8')
    } catch {
      // ignore disk write errors
    }
  }

  private clearTimers(): void {
    if (this.raceTimeoutTimer) {
      clearTimeout(this.raceTimeoutTimer)
      this.raceTimeoutTimer = null
    }
  }

  private async loadAndWaitShort(
    ctrl: SlotController,
    url: string,
    maxWaitMs: number
  ): Promise<void> {
    const wc = ctrl.getWebContents()
    if (!wc) return
    await new Promise<void>((resolve) => {
      let done = false
      const finish = () => {
        if (done) return
        done = true
        resolve()
      }
      const timer = setTimeout(finish, maxWaitMs)
      wc.once('did-finish-load', () => {
        clearTimeout(timer)
        finish()
      })
      wc.once('did-fail-load', () => {
        clearTimeout(timer)
        finish()
      })
      void ctrl.launchUrl(url, Date.now()).catch(finish)
    })
  }

  private emitRaceState(state: RaceStateEvent): void {
    this.activePhase = state.phase
    this.sendToRenderer('race:state', state)
  }

  private sendToRenderer(channel: string, data: SlotMetrics | LiveNetworkSample | RaceStateEvent): void {
    const win = this.getMainWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send(channel, data)
    }
  }
}
