import { session, webContents, type WebContents } from 'electron'
import type {
  GlobalRaceConfig,
  HeaderEntry,
  HeaderScope,
  SlotMetrics,
  SlotRunStatus
} from '../shared/types'
import { buildProbeScript } from './probeBuilder'
import type { NetworkTarget } from './NetworkJitterEngine'

function getRootDomain(hostname: string): string {
  const clean = hostname.toLowerCase().replace(/\.$/, '')
  if (clean === 'localhost' || /^\d+\.\d+\.\d+\.\d+$/.test(clean) || clean.includes(':')) {
    return clean
  }
  const parts = clean.split('.')
  if (parts.length <= 2) return clean
  // Handle common two-part public suffixes (.co.uk, .com.cn, .com.hk, etc.)
  const lastTwo = parts.slice(-2).join('.')
  const multiPartTlds = new Set(['com.cn', 'net.cn', 'org.cn', 'co.uk', 'co.jp', 'com.hk', 'com.sg'])
  if (multiPartTlds.has(lastTwo) && parts.length >= 3) {
    return parts.slice(-3).join('.')
  }
  return lastTwo
}

function normalizeHeadersRecord(headers: Record<string, unknown> | undefined): Record<string, string> {
  if (!headers) return {}
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(headers)) {
    if (v === undefined || v === null) continue
    out[k] = Array.isArray(v) ? v.join(', ') : String(v)
  }
  return out
}

function getHeaderCaseInsensitive(
  headers: Record<string, string> | undefined,
  name: string
): string | undefined {
  if (!headers) return undefined
  const lower = name.toLowerCase()
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return v
  }
  return undefined
}

export class SlotController implements NetworkTarget {
  readonly slotId: string
  readonly partition: string
  private wcId: number
  private attached = false
  private mainFrameId: string | null = null
  private probeScriptId: string | null = null
  private stateScriptId: string | null = null
  private localStorageInitScript: string | null = null

  // Per-run state
  private currentRunId = ''
  private isWarmUpRun = false
  private currentStopConditionType = 'fcp'
  private docRequestId: string | null = null
  private metrics: SlotMetrics
  private lastEmitTime = 0
  private emitTimer: NodeJS.Timeout | null = null

  private onMetrics: (metrics: SlotMetrics) => void
  private onSlotStopped: (slotId: string, runId: string) => void

  constructor(
    slotId: string,
    wcId: number,
    partition: string,
    onMetrics: (metrics: SlotMetrics) => void,
    onSlotStopped: (slotId: string, runId: string) => void
  ) {
    this.slotId = slotId
    this.wcId = wcId
    this.partition = partition
    this.onMetrics = onMetrics
    this.onSlotStopped = onSlotStopped
    this.metrics = this.createEmptyMetrics('')
  }

  getWebContents(): WebContents | null {
    const wc = webContents.fromId(this.wcId)
    if (!wc || wc.isDestroyed()) return null
    return wc
  }

  updateWebContentsId(wcId: number): void {
    if (this.wcId !== wcId) {
      this.wcId = wcId
      this.attached = false
      this.mainFrameId = null
      this.probeScriptId = null
      this.stateScriptId = null
    }
  }

  setLocalStorageInitScript(script: string | null): void {
    this.localStorageInitScript = script
  }

  async ensureAttached(): Promise<boolean> {
    const wc = this.getWebContents()
    if (!wc) return false

    if (this.attached && wc.debugger.isAttached()) {
      return true
    }

    try {
      if (!wc.debugger.isAttached()) {
        wc.debugger.attach('1.3')
      }
      wc.debugger.removeAllListeners('message')
      wc.debugger.removeAllListeners('detach')

      wc.debugger.on('message', (_event, method, params) => {
        this.handleCdpMessage(method, params)
      })
      wc.debugger.on('detach', () => {
        this.attached = false
        this.probeScriptId = null
        this.stateScriptId = null
      })

      await wc.debugger.sendCommand('Network.enable', {
        maxTotalBufferSize: 50 * 1024 * 1024,
        maxResourceBufferSize: 20 * 1024 * 1024
      })
      await wc.debugger.sendCommand('Page.enable')
      await wc.debugger.sendCommand('Runtime.enable')
      await wc.debugger.sendCommand('Runtime.addBinding', { name: '__renderRaceReport' })

      const frameTree = (await wc.debugger.sendCommand('Page.getFrameTree')) as {
        frameTree?: { frame?: { id?: string } }
      }
      this.mainFrameId = frameTree?.frameTree?.frame?.id ?? null
      this.attached = true
      return true
    } catch (err) {
      console.error(`[SlotController:${this.slotId}] Failed to attach CDP`, err)
      return false
    }
  }

