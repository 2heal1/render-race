export interface HeaderEntry {
  id: string
  key: string
  value: string
  enabled: boolean
}

export type HeaderScope = 'same-site' | 'document-only' | 'all'

export interface UrlItem {
  id: string
  url: string
  label?: string
}

export interface SlotConfig {
  id: string
  name: string
  urlId: string
  url: string
  headers: HeaderEntry[]
  headerScope: HeaderScope
  enabled: boolean
}

export type StopConditionType =
  | 'fcp'
  | 'lcp'
  | 'ttfb'
  | 'dcl'
  | 'load'
  | 'selector'
  | 'expression'

export interface StopCondition {
  type: StopConditionType
  selector?: string
  requireVisible?: boolean
  expression?: string
  timeoutMs: number
}

export type NetworkPreset = 'none' | '4g' | 'fast-3g' | 'slow-3g' | 'custom'

export interface NetworkConfig {
  preset: NetworkPreset
  latencyMs: number
  downloadKbps: number
  uploadKbps: number
  jitterEnabled: boolean
  jitterPercent: number
  jitterIntervalMs: number
}

export type ViewportMode = 'auto' | 'mobile' | 'desktop'

export interface GlobalRaceConfig {
  allowCache: boolean
  network: NetworkConfig
  stopCondition: StopCondition
  viewportMode: ViewportMode
}

export type SlotRunStatus =
  | 'idle'
  | 'preparing'
  | 'warming'
  | 'running'
  | 'stopped'
  | 'timeout'
  | 'error'

export interface SlotMetrics {
  slotId: string
  runId: string
  status: SlotRunStatus
  startedAt?: number
  stoppedAtMs?: number
  stopReason?: string
  errorMessage?: string
  ttfbMs?: number
  fcpMs?: number
  lcpMs?: number
  dclMs?: number
  loadMs?: number
  htmlTransferBytes: number
  htmlRawBytes: number
  domOuterHtmlBytes?: number
  htmlEncoding?: string
  httpStatus?: number
  httpProtocol?: string
  fromCache?: 'disk' | 'memory' | 'sw' | 'none'
  requestHeaders?: Record<string, string>
  responseHeaders?: Record<string, string>
}

export interface LiveNetworkSample {
  active: boolean
  latencyMs: number
  downloadKbps: number
  uploadKbps: number
  timestamp: number
}

export interface RaceStateEvent {
  runId: string
  phase: 'idle' | 'preparing' | 'warming' | 'running' | 'completed'
  startedAt?: number
}

export interface StartRacePayload {
  slots: SlotConfig[]
  globalConfig: GlobalRaceConfig
  clearCacheBeforeRun?: boolean
  warmUpFirst?: boolean
}

export interface RenderRaceApi {
  registerSlot: (
    slotId: string,
    webContentsId: number,
    partition: string
  ) => Promise<{ ok: boolean }>
  unregisterSlot: (slotId: string) => Promise<void>
  startRace: (payload: StartRacePayload) => Promise<{ runId: string }>
  stopRace: () => Promise<void>
  clearAllCaches: (slotIds: string[]) => Promise<void>
  openDevTools: (slotId: string) => Promise<void>
  openAuthWindow: (initialUrl?: string) => Promise<void>
  syncAuthCookies: (
    targetUrl: string,
    slotIds: string[]
  ) => Promise<{ syncedCount: number; domains: string[] }>
  onSlotMetrics: (cb: (metrics: SlotMetrics) => void) => () => void
  onNetworkSample: (cb: (sample: LiveNetworkSample) => void) => () => void
  onRaceState: (cb: (state: RaceStateEvent) => void) => () => void
}
