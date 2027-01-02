import { useCallback, useEffect, useState, useSyncExternalStore } from 'react'
import { ALIASES_STORAGE_KEY, parseAliases, type AliasMap } from '@/lib/aliases'
import { getUiState, patchUiState, startUiStateSync, subscribeUiState } from '@/lib/uiState'

function readAliases(): AliasMap {
  if (typeof window === 'undefined') return {}
  try {
    return parseAliases(window.localStorage.getItem(ALIASES_STORAGE_KEY))
  } catch {
    return {}
  }
}

function sameAliases(a: AliasMap, b: AliasMap): boolean {
  const keys = Object.keys(a)
  if (keys.length !== Object.keys(b).length) return false
  return keys.every((key) => Object.hasOwn(b, key) && b[key] === a[key])
}

export function useAliases() {
  const hostState = useSyncExternalStore(subscribeUiState, getUiState)
  const [aliases, setAliases] = useState<AliasMap>(readAliases)

  useEffect(() => startUiStateSync(), [])

  // Host state is authoritative when the backend has a state file configured.
  useEffect(() => {
    if (!hostState.hostBacked) return
    setAliases((current) => (sameAliases(current, hostState.aliases) ? current : hostState.aliases))
  }, [hostState])

  useEffect(() => {
    try {
      if (Object.keys(aliases).length === 0) window.localStorage.removeItem(ALIASES_STORAGE_KEY)
      else window.localStorage.setItem(ALIASES_STORAGE_KEY, JSON.stringify(aliases))
    } catch {
      // Storage unavailable or full — aliases still work for this session.
    }
  }, [aliases])

  const persist = useCallback((next: AliasMap) => {
    setAliases(next)
    if (getUiState().hostBacked) void patchUiState({ aliases: next })
  }, [])

  const setAlias = useCallback(
    (target: string, alias: string) => {
      const value = alias.trim()
      if (!target) return
      // An empty alias or one equal to the original text removes the substitution.
      if (!value || value === target) {
        if (!Object.hasOwn(aliases, target)) return
        const next = { ...aliases }
        delete next[target]
        persist(next)
        return
      }
      if (aliases[target] === value) return
      persist({ ...aliases, [target]: value })
    },
    [aliases, persist],
  )

  const removeAlias = useCallback(
    (target: string) => {
      if (!Object.hasOwn(aliases, target)) return
      const next = { ...aliases }
      delete next[target]
      persist(next)
    },
    [aliases, persist],
  )

  return { aliases, setAlias, removeAlias }
}
