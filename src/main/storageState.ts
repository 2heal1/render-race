import { session, type CookiesSetDetails } from 'electron'
import fs from 'fs'
import path from 'path'
import type {
  ImportStateResult,
  StorageStateCookie,
  StorageStateFile
} from '../shared/types'

export interface ParsedStorageState {
  filePath: string
  cookies: StorageStateCookie[]
  originLocalStorage: Record<string, Array<{ name: string; value: string }>>
  localStorageCount: number
}

function mapSameSite(raw: string | undefined): CookiesSetDetails['sameSite'] {
  if (!raw) return 'unspecified'
  const lower = raw.toLowerCase()
  if (lower === 'strict') return 'strict'
  if (lower === 'lax') return 'lax'
  if (lower === 'none' || lower === 'no_restriction') return 'no_restriction'
  return 'unspecified'
}

export function loadStorageStateFile(filePath: string): ParsedStorageState {
  const resolved = path.resolve(filePath)
  if (!fs.existsSync(resolved)) {
    throw new Error(`Storage state file not found: ${resolved}`)
  }

  let parsed: StorageStateFile
  try {
    parsed = JSON.parse(fs.readFileSync(resolved, 'utf8')) as StorageStateFile
  } catch (err: unknown) {
    const e = err as { message?: string }
    throw new Error(`Invalid JSON in storage state file (${resolved}): ${e?.message || 'parse error'}`)
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Storage state file must be a JSON object with "cookies" and/or "origins"`)
  }

  const cookies = Array.isArray(parsed.cookies)
    ? parsed.cookies.filter(
        (c): c is StorageStateCookie =>
          Boolean(c && typeof c.name === 'string' && typeof c.domain === 'string' && c.domain.trim())
      )
    : []

  const originLocalStorage: Record<string, Array<{ name: string; value: string }>> = {}
  let localStorageCount = 0

  if (Array.isArray(parsed.origins)) {
    for (const entry of parsed.origins) {
      if (!entry || typeof entry.origin !== 'string' || !Array.isArray(entry.localStorage)) continue
      const items = entry.localStorage
        .filter((item) => item && typeof item.name === 'string')
        .map((item) => ({ name: item.name, value: String(item.value ?? '') }))
      if (items.length > 0) {
        originLocalStorage[entry.origin.replace(/\/$/, '')] = items
        localStorageCount += items.length
      }
    }
  }

  return {
    filePath: resolved,
    cookies,
    originLocalStorage,
    localStorageCount
  }
}

export async function applyCookiesToSlotSessions(
  cookies: StorageStateCookie[],
  slotIds: string[]
): Promise<number> {
  if (cookies.length === 0 || slotIds.length === 0) return 0

  let appliedUnique = 0
  const appliedKeys = new Set<string>()

  for (const slotId of slotIds) {
    const slotSession = session.fromPartition(`persist:slot-${slotId}`)
    for (const c of cookies) {
      const rawDomain = c.domain.trim()
      const isDomainCookie = rawDomain.startsWith('.')
      const cleanDomain = rawDomain.replace(/^\./, '')
      if (!cleanDomain) continue

      const isHostPrefix = c.name.startsWith('__Host-')
      const secure = Boolean(c.secure || isHostPrefix || c.name.startsWith('__Secure-'))
      const scheme = secure ? 'https' : 'http'
      const cookiePath = isHostPrefix ? '/' : c.path || '/'
      const url = `${scheme}://${cleanDomain}${cookiePath}`

      const details: CookiesSetDetails = {
        url,
        name: c.name,
        value: String(c.value ?? ''),
        path: cookiePath,
        secure,
        httpOnly: Boolean(c.httpOnly),
        sameSite: mapSameSite(c.sameSite)
      }

      // Preserve host-only cookies (especially __Host-*) by omitting `domain` when not leading-dot
      if (isDomainCookie && !isHostPrefix) {
        details.domain = rawDomain
      }

      const exp =
        typeof c.expires === 'number'
          ? c.expires
          : typeof c.expirationDate === 'number'
            ? c.expirationDate
            : undefined
      if (typeof exp === 'number' && Number.isFinite(exp) && exp > 0) {
        details.expirationDate = exp
      }

      try {
        await slotSession.cookies.set(details)
        const dedupKey = `${rawDomain}|${cookiePath}|${c.name}`
        if (!appliedKeys.has(dedupKey)) {
          appliedKeys.add(dedupKey)
          appliedUnique += 1
        }
      } catch {
        // Ignore individual cookies rejected by Chromium security constraints
      }
    }
  }

  return appliedUnique
}

export function buildLocalStorageInitScript(
  originLocalStorage: Record<string, Array<{ name: string; value: string }>>
): string | null {
  const keys = Object.keys(originLocalStorage)
  if (keys.length === 0) return null

  const serialized = JSON.stringify(originLocalStorage)
  return `(() => {
  try {
    if (location.href === 'about:blank') return;
    const ORIGINS = ${serialized};
    const items = ORIGINS[location.origin];
    if (!Array.isArray(items)) return;
    for (const item of items) {
      try {
        window.localStorage.setItem(item.name, item.value);
      } catch (_) {}
    }
  } catch (_) {}
})();`
}

export function toImportStateResult(
  parsed: ParsedStorageState,
  appliedCookieCount: number
): ImportStateResult {
  return {
    filePath: parsed.filePath,
    cookieCount: appliedCookieCount,
    originCount: Object.keys(parsed.originLocalStorage).length,
    localStorageCount: parsed.localStorageCount
  }
}
