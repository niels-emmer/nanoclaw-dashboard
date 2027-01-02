import { useCallback, useEffect, useState } from 'react'
import { ALIASES_STORAGE_KEY, parseAliases, type AliasMap } from '@/lib/aliases'

function readAliases(): AliasMap {
  if (typeof window === 'undefined') return {}
  try {
    return parseAliases(window.localStorage.getItem(ALIASES_STORAGE_KEY))
  } catch {
    return {}
  }
}

export function useAliases() {
  const [aliases, setAliases] = useState<AliasMap>(readAliases)

  useEffect(() => {
    try {
      if (Object.keys(aliases).length === 0) window.localStorage.removeItem(ALIASES_STORAGE_KEY)
      else window.localStorage.setItem(ALIASES_STORAGE_KEY, JSON.stringify(aliases))
    } catch {
      // Storage unavailable or full — aliases still work for this session.
    }
  }, [aliases])

  const setAlias = useCallback((target: string, alias: string) => {
    const value = alias.trim()
    if (!target) return
    setAliases((current) => {
      // An empty alias or one equal to the original text removes the substitution.
      if (!value || value === target) {
        if (!Object.hasOwn(current, target)) return current
        const next = { ...current }
        delete next[target]
        return next
      }
      if (current[target] === value) return current
      return { ...current, [target]: value }
    })
  }, [])

  const removeAlias = useCallback((target: string) => {
    setAliases((current) => {
      if (!Object.hasOwn(current, target)) return current
      const next = { ...current }
      delete next[target]
      return next
    })
  }, [])

  return { aliases, setAlias, removeAlias }
}
