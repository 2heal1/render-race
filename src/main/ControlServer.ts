import http, { type IncomingMessage, type ServerResponse } from 'http'
import crypto from 'crypto'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { app, type BrowserWindow } from 'electron'
import type { ExternalConfigPayload, RunSummaryResult } from '../shared/types'
import type { RaceCoordinator } from './RaceCoordinator'

export const DEFAULT_BRIDGE_FILE = path.join(os.homedir(), '.render-race', 'bridge.json')

interface BridgeMetadata {
  pid: number
  port: number
  token: string
  headless: boolean
  startedAt: string
}

interface ControlServerOptions {
  coordinator: RaceCoordinator
  getMainWindow: () => BrowserWindow | null
  headless: boolean
  bridgeFilePath?: string
}

function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk) => chunks.push(Buffer.from(chunk)))
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8').trim()
      if (!raw) {
        resolve({})
        return
      }
      try {
        resolve(JSON.parse(raw) as Record<string, unknown>)
      } catch (err) {
        reject(err)
      }
    })
    req.on('error', reject)
  })
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(payload)
  })
  res.end(payload)
}

function stripHeadersFromSummary(summary: RunSummaryResult): RunSummaryResult {
  return {
    ...summary,
    results: summary.results.map((r) => {
      const { requestHeaders: _req, responseHeaders: _res, ...rest } = r
      return rest
    })
  }
}

export class ControlServer {
  private server: http.Server | null = null
  private token = crypto.randomBytes(20).toString('hex')
  private bridgeFilePath: string
  private opts: ControlServerOptions

  constructor(opts: ControlServerOptions) {
    this.opts = opts
    this.bridgeFilePath = opts.bridgeFilePath || DEFAULT_BRIDGE_FILE
  }

  async start(): Promise<void> {
    if (this.server) return

    this.server = http.createServer((req, res) => {
      void this.handleRequest(req, res)
    })

    await new Promise<void>((resolve, reject) => {
      this.server!.once('error', reject)
      this.server!.listen(0, '127.0.0.1', () => resolve())
    })

    const address = this.server.address()
    if (!address || typeof address === 'string') {
      throw new Error('Failed to bind local control server port')
    }

    const meta: BridgeMetadata = {
      pid: process.pid,
      port: address.port,
      token: this.token,
      headless: this.opts.headless,
      startedAt: new Date().toISOString()
    }

    fs.mkdirSync(path.dirname(this.bridgeFilePath), { recursive: true })
    fs.writeFileSync(this.bridgeFilePath, JSON.stringify(meta, null, 2), { mode: 0o600 })
  }

