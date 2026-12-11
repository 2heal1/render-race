import { execFile } from 'child_process'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { promisify } from 'util'
import type { ChromeProfileInfo, ChromeProfilesDiscovery } from '../shared/types'

const execFileAsync = promisify(execFile)
const PROFILE_CACHE_DIR = path.join(os.homedir(), '.render-race', 'profile-cache')
const PROFILE_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000 // 24 hours

export function resolveChromeUserDataDir(): string | null {
  const override = process.env.RENDER_RACE_CHROME_USER_DATA_DIR?.trim()
  if (override) {
    return fs.existsSync(override) ? override : null
  }
  const home = os.homedir()
  if (process.platform === 'darwin') {
    const dir = path.join(home, 'Library', 'Application Support', 'Google', 'Chrome')
    return fs.existsSync(dir) ? dir : null
  }
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA
    if (!localAppData) return null
    const dir = path.join(localAppData, 'Google', 'Chrome', 'User Data')
    return fs.existsSync(dir) ? dir : null
  }
  const xdg = process.env.XDG_CONFIG_HOME || path.join(home, '.config')
  const dir = path.join(xdg, 'google-chrome')
  return fs.existsSync(dir) ? dir : null
}

function buildSearchPaths(): string[] {
  const envPath = (process.env.PATH || '').split(path.delimiter).filter(Boolean)
  const home = os.homedir()
  const extra: string[] = [
    path.dirname(process.execPath),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    path.join(home, '.volta', 'bin'),
    path.join(home, '.local', 'bin'),
    path.join(home, '.pnpm-global', 'bin'),
    path.join(home, 'Library', 'pnpm')
  ]

  // Include active nvm node bin directories on macOS/Linux when GUI app launched outside login shell
  const nvmDir = path.join(home, '.nvm', 'versions', 'node')
  if (fs.existsSync(nvmDir)) {
    try {
      const versions = fs.readdirSync(nvmDir).sort().reverse()
      for (const v of versions.slice(0, 4)) {
        extra.push(path.join(nvmDir, v, 'bin'))
      }
    } catch {
      // ignore
    }
  }

  return Array.from(new Set([...envPath, ...extra]))
}

export function findProfileExtractorBinary(): { name: string; binPath: string; pathEnv: string } | null {
  const dirs = buildSearchPaths()
  const candidates = process.platform === 'win32'
    ? ['divebell.cmd', 'bytedbrowser.cmd', 'divebell.exe', 'bytedbrowser.exe']
    : ['divebell', 'bytedbrowser']

  const pathEnv = dirs.join(path.delimiter)

  for (const name of candidates) {
    for (const dir of dirs) {
      const full = path.join(dir, name)
      try {
        if (fs.existsSync(full) && fs.statSync(full).isFile()) {
          return {
            name: name.replace(/\.(cmd|exe)$/i, ''),
            binPath: full,
            pathEnv
          }
        }
      } catch {
        // continue
      }
    }
  }
  return null
}

function isSafeProfileDirName(dir: string): boolean {
  return (
    dir.length > 0 &&
    dir !== '.' &&
    dir !== '..' &&
    !path.isAbsolute(dir) &&
    !dir.includes('/') &&
    !dir.includes('\\')
  )
}

export function discoverChromeProfiles(): ChromeProfilesDiscovery {
  const userDataDir = resolveChromeUserDataDir()
  const extractor = findProfileExtractorBinary()

  if (!userDataDir) {
    return {
      profiles: [],
      extractor: extractor?.name ?? null,
      chromeUserDataDir: null
    }
  }

  const localStatePath = path.join(userDataDir, 'Local State')
  if (!fs.existsSync(localStatePath)) {
    return {
      profiles: [],
      extractor: extractor?.name ?? null,
      chromeUserDataDir: userDataDir
    }
  }

  try {
    const raw = JSON.parse(fs.readFileSync(localStatePath, 'utf8')) as {
      profile?: {
        last_used?: string
        info_cache?: Record<
          string,
          {
            name?: string
            gaia_name?: string
            user_name?: string
            active_time?: number
          }
        >
      }
    }

    const lastUsed = typeof raw.profile?.last_used === 'string' ? raw.profile.last_used : ''
    const infoCache = raw.profile?.info_cache || {}

    const entries: Array<ChromeProfileInfo & { activeTime: number }> = []
    for (const [directory, meta] of Object.entries(infoCache)) {
      if (!isSafeProfileDirName(directory) || !meta || typeof meta !== 'object') continue
      const fullDir = path.join(userDataDir, directory)
      try {
        if (!fs.statSync(fullDir).isDirectory()) continue
      } catch {
        continue
      }

      const displayName =
        (typeof meta.name === 'string' && meta.name.trim()) ||
        (typeof meta.gaia_name === 'string' && meta.gaia_name.trim()) ||
        directory
      const userName =
        typeof meta.user_name === 'string' && meta.user_name.trim()
          ? meta.user_name.trim()
          : undefined
      const activeTime =
        typeof meta.active_time === 'number' && Number.isFinite(meta.active_time)
          ? meta.active_time
          : -Infinity

      entries.push({
        directory,
        name: displayName,
        userName,
        isLastUsed: directory === lastUsed,
        activeTime
      })
    }

    entries.sort((a, b) => {
      if (a.isLastUsed !== b.isLastUsed) return a.isLastUsed ? -1 : 1
      return b.activeTime - a.activeTime
    })

    return {
      profiles: entries.map(({ activeTime: _at, ...rest }) => rest),
      extractor: extractor?.name ?? null,
      chromeUserDataDir: userDataDir
    }
  } catch {
    return {
      profiles: [],
      extractor: extractor?.name ?? null,
      chromeUserDataDir: userDataDir
    }
  }
}

