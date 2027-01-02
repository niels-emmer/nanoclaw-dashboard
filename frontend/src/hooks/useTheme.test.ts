import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetUiStateForTests } from '@/lib/uiState'
import { useTheme } from './useTheme'

function mockBackend(theme: string | null) {
  const state = { enabled: true, aliases: {}, theme }
  const fetchMock = vi.fn(async (_input: unknown, init?: { method?: string; body?: string }) => {
    if (init?.method === 'PATCH') state.theme = (JSON.parse(init.body ?? '{}') as { theme?: string }).theme ?? null
    return { ok: true, status: 200, json: async () => state }
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('useTheme', () => {
  beforeEach(() => {
    localStorage.clear()
    resetUiStateForTests()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ enabled: false, aliases: {}, theme: null }) })),
    )
    document.documentElement.className = ''
    document.documentElement.style.colorScheme = ''
  })

  it('applies the system preference (dark) by default and persists toggle', () => {
    const { result } = renderHook(() => useTheme())
    expect(result.current.resolved).toBe('dark')
    expect(document.documentElement.classList.contains('dark')).toBe(true)
    act(() => result.current.toggleTheme())
    expect(result.current.theme).toBe('light')
    expect(localStorage.getItem('nanoclaw-theme')).toBe('light')
    expect(document.documentElement.classList.contains('light')).toBe(true)
    expect(document.documentElement.classList.contains('dark')).toBe(false)
  })

  it('honours a stored theme', () => {
    localStorage.setItem('nanoclaw-theme', 'light')
    const { result } = renderHook(() => useTheme())
    expect(result.current.theme).toBe('light')
    expect(result.current.resolved).toBe('light')
  })

  it('adopts the host theme and PATCHes on change', async () => {
    const fetchMock = mockBackend('light')
    localStorage.setItem('nanoclaw-theme', 'dark')
    const { result } = renderHook(() => useTheme())
    await waitFor(() => expect(result.current.theme).toBe('light'))
    expect(result.current.resolved).toBe('light')

    act(() => result.current.toggleTheme())
    expect(result.current.theme).toBe('dark')
    await waitFor(() => {
      const patchCall = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')
      expect(JSON.parse(patchCall![1]!.body!)).toEqual({ theme: 'dark' })
    })
  })

  it('keeps the local theme when the host has never set one', async () => {
    mockBackend(null)
    localStorage.setItem('nanoclaw-theme', 'light')
    const { result } = renderHook(() => useTheme())
    await waitFor(() => expect(vi.mocked(fetch)).toHaveBeenCalled())
    expect(result.current.theme).toBe('light')
  })
})