  applyHeaders(targetUrl: string, headers: HeaderEntry[], scope: HeaderScope): void {
    const ses = session.fromPartition(this.partition)
    const activeHeaders = headers.filter((h) => h.enabled && h.key.trim().length > 0)

    if (activeHeaders.length === 0) {
      ses.webRequest.onBeforeSendHeaders(null)
      return
    }

    let targetRootDomain = ''
    try {
      targetRootDomain = getRootDomain(new URL(targetUrl).hostname)
    } catch {
      targetRootDomain = ''
    }

    ses.webRequest.onBeforeSendHeaders((details, callback) => {
      let shouldInject = false
      if (scope === 'all') {
        shouldInject = true
      } else if (scope === 'document-only') {
        shouldInject = details.resourceType === 'mainFrame'
      } else {
        // 'same-site' (default): mainFrame, subFrame, or same registrable root domain
        if (details.resourceType === 'mainFrame' || details.resourceType === 'subFrame') {
          shouldInject = true
        } else if (targetRootDomain) {
          try {
            const reqRoot = getRootDomain(new URL(details.url).hostname)
            if (reqRoot === targetRootDomain) {
              shouldInject = true
            }
          } catch {
            // ignore malformed URL
          }
        }
      }

      if (!shouldInject) {
        callback({ requestHeaders: details.requestHeaders })
        return
      }

      const nextHeaders: Record<string, string> = { ...details.requestHeaders }
      for (const h of activeHeaders) {
        const keyTrimmed = h.key.trim()
        const lowerKey = keyTrimmed.toLowerCase()
        // Remove existing casing variants to prevent duplicate headers
        for (const existingKey of Object.keys(nextHeaders)) {
          if (existingKey.toLowerCase() === lowerKey) {
            delete nextHeaders[existingKey]
          }
        }
        nextHeaders[keyTrimmed] = h.value
      }

      callback({ requestHeaders: nextHeaders })
    })
  }

  async clearCache(): Promise<void> {
    const ses = session.fromPartition(this.partition)
    await ses.clearCache()
    const wc = this.getWebContents()
    if (wc && wc.debugger.isAttached()) {
      try {
        await wc.debugger.sendCommand('Network.clearBrowserCache')
      } catch {
        // ignore
      }
    }
  }

  async applyNetworkConditions(
    latencyMs: number,
    downloadBytesPerSec: number,
    uploadBytesPerSec: number
  ): Promise<void> {
    const wc = this.getWebContents()
    if (!wc || !wc.debugger.isAttached()) return
    try {
      await wc.debugger.sendCommand('Network.emulateNetworkConditions', {
        offline: false,
        latency: latencyMs,
        downloadThroughput: downloadBytesPerSec,
        uploadThroughput: uploadBytesPerSec
      })
    } catch {
      // ignore if closed during run
    }
  }

  async resetToBlank(): Promise<void> {
    const wc = this.getWebContents()
    if (!wc) return
    try {
      wc.stop()
      await new Promise<void>((resolve) => {
        let done = false
        const finish = () => {
          if (done) return
          done = true
          resolve()
        }
        const timer = setTimeout(finish, 1200)
        wc.once('did-stop-loading', () => {
          clearTimeout(timer)
          finish()
        })
        void wc.loadURL('about:blank').catch(finish)
      })
    } catch {
      // ignore
    }
  }