function getProfileCachePath(profileDirectory: string): string {
  const safeDir = profileDirectory.replace(/[^a-zA-Z0-9_-]/g, '_')
  return path.join(PROFILE_CACHE_DIR, `${safeDir}.json`)
}

function extractCliErrorMessage(err: unknown): string {
  const e = err as { stdout?: string; stderr?: string; message?: string }
  for (const stream of [e?.stdout, e?.stderr]) {
    if (!stream) continue
    const idx = stream.lastIndexOf('{')
    if (idx >= 0) {
      try {
        const parsed = JSON.parse(stream.slice(idx)) as { message?: string; error?: { message?: string } }
        const msg = parsed?.message || parsed?.error?.message
        if (msg) return msg
      } catch {
        // ignore non-JSON output
      }
    }
  }
  return e?.message || 'Chrome Profile 提取失败'
}

export async function extractStorageStateFromChromeProfile(
  profileQuery: string,
  targetUrls: string | string[],
  options?: { forceRefresh?: boolean }
): Promise<{
  stateFilePath: string
  profile: ChromeProfileInfo
  fromCache: boolean
  cleanup: () => void
}> {
  const discovery = discoverChromeProfiles()
  if (discovery.profiles.length === 0) {
    throw new Error('未在当前机器检测到 Chrome Profile 目录')
  }

  const q = profileQuery.trim()
  let selected: ChromeProfileInfo | undefined
  if (!q || q.toLowerCase() === 'auto' || q.toLowerCase() === 'latest') {
    selected = discovery.profiles.find((p) => p.isLastUsed) || discovery.profiles[0]
  } else {
    const qLower = q.toLowerCase()
    selected =
      discovery.profiles.find((p) => p.directory.toLowerCase() === qLower) ||
      discovery.profiles.find((p) => p.name.toLowerCase() === qLower) ||
      discovery.profiles.find((p) => p.userName?.toLowerCase() === qLower) ||
      discovery.profiles.find((p) => p.name.toLowerCase().includes(qLower))
  }

  if (!selected) {
    const available = discovery.profiles.map((p) => `${p.directory} (${p.name})`).join(', ')
    throw new Error(`未找到匹配的 Chrome Profile "${profileQuery}"，可用: ${available}`)
  }

  // Pick the first real user URL (skip default example.com if real target URLs exist)
  const rawUrlList = Array.isArray(targetUrls) ? targetUrls : [targetUrls]
  const validUrls: string[] = []
  for (const raw of rawUrlList) {
    const trimmed = String(raw || '').trim()
    if (!trimmed) continue
    const norm = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`
    try {
      new URL(norm)
      validUrls.push(norm)
    } catch {
      // ignore invalid URL
    }
  }
  const nonExampleUrl = validUrls.find((u) => {
    try {
      return new URL(u).hostname !== 'example.com'
    } catch {
      return false
    }
  })
  const primaryUrl = nonExampleUrl || validUrls[0] || 'https://example.com/'

  const cachePath = getProfileCachePath(selected.directory)

  // Fast path: reuse cached storageState if available and fresh (works across all URLs for this profile)
  if (!options?.forceRefresh && fs.existsSync(cachePath)) {
    try {
      const stat = fs.statSync(cachePath)
      if (Date.now() - stat.mtimeMs <= PROFILE_CACHE_MAX_AGE_MS && stat.size > 2) {
        JSON.parse(fs.readFileSync(cachePath, 'utf8'))
        return {
          stateFilePath: cachePath,
          profile: selected,
          fromCache: true,
          cleanup: () => {}
        }
      }
    } catch {
      // Cache corrupted; fall through to fresh extraction
    }
  }

  const extractor = findProfileExtractorBinary()
  if (!extractor) {
    throw new Error(
      '未检测到 divebell 或 bytedbrowser CLI，无法直接读取 Chrome 加密 Profile（请安装 divebell 或改用 storageState.json 导入）'
    )
  }

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'render-race-chrome-sync-'))
  const stateFilePath = path.join(tmpDir, 'state.json')
  const env = { ...process.env, PATH: extractor.pathEnv }

  const runCli = async (args: string[], timeoutMs = 30000) => {
    try {
      await execFileAsync(extractor.binPath, args, {
        cwd: tmpDir,
        env,
        timeout: timeoutMs,
        maxBuffer: 10 * 1024 * 1024
      })
    } catch (err) {
      throw new Error(extractCliErrorMessage(err))
    }
  }

  try {
    await runCli(
      [
        'open',
        primaryUrl,
        '--profile',
        selected.directory,
        '--no-bridge',
        '--no-default-state',
        '--restore-save',
        'never',
        '--timeout',
        '25000'
      ],
      35000
    )

    // Save full profile session state (avoids upstream --include-url bug and preserves cross-domain SSO cookies)
    await runCli(['state', 'save', stateFilePath], 25000)

    if (!fs.existsSync(stateFilePath)) {
      throw new Error('未能从 Chrome Profile 导出登录态文件')
    }

    // Persist cache (0600 permissions) for instant reuse across all URLs
    try {
      fs.mkdirSync(PROFILE_CACHE_DIR, { recursive: true, mode: 0o700 })
      const content = fs.readFileSync(stateFilePath, 'utf8')
      fs.writeFileSync(cachePath, content, { mode: 0o600 })
    } catch {
      // Non-fatal if cache write fails
    }

    return {
      stateFilePath,
      profile: selected,
      fromCache: false,
      cleanup: () => {
        try {
          fs.rmSync(tmpDir, { recursive: true, force: true })
        } catch {
          // ignore
        }
      }
    }
  } finally {
    await runCli(['stop'], 10000).catch(() => {})
  }
}
