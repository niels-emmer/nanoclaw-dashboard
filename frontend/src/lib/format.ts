export function formatTokens(value: number | null | undefined): string {
  if (value == null) return '—'
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(value >= 10_000_000 ? 0 : 1)}M`
  if (value >= 10_000) return `${Math.round(value / 1000)}k`
  if (value >= 1000) return `${(value / 1000).toFixed(1)}k`
  return String(value)
}

export function formatCost(value: number | null | undefined): string {
  if (value == null) return '—'
  if (value >= 100) return `$${value.toFixed(0)}`
  if (value >= 10) return `$${value.toFixed(1)}`
  return `$${value.toFixed(2)}`
}

export function formatPercent(value: number | null | undefined): string {
  if (value == null) return '—'
  return `${value.toFixed(0)}%`
}

export function formatDuration(ms: number | null | undefined): string {
  if (ms == null) return ''
  const s = Math.floor(ms / 1000)
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${s % 60}s`
  return `${Math.floor(m / 60)}h ${m % 60}m`
}

export function formatAgo(iso: string | null | undefined, now: number): string {
  if (!iso) return '—'
  const then = Date.parse(iso)
  if (Number.isNaN(then)) return '—'
  const s = Math.max(0, Math.floor((now - then) / 1000))
  if (s < 60) return `${s}s ago`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ago`
  return `${Math.floor(h / 24)}d ago`
}

/** Human-readable time until a future timestamp ("in 12m"), or "now" when passed. */
export function formatUntil(iso: string | null | undefined, now: number): string {
  if (!iso) return '—'
  const then = Date.parse(iso)
  if (Number.isNaN(then)) return '—'
  const s = Math.round((then - now) / 1000)
  if (s <= 0) return 'now'
  if (s < 60) return `in ${s}s`
  const m = Math.round(s / 60)
  if (m < 60) return `in ${m}m`
  const h = Math.floor(m / 60)
  if (h < 24) return `in ${h}h ${m % 60}m`
  return `in ${Math.floor(h / 24)}d`
}

export function formatClock(now: number): string {
  return new Date(now).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
}

export function formatTime(iso: string): string {
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return '—'
  return date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
}

export function formatShortModel(model: string | null | undefined): string {
  if (!model) return '—'
  const bare = model.includes('/') ? model.slice(model.lastIndexOf('/') + 1) : model
  return bare.replace(/^claude-/, '').replace(/-\d{8}$/, '')
}

/** Mask a handle/name for always-visible surfaces: phones keep the last two digits, names keep initials. */
export function maskIdentity(value: string | null | undefined): string {
  if (!value) return ''
  const text = String(value).trim()
  if (!text) return ''
  const handle = text.includes('@') ? text.split('@')[0] : text
  const digits = handle.replace(/\D/g, '')
  if (/^[+\d\s()-]+$/.test(handle) && digits.length >= 5) {
    return `…${digits.slice(-2)}`
  }
  if (handle.length <= 2) return '…'
  return `${handle.slice(0, 2)}…${handle.slice(-1)}`
}

export function errorRate(value: number | null | undefined): 'ok' | 'warn' | 'bad' {
  if (value == null) return 'ok'
  if (value >= 95) return 'bad'
  if (value >= 85) return 'warn'
  return 'ok'
}
