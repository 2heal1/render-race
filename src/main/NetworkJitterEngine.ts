import type { LiveNetworkSample, NetworkConfig } from '../shared/types'

export interface NetworkTarget {
  applyNetworkConditions: (
    latencyMs: number,
    downloadBytesPerSec: number,
    uploadBytesPerSec: number
  ) => Promise<void>
}

/**
 * Synchronized network throttling & jitter engine.
 * Computes ONE shared random jitter sequence and broadcasts the exact same
 * instantaneous RTT and bandwidth to all slots in the same tick so comparisons stay fair.
 */
export class NetworkJitterEngine {
  private timer: NodeJS.Timeout | null = null
  private active = false
  private onSample: (sample: LiveNetworkSample) => void

  constructor(onSample: (sample: LiveNetworkSample) => void) {
    this.onSample = onSample
  }

  async start(targets: NetworkTarget[], config: NetworkConfig): Promise<void> {
    this.stop()

    const isUnlimited =
      config.preset === 'none' &&
      !config.jitterEnabled &&
      config.latencyMs <= 0 &&
      config.downloadKbps <= 0 &&
      config.uploadKbps <= 0

    if (isUnlimited) {
      await this.broadcast(targets, 0, 0, 0, false)
      return
    }

    this.active = true
    const baseLatency = Math.max(0, config.latencyMs)
    const baseDown = Math.max(0, config.downloadKbps)
    const baseUp = Math.max(0, config.uploadKbps)

    // Broadcast initial baseline immediately
    await this.broadcast(targets, baseLatency, baseDown, baseUp, true)

    if (!config.jitterEnabled || config.jitterPercent <= 0) {
      return
    }

    const intervalMs = Math.max(120, config.jitterIntervalMs || 250)
    const ratio = Math.min(0.9, Math.max(0.05, config.jitterPercent / 100))

    // Smoothly drifted wave + random noise for realistic mobile/Wi-Fi fluctuation
    let phase = Math.random() * Math.PI * 2
    this.timer = setInterval(() => {
      if (!this.active) return
      phase += 0.55 + Math.random() * 0.45
      const wave = Math.sin(phase) * 0.6 + (Math.random() * 2 - 1) * 0.4
      const clampedWave = Math.max(-1, Math.min(1, wave))

      // Latency goes up when bandwidth goes down (correlated network congestion!)
      const latencyMultiplier = 1 + clampedWave * ratio
      const bwMultiplier = Math.max(0.15, 1 - clampedWave * ratio * 0.85)

      // If user enabled jitter on "none" preset with 0 base latency, give a visible baseline
      const effectiveBaseLatency = baseLatency > 0 ? baseLatency : 60
      const effectiveBaseDown = baseDown > 0 ? baseDown : 6000
      const effectiveBaseUp = baseUp > 0 ? baseUp : 2000

      const nextLatency = Math.max(0, Math.round(effectiveBaseLatency * latencyMultiplier))
      const nextDown = Math.max(64, Math.round(effectiveBaseDown * bwMultiplier))
      const nextUp = Math.max(64, Math.round(effectiveBaseUp * bwMultiplier))

      void this.broadcast(targets, nextLatency, nextDown, nextUp, true)
    }, intervalMs)
  }

  async resetTargets(targets: NetworkTarget[]): Promise<void> {
    this.stop()
    await this.broadcast(targets, 0, 0, 0, false)
  }

  stop(): void {
    this.active = false
    if (this.timer) {
      clearInterval(this.timer)
      this.timer = null
    }
  }

  private async broadcast(
    targets: NetworkTarget[],
    latencyMs: number,
    downloadKbps: number,
    uploadKbps: number,
    active: boolean
  ): Promise<void> {
    // CDP Network.emulateNetworkConditions uses bytes/sec, -1 means unlimited
    const downBps = downloadKbps > 0 ? Math.round((downloadKbps * 1024) / 8) : -1
    const upBps = uploadKbps > 0 ? Math.round((uploadKbps * 1024) / 8) : -1

    this.onSample({
      active,
      latencyMs,
      downloadKbps,
      uploadKbps,
      timestamp: Date.now()
    })

    await Promise.allSettled(
      targets.map((t) => t.applyNetworkConditions(latencyMs, downBps, upBps))
    )
  }
}
