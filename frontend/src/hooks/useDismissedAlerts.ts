import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import {
  getUiState,
  MAX_ALERT_ID,
  MAX_DISMISSED_ALERTS,
  patchUiState,
  sanitizeDismissedAlerts,
  startUiStateSync,
  subscribeUiState,
} from '@/lib/uiState'

export const DISMISSED_ALERTS_STORAGE_KEY = 'nanoclaw-dismissed-alerts'

function readDismissed(): string[] {
  if (typeof window === 'undefined') return []
  try {
    const raw = window.localStorage.getItem(DISMISSED_ALERTS_STORAGE_KEY)
    return raw ? sanitizeDismissedAlerts(JSON.parse(raw)) : []
  } catch {
    return []
  }
}

function sameList(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((value, index) => value === b[index])
}

/** Banner notices the operator has dismissed, synced host-wide via `/api/ui-state`. */
export function useDismissedAlerts() {
  const hostState = useSyncExternalStore(subscribeUiState, getUiState)
  const [dismissed, setDismissed] = useState<string[]>(readDismissed)
  // Changes made before the first host state arrives; merged once it does.
  const pendingDismiss = useRef(new Set<string>())
  const pendingRestore = useRef(new Set<string>())

  useEffect(() => startUiStateSync(), [])

  // Host state is authoritative when the backend has a state file configured.
  // Any dismissal/restore made while the host state was still loading is
  // applied on top of it and pushed back, so an early click is never lost.
  useEffect(() => {
    if (!hostState.hostBacked) return
    const restoreSet = pendingRestore.current
    const dismissSet = pendingDismiss.current
    let next = hostState.dismissedAlerts.filter((id) => !restoreSet.has(id))
    for (const id of dismissSet) {
      if (!next.includes(id)) next.push(id)
    }
    if (next.length > MAX_DISMISSED_ALERTS) next = next.slice(-MAX_DISMISSED_ALERTS)
    const queued = restoreSet.size > 0 || dismissSet.size > 0
    pendingRestore.current = new Set()
    pendingDismiss.current = new Set()
    setDismissed((current) => (sameList(current, next) ? current : next))
    if (queued && !sameList(hostState.dismissedAlerts, next)) {
      void patchUiState({ dismissedAlerts: next })
    }
  }, [hostState])

  useEffect(() => {
    try {
      if (dismissed.length === 0) window.localStorage.removeItem(DISMISSED_ALERTS_STORAGE_KEY)
      else window.localStorage.setItem(DISMISSED_ALERTS_STORAGE_KEY, JSON.stringify(dismissed))
    } catch {
      // Storage unavailable or full — dismissals still work for this session.
    }
  }, [dismissed])

  const persist = useCallback((next: string[]) => {
    const capped = next.length > MAX_DISMISSED_ALERTS ? next.slice(-MAX_DISMISSED_ALERTS) : next
    setDismissed(capped)
    if (getUiState().hostBacked) void patchUiState({ dismissedAlerts: capped })
  }, [])

  const dismiss = useCallback(
    (alertId: string) => {
      const id = alertId.trim()
      if (!id || id.length > MAX_ALERT_ID || dismissed.includes(id)) return
      if (!getUiState().hostBacked) {
        pendingDismiss.current.add(id)
        pendingRestore.current.delete(id)
      }
      persist([...dismissed, id])
    },
    [dismissed, persist],
  )

  const restore = useCallback(
    (alertId: string) => {
      if (!dismissed.includes(alertId)) return
      if (!getUiState().hostBacked) {
        pendingRestore.current.add(alertId)
        pendingDismiss.current.delete(alertId)
      }
      persist(dismissed.filter((id) => id !== alertId))
    },
    [dismissed, persist],
  )

  return { dismissed, dismiss, restore }
}
