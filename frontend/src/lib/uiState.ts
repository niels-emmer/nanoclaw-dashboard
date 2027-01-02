import { sanitizeAliases, type AliasMap } from './aliases'
import { apiUrl } from './config'

export type UiTheme = 'light' | 'dark' | 'system'

export interface UiStateSnapshot {
  /** True only when the host state file is configured and this snapshot came from it. */
  hostBacked: boolean
  aliases: AliasMap
  theme: UiTheme | null
}

export interface UiStatePatch {
  aliases?: AliasMap
  theme?: UiTheme
}

const POLL_MS = 30_000
const INITIAL: UiStateSnapshot = { hostBacked: false, aliases: {}, theme: null }

let snapshot: UiStateSnapshot = INITIAL
const listeners = new Set<() => void>()
let consumers = 0
let timer: ReturnType<typeof setInterval> | null = null
let inflightWrites = 0

function sameAliases(a: AliasMap, b: AliasMap): boolean {
  const aKeys = Object.keys(a)
  if (aKeys.length !== Object.keys(b).length) return false
  return aKeys.every((key) => Object.hasOwn(b, key) && b[key] === a[key])
}

function sameSnapshot(a: UiStateSnapshot, b: UiStateSnapshot): boolean {
  return a.hostBacked === b.hostBacked && a.theme === b.theme && sameAliases(a.aliases, b.aliases)
}

function publish(next: UiStateSnapshot) {
  if (sameSnapshot(snapshot, next)) return
  snapshot = next
  listeners.forEach((listener) => listener())
}

export function getUiState(): UiStateSnapshot {
  return snapshot
}

export function subscribeUiState(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

function parseResponse(raw: unknown): UiStateSnapshot | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const body = raw as { enabled?: unknown; aliases?: unknown; theme?: unknown }
  if (body.enabled !== true) return INITIAL
  const theme = body.theme === 'light' || body.theme === 'dark' || body.theme === 'system' ? body.theme : null
  return { hostBacked: true, aliases: sanitizeAliases(body.aliases), theme }
}

/** GET the host state; leaves the current snapshot untouched on any failure. */
export async function refreshUiState(): Promise<void> {
  if (inflightWrites > 0) return
  try {
    const res = await fetch(apiUrl('/api/ui-state'), { headers: { Accept: 'application/json' } })
    if (!res.ok) return
    const next = parseResponse(await res.json())
    if (!next || inflightWrites > 0) return
    publish(next)
  } catch {
    // Backend unavailable — keep the localStorage cache.
  }
}

/** PATCH the host state; local callers keep their optimistic value on failure. */
export async function patchUiState(patch: UiStatePatch): Promise<void> {
  inflightWrites += 1
  try {
    const res = await fetch(apiUrl('/api/ui-state'), {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(patch),
    })
    if (!res.ok) return
    const next = parseResponse(await res.json())
    if (next) publish(next)
  } catch {
    // Write failed — the localStorage cache still persists this browser's choice.
  } finally {
    inflightWrites -= 1
  }
}

function onVisibilityChange() {
  if (!document.hidden) void refreshUiState()
}

/** Reference-counted poller: refresh on mount, every 30 s, and on tab focus. */
export function startUiStateSync(): () => void {
  if (typeof window === 'undefined') return () => {}
  consumers += 1
  if (consumers === 1) {
    void refreshUiState()
    timer = setInterval(() => {
      if (!document.hidden) void refreshUiState()
    }, POLL_MS)
    document.addEventListener('visibilitychange', onVisibilityChange)
  }
  let stopped = false
  return () => {
    if (stopped) return
    stopped = true
    consumers -= 1
    if (consumers === 0) {
      if (timer !== null) {
        clearInterval(timer)
        timer = null
      }
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }
}

/** Test seam: reset the singleton between tests. */
export function resetUiStateForTests() {
  snapshot = INITIAL
  consumers = 0
  inflightWrites = 0
  if (timer !== null) {
    clearInterval(timer)
    timer = null
  }
  listeners.clear()
}
