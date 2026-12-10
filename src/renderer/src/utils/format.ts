export function formatBytes(bytes: number | undefined): string {
  if (bytes === undefined || !Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${Math.round(bytes)} B`
  const kb = bytes / 1024
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`
  const mb = kb / 1024
  return `${mb.toFixed(2)} MB`
}

export function formatDurationSeconds(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return '0.00s'
  return `${(ms / 1000).toFixed(ms >= 10000 ? 1 : 2)}s`
}

export function formatMs(ms: number | undefined): string {
  if (ms === undefined || !Number.isFinite(ms) || ms < 0) return '—'
  if (ms >= 1000) return `${(ms / 1000).toFixed(2)}s`
  return `${Math.round(ms)}ms`
}

export function formatShortUrl(rawUrl: string): string {
  try {
    const u = new URL(rawUrl)
    const path = u.pathname === '/' ? '' : u.pathname
    const query = u.search ? u.search.slice(0, 18) + (u.search.length > 18 ? '…' : '') : ''
    return `${u.host}${path}${query}`
  } catch {
    return rawUrl
  }
}

export function normalizeUrlInput(raw: string): string | null {
  const trimmed = raw.trim()
  if (!trimmed) return null
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      return new URL(trimmed).toString()
    } catch {
      return null
    }
  }
  try {
    return new URL(`https://${trimmed}`).toString()
  } catch {
    return null
  }
}

export function makeId(prefix = 'id'): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`
}

export function parseHeadersText(text: string): Array<{ key: string; value: string }> {
  const trimmed = text.trim()
  if (!trimmed) return []

  // Try JSON object first
  if (trimmed.startsWith('{')) {
    try {
      const obj = JSON.parse(trimmed) as Record<string, unknown>
      if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
        return Object.entries(obj)
          .filter(([k]) => k.trim().length > 0)
          .map(([k, v]) => ({ key: k.trim(), value: String(v ?? '') }))
      }
    } catch {
      // fall through to line parser
    }
  }

  // Line-by-line "Key: Value" or "Key=Value"
  const out: Array<{ key: string; value: string }> = []
  for (const line of trimmed.split(/\r?\n/)) {
    const clean = line.trim()
    if (!clean || clean.startsWith('#')) continue
    const colonIdx = clean.indexOf(':')
    if (colonIdx > 0) {
      out.push({
        key: clean.slice(0, colonIdx).trim(),
        value: clean.slice(colonIdx + 1).trim()
      })
    } else {
      const eqIdx = clean.indexOf('=')
      if (eqIdx > 0) {
        out.push({
          key: clean.slice(0, eqIdx).trim(),
          value: clean.slice(eqIdx + 1).trim()
        })
      }
    }
  }
  return out
}
