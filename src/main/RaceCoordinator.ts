import { BrowserWindow, session, type CookiesSetDetails } from 'electron'
import type {
  LiveNetworkSample,
  RaceStateEvent,
  SlotConfig,
  SlotMetrics,
  StartRacePayload
} from '../shared/types'
import { NetworkJitterEngine } from './NetworkJitterEngine'
import { SlotController } from './SlotController'

const AUTH_PARTITION = 'persist:render-race-auth-hub'

export class RaceCoordinator {
  private controllers = new Map<string, SlotController>()
  private jitterEngine: NetworkJitterEngine
  private activeRunId = ''
  private activeSlotIds = new Set<string>()
  private completedSlotIds = new Set<string>()
  private raceTimeoutTimer: NodeJS.Timeout | null = null
  private authWindow: BrowserWindow | null = null
  private getMainWindow: () => BrowserWindow | null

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
      return { ok: true }
    }
    const ctrl = new SlotController(
      slotId,
      webContentsId,
      partition,
      (metrics) => this.sendToRenderer('race:slot-metrics', metrics),
      (finishedSlotId, runId) => this.handleSlotStopped(finishedSlotId, runId)
    )
    this.controllers.set(slotId, ctrl)
    return { ok: true }
  }

  unregisterSlot(slotId: string): void {
    const ctrl = this.controllers.get(slotId)
    if (ctrl) {
      ctrl.dispose()
      this.controllers.delete(slotId)
    }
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

  async startRace(payload: StartRacePayload): Promise<{ runId: string }> {
    this.clearTimers()
    this.jitterEngine.stop()

    const runId = `run-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    this.activeRunId = runId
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
      // Abort if a newer race started during warmup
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
    // Keep network emulation active for 1.5s if pages are still loading remaining assets, then stop jitter loop
    setTimeout(() => {
      if (this.activeRunId === runId) {
        this.jitterEngine.stop()
      }
    }, 1500)
    this.emitRaceState({ runId, phase: 'completed' })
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
    this.sendToRenderer('race:state', state)
  }

  private sendToRenderer(channel: string, data: SlotMetrics | LiveNetworkSample | RaceStateEvent): void {
    const win = this.getMainWindow()
    if (win && !win.isDestroyed()) {
      win.webContents.send(channel, data)
    }
  }
}