  async prepareForRun(
    runId: string,
    targetUrl: string,
    headers: HeaderEntry[],
    headerScope: HeaderScope,
    globalConfig: GlobalRaceConfig,
    options: { isWarmUp?: boolean; clearCache?: boolean }
  ): Promise<boolean> {
    const ok = await this.ensureAttached()
    if (!ok) return false
    const wc = this.getWebContents()
    if (!wc) return false

    this.currentRunId = runId
    this.isWarmUpRun = Boolean(options.isWarmUp)
    this.currentStopConditionType = globalConfig.stopCondition.type
    this.docRequestId = null

    this.metrics = this.createEmptyMetrics(runId)
    this.metrics.status = options.isWarmUp ? 'warming' : 'preparing'
    this.emitMetricsNow()

    // 1. Register isolated headers
    this.applyHeaders(targetUrl, headers, headerScope)

    // 2. Cache control
    if (options.clearCache) {
      await this.clearCache()
    }
    await wc.debugger.sendCommand('Network.setCacheDisabled', {
      cacheDisabled: options.isWarmUp ? false : !globalConfig.allowCache
    })

    // 3. Refresh optional storageState localStorage init script (runs before page scripts)
    if (this.stateScriptId) {
      try {
        await wc.debugger.sendCommand('Page.removeScriptToEvaluateOnNewDocument', {
          identifier: this.stateScriptId
        })
      } catch {
        // ignore
      }
      this.stateScriptId = null
    }

    if (this.localStorageInitScript) {
      const stateRes = (await wc.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', {
        source: this.localStorageInitScript
      })) as { identifier?: string }
      this.stateScriptId = stateRes?.identifier ?? null
    }

    // 4. Refresh probe script for timed run
    if (this.probeScriptId) {
      try {
        await wc.debugger.sendCommand('Page.removeScriptToEvaluateOnNewDocument', {
          identifier: this.probeScriptId
        })
      } catch {
        // ignore
      }
      this.probeScriptId = null
    }

    if (!options.isWarmUp) {
      const source = buildProbeScript(runId, globalConfig.stopCondition)
      const res = (await wc.debugger.sendCommand('Page.addScriptToEvaluateOnNewDocument', {
        source
      })) as { identifier?: string }
      this.probeScriptId = res?.identifier ?? null
    }

    // 4. Refresh mainFrameId
    try {
      const frameTree = (await wc.debugger.sendCommand('Page.getFrameTree')) as {
        frameTree?: { frame?: { id?: string } }
      }
      if (frameTree?.frameTree?.frame?.id) {
        this.mainFrameId = frameTree.frameTree.frame.id
      }
    } catch {
      // ignore
    }

    return true
  }

  async launchUrl(url: string, startedAt: number): Promise<void> {
    const wc = this.getWebContents()
    if (!wc) return

    this.metrics.startedAt = startedAt
    this.metrics.status = this.isWarmUpRun ? 'warming' : 'running'
    this.emitMetricsNow()

    try {
      await wc.loadURL(url)
    } catch (err: unknown) {
      const e = err as { code?: string; message?: string }
      // ERR_ABORTED (-3) happens normally if user clicks stop or starts a new race
      if (e?.code === 'ERR_ABORTED') return
      if (!this.isWarmUpRun && this.metrics.status === 'running') {
        this.metrics.status = 'error'
        this.metrics.errorMessage = e?.message || '页面加载失败'
        this.emitMetricsNow()
        this.onSlotStopped(this.slotId, this.currentRunId)
      }
    }
  }

  markTimeout(timeoutMs: number): void {
    if (this.metrics.status === 'running') {
      this.metrics.status = 'timeout'
      this.metrics.stoppedAtMs = timeoutMs
      this.metrics.stopReason = `超时 (${(timeoutMs / 1000).toFixed(1)}s)`
      this.emitMetricsNow()
    }
  }

  stopLoading(): void {
    const wc = this.getWebContents()
    if (wc) {
      try {
        wc.stop()
      } catch {
        // ignore
      }
    }
    if (this.metrics.status === 'running' || this.metrics.status === 'preparing' || this.metrics.status === 'warming') {
      this.metrics.status = 'idle'
      this.emitMetricsNow()
    }
  }

  openDevTools(): void {
    const wc = this.getWebContents()
    if (!wc) return
    wc.openDevTools({ mode: 'detach' })
  }

  dispose(): void {
    if (this.emitTimer) {
      clearTimeout(this.emitTimer)
      this.emitTimer = null
    }
    const wc = this.getWebContents()
    if (wc && wc.debugger.isAttached()) {
      try {
        wc.debugger.detach()
      } catch {
        // ignore
      }
    }
    this.attached = false
  }

  private createEmptyMetrics(runId: string): SlotMetrics {
    return {
      slotId: this.slotId,
      runId,
      status: 'idle',
      htmlTransferBytes: 0,
      htmlRawBytes: 0,
      fromCache: 'none'
    }
  }

  private emitMetricsNow(): void {
    if (this.emitTimer) {
      clearTimeout(this.emitTimer)
      this.emitTimer = null
    }
    this.lastEmitTime = Date.now()
    this.onMetrics({ ...this.metrics })
  }

  private emitMetricsThrottled(): void {
    const now = Date.now()
    if (now - this.lastEmitTime >= 45) {
      this.emitMetricsNow()
      return
    }
    if (!this.emitTimer) {
      this.emitTimer = setTimeout(() => {
        this.emitTimer = null
        this.emitMetricsNow()
      }, 45)
    }
  }

  private handleCdpMessage(method: string, params: Record<string, unknown>): void {
    if (!this.currentRunId || this.isWarmUpRun) return

    if (method === 'Network.requestWillBeSent') {
      const type = params.type as string | undefined
      const frameId = params.frameId as string | undefined
      const requestId = params.requestId as string
      const request = params.request as { url?: string; headers?: Record<string, unknown> } | undefined
      const url = request?.url || ''

      if (url === 'about:blank' || url.startsWith('data:')) return

      const isMainFrame = !this.mainFrameId || frameId === this.mainFrameId
      if (type === 'Document' && isMainFrame) {
        // On redirect, CDP reuses the same requestId; reset counters so we measure the final HTML document
        this.docRequestId = requestId
        this.metrics.htmlTransferBytes = 0
        this.metrics.htmlRawBytes = 0
        this.metrics.fromCache = 'none'
        this.metrics.requestHeaders = normalizeHeadersRecord(request?.headers)
        this.emitMetricsThrottled()
      }
      return
    }

    if (method === 'Network.requestWillBeSentExtraInfo') {
      const requestId = params.requestId as string
      if (requestId && requestId === this.docRequestId) {
        const headers = normalizeHeadersRecord(params.headers as Record<string, unknown>)
        this.metrics.requestHeaders = {
          ...(this.metrics.requestHeaders || {}),
          ...headers
        }
        this.emitMetricsThrottled()
      }
      return
    }

    if (method === 'Network.requestServedFromCache') {
      const requestId = params.requestId as string
      if (requestId && requestId === this.docRequestId) {
        this.metrics.fromCache = 'memory'
        this.emitMetricsThrottled()
      }
      return
    }

    if (method === 'Network.responseReceived') {
      const requestId = params.requestId as string
      if (!requestId || requestId !== this.docRequestId) return

      const response = params.response as {
        status?: number
        protocol?: string
        headers?: Record<string, unknown>
        fromDiskCache?: boolean
        fromServiceWorker?: boolean
        encodedDataLength?: number
        timing?: { receiveHeadersEnd?: number; receiveHeadersStart?: number }
      }
      if (!response) return

      const resHeaders = normalizeHeadersRecord(response.headers)
      this.metrics.httpStatus = response.status
      this.metrics.httpProtocol = response.protocol
      this.metrics.responseHeaders = resHeaders
      this.metrics.htmlEncoding =
        getHeaderCaseInsensitive(resHeaders, 'content-encoding') || 'identity'

      if (response.fromServiceWorker) {
        this.metrics.fromCache = 'sw'
      } else if (response.fromDiskCache) {
        this.metrics.fromCache = 'disk'
      } else if (this.metrics.fromCache !== 'memory') {
        this.metrics.fromCache = 'none'
      }

      const headerTiming =
        response.timing?.receiveHeadersStart ?? response.timing?.receiveHeadersEnd
      if (typeof headerTiming === 'number' && headerTiming > 0 && this.metrics.ttfbMs === undefined) {
        this.metrics.ttfbMs = Math.round(headerTiming * 10) / 10
        if (this.currentStopConditionType === 'ttfb' && this.metrics.status === 'running') {
          this.markStopped('TTFB', this.metrics.ttfbMs)
        }
      }

      this.emitMetricsThrottled()
      return
    }

    if (method === 'Network.dataReceived') {
      const requestId = params.requestId as string
      if (!requestId || requestId !== this.docRequestId) return

      const dataLength = Number(params.dataLength || 0)
      const encodedDataLength = Number(params.encodedDataLength || 0)
      if (dataLength > 0) this.metrics.htmlRawBytes += dataLength
      if (encodedDataLength > 0) this.metrics.htmlTransferBytes += encodedDataLength
      this.emitMetricsThrottled()
      return
    }

    if (method === 'Network.loadingFinished') {
      const requestId = params.requestId as string
      if (!requestId || requestId !== this.docRequestId) return

      const finalEncoded = Number(params.encodedDataLength || 0)
      if (finalEncoded > 0) {
        this.metrics.htmlTransferBytes = finalEncoded
      }
      this.emitMetricsThrottled()

      // Fetch exact decoded HTML response body bytes (also works when served from cache!)
      const wc = this.getWebContents()
      const capturedRunId = this.currentRunId
      if (wc && wc.debugger.isAttached()) {
        void wc.debugger
          .sendCommand('Network.getResponseBody', { requestId })
          .then((res: { body?: string; base64Encoded?: boolean }) => {
            if (this.currentRunId !== capturedRunId) return
            if (typeof res?.body === 'string') {
              const exactRawBytes = Buffer.byteLength(
                res.body,
                res.base64Encoded ? 'base64' : 'utf8'
              )
              if (exactRawBytes > 0) {
                this.metrics.htmlRawBytes = exactRawBytes
                this.emitMetricsNow()
              }
            }
          })
          .catch(() => {
            // Body might be evicted on very large pages; dataReceived sum remains valid
          })
      }
      return
    }

    if (method === 'Network.loadingFailed') {
      const requestId = params.requestId as string
      if (!requestId || requestId !== this.docRequestId) return
      const canceled = Boolean(params.canceled)
      if (canceled) return
      if (this.metrics.status === 'running') {
        this.metrics.status = 'error'
        this.metrics.errorMessage = String(params.errorText || '网络请求失败')
        this.emitMetricsNow()
        this.onSlotStopped(this.slotId, this.currentRunId)
      }
      return
    }

    if (method === 'Runtime.bindingCalled') {
      if (params.name !== '__renderRaceReport') return
      try {
        const payload = JSON.parse(String(params.payload || '{}')) as {
          runId?: string
          kind?: string
          metric?: string
          reason?: string
          ms?: number
          domOuterHtmlBytes?: number
        }
        if (payload.runId !== this.currentRunId) return

        if (payload.kind === 'metric' && typeof payload.ms === 'number') {
          if (payload.metric === 'ttfb') this.metrics.ttfbMs = payload.ms
          if (payload.metric === 'fcp') this.metrics.fcpMs = payload.ms
          if (payload.metric === 'lcp') this.metrics.lcpMs = payload.ms
          if (payload.metric === 'dcl') this.metrics.dclMs = payload.ms
          if (payload.metric === 'load') this.metrics.loadMs = payload.ms
          this.emitMetricsThrottled()
        } else if (payload.kind === 'dom-size' && typeof payload.domOuterHtmlBytes === 'number') {
          this.metrics.domOuterHtmlBytes = payload.domOuterHtmlBytes
          this.emitMetricsThrottled()
        } else if (payload.kind === 'stop' && typeof payload.ms === 'number') {
          if (typeof payload.domOuterHtmlBytes === 'number') {
            this.metrics.domOuterHtmlBytes = payload.domOuterHtmlBytes
          }
          this.markStopped(payload.reason || '已命中条件', payload.ms)
        }
      } catch {
        // ignore malformed payload
      }
    }
  }

  private markStopped(reason: string, ms: number): void {
    if (this.metrics.status !== 'running') return
    this.metrics.status = 'stopped'
    this.metrics.stoppedAtMs = Math.round(ms * 10) / 10
    this.metrics.stopReason = reason
    this.emitMetricsNow()
    this.onSlotStopped(this.slotId, this.currentRunId)
  }

  getStatus(): SlotRunStatus {
    return this.metrics.status
  }

  getMetrics(): SlotMetrics {
    return { ...this.metrics }
  }
}