  close(): void {
    if (this.server) {
      this.server.close()
      this.server = null
    }
    try {
      if (fs.existsSync(this.bridgeFilePath)) {
        const existing = JSON.parse(fs.readFileSync(this.bridgeFilePath, 'utf8')) as Partial<BridgeMetadata>
        if (existing.pid === process.pid) {
          fs.unlinkSync(this.bridgeFilePath)
        }
      }
    } catch {
      // ignore cleanup errors
    }
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const auth = req.headers.authorization || ''
    if (auth !== `Bearer ${this.token}`) {
      sendJson(res, 401, { ok: false, code: 'UNAUTHORIZED', message: 'Invalid bridge token' })
      return
    }

    const urlPath = (req.url || '/').split('?')[0]
    const method = req.method || 'GET'

    try {
      if (method === 'GET' && urlPath === '/health') {
        sendJson(res, 200, {
          ok: true,
          pid: process.pid,
          headless: this.opts.headless,
          phase: this.opts.coordinator.getPhase()
        })
        return
      }

      if (method === 'GET' && urlPath === '/status') {
        sendJson(res, 200, {
          ok: true,
          pid: process.pid,
          headless: this.opts.headless,
          phase: this.opts.coordinator.getPhase(),
          registeredSlots: this.opts.coordinator.getRegisteredSlotIds(),
          lastRun: this.opts.coordinator.getLastRunSummary()
        })
        return
      }

      if (method === 'GET' && urlPath === '/profiles') {
        sendJson(res, 200, {
          ok: true,
          ...this.opts.coordinator.listChromeProfiles()
        })
        return
      }

      if (method === 'POST' && urlPath === '/prepare') {
        const body = (await readJsonBody(req)) as unknown as ExternalConfigPayload
        const ready = await this.applyConfigToWindow(body, true)
        let stateImported: unknown = undefined
        const slotIds = body.slots.filter((s) => s.enabled).map((s) => s.id)
        if (body.chromeProfile) {
          const allUrls = [
            ...body.slots.map((s) => s.url),
            ...body.urlPool.map((u) => u.url)
          ].filter(Boolean)
          stateImported = await this.opts.coordinator.importChromeProfile(
            body.chromeProfile,
            allUrls,
            slotIds,
            body.refreshProfile
          )
        } else if (body.stateFilePath) {
          stateImported = await this.opts.coordinator.importStorageState(slotIds, body.stateFilePath)
        }
        sendJson(res, 200, {
          ok: true,
          mode: 'gui-ready',
          allSlotsRegistered: ready,
          slotCount: body.slots.length,
          slots: body.slots.map((s) => ({ id: s.id, name: s.name, url: s.url })),
          ...(stateImported ? { stateImported } : {})
        })
        return
      }

      if (method === 'POST' && urlPath === '/run') {
        const body = await readJsonBody(req)
        const config = body.config as ExternalConfigPayload | undefined
        const clearCacheBeforeRun = Boolean(body.clearCacheBeforeRun)
        const warmUpFirst = Boolean(body.warmUpFirst)
        const screenshotPath = typeof body.screenshotPath === 'string' ? body.screenshotPath : undefined
        const includeHeaders = Boolean(body.includeHeaders)

        if (!config || !Array.isArray(config.slots) || config.slots.length === 0) {
          sendJson(res, 400, {
            ok: false,
            code: 'INVALID_CONFIG',
            message: 'Missing slots in run config'
          })
          return
        }

        const ready = await this.applyConfigToWindow(config, !this.opts.headless)
        if (!ready) {
          sendJson(res, 500, {
            ok: false,
            code: 'SLOTS_NOT_READY',
            message: 'Timed out waiting for Chromium viewport slots to mount'
          })
          return
        }

        const slotIds = config.slots.filter((s) => s.enabled).map((s) => s.id)
        if (config.chromeProfile) {
          const allUrls = [
            ...config.slots.map((s) => s.url),
            ...config.urlPool.map((u) => u.url)
          ].filter(Boolean)
          await this.opts.coordinator.importChromeProfile(
            config.chromeProfile,
            allUrls,
            slotIds,
            config.refreshProfile
          )
        } else if (config.stateFilePath) {
          await this.opts.coordinator.importStorageState(slotIds, config.stateFilePath)
        }

        const rawSummary = await this.opts.coordinator.runAndWait({
          slots: config.slots,
          globalConfig: config.globalConfig,
          clearCacheBeforeRun,
          warmUpFirst
        })

        let finalSummary = includeHeaders ? rawSummary : stripHeadersFromSummary(rawSummary)

        if (screenshotPath) {
          await new Promise((r) => setTimeout(r, 240))
          const savedPath = await this.captureWindowPng(screenshotPath)
          finalSummary = { ...finalSummary, screenshotPath: savedPath }
        }

        sendJson(res, 200, finalSummary)
        return
      }

      if (method === 'POST' && urlPath === '/screenshot') {
        const body = await readJsonBody(req)
        const outputPath = typeof body.outputPath === 'string' ? body.outputPath : ''
        if (!outputPath) {
          sendJson(res, 400, {
            ok: false,
            code: 'MISSING_PATH',
            message: 'outputPath is required'
          })
          return
        }
        const savedPath = await this.captureWindowPng(outputPath)
        sendJson(res, 200, { ok: true, path: savedPath })
        return
      }

      if (method === 'POST' && urlPath === '/quit') {
        sendJson(res, 200, { ok: true })
        setTimeout(() => app.quit(), 60)
        return
      }

      sendJson(res, 404, { ok: false, code: 'NOT_FOUND', message: `Unknown route: ${urlPath}` })
    } catch (err: unknown) {
      const e = err as { message?: string }
      sendJson(res, 500, {
        ok: false,
        code: 'INTERNAL_ERROR',
        message: e?.message || String(err)
      })
    }
  }

  private async applyConfigToWindow(
    config: ExternalConfigPayload,
    bringToFront: boolean
  ): Promise<boolean> {
    const win = this.opts.getMainWindow()
    if (!win || win.isDestroyed()) {
      throw new Error('Main window is not available')
    }

    if (bringToFront && !this.opts.headless) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    }

    win.webContents.send('race:apply-external-config', config)

    const targetIds = config.slots.filter((s) => s.enabled && s.url.trim()).map((s) => s.id)
    // Brief tick for React to mount/update <webview> DOM nodes
    await new Promise((r) => setTimeout(r, 120))
    return this.opts.coordinator.waitForSlotsRegistered(targetIds, 8000)
  }

  private async captureWindowPng(outputPath: string): Promise<string> {
    const win = this.opts.getMainWindow()
    if (!win || win.isDestroyed()) {
      throw new Error('Main window is not available for screenshot')
    }
    const resolved = path.resolve(outputPath)
    fs.mkdirSync(path.dirname(resolved), { recursive: true })
    const image = await win.webContents.capturePage()
    fs.writeFileSync(resolved, image.toPNG())
    return resolved
  }
}
