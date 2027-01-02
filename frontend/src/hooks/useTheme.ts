import { useCallback, useEffect, useLayoutEffect, useState, useSyncExternalStore } from 'react'
import { getUiState, patchUiState, startUiStateSync, subscribeUiState } from '@/lib/uiState'

export type Theme = 'light' | 'dark' | 'system'

const STORAGE_KEY = 'nanoclaw-theme'
const MEDIA = '(prefers-color-scheme: dark)'

function systemPrefersDark(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return true
  return window.matchMedia(MEDIA).matches
}

function resolve(theme: Theme): 'light' | 'dark' {
  return theme === 'system' ? (systemPrefersDark() ? 'dark' : 'light') : theme
}

function apply(resolved: 'light' | 'dark') {
  const root = document.documentElement
  root.classList.remove('light', 'dark')
  root.classList.add(resolved)
  root.style.colorScheme = resolved
}

function readStoredTheme(): Theme {
  if (typeof window === 'undefined') return 'system'
  const stored = localStorage.getItem(STORAGE_KEY)
  return stored === 'light' || stored === 'dark' || stored === 'system' ? stored : 'system'
}

export function useTheme() {
  const hostState = useSyncExternalStore(subscribeUiState, getUiState)
  const [theme, setThemeState] = useState<Theme>(readStoredTheme)
  const [resolved, setResolved] = useState<'light' | 'dark'>(() => resolve(theme))

  useEffect(() => startUiStateSync(), [])

  // Host state is authoritative when the backend has a state file configured.
  useEffect(() => {
    if (!hostState.hostBacked || hostState.theme === null) return
    setThemeState(hostState.theme)
  }, [hostState])

  useLayoutEffect(() => {
    const next = resolve(theme)
    setResolved(next)
    apply(next)
  }, [theme])

  useEffect(() => {
    if (theme !== 'system' || typeof window === 'undefined' || !window.matchMedia) return
    const media = window.matchMedia(MEDIA)
    const onChange = () => {
      const next = systemPrefersDark() ? 'dark' : 'light'
      setResolved(next)
      apply(next)
    }
    media.addEventListener('change', onChange)
    return () => media.removeEventListener('change', onChange)
  }, [theme])

  const setTheme = useCallback((next: Theme) => {
    localStorage.setItem(STORAGE_KEY, next)
    setThemeState(next)
    if (getUiState().hostBacked) void patchUiState({ theme: next })
  }, [])

  const toggleTheme = useCallback(() => {
    setTheme(resolve(theme) === 'dark' ? 'light' : 'dark')
  }, [theme, setTheme])

  return { theme, resolved, setTheme, toggleTheme }
}
