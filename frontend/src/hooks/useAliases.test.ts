import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ALIASES_STORAGE_KEY } from '@/lib/aliases'
import { resetUiStateForTests } from '@/lib/uiState'
import { useAliases } from './useAliases'

function mockBackend(state: { enabled: boolean; aliases: Record<string, string>; theme: string | null }) {
  const fetchMock = vi.fn(async (_input: unknown, init?: { method?: string; body?: string }) => {
    if (init?.method === 'PATCH') {
      const patch = JSON.parse(init.body ?? '{}') as { aliases?: Record<string, string>; theme?: string | null }
      state = { ...state, ...patch }
    }
    return { ok: true, status: 200, json: async () => state }
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('useAliases', () => {
  beforeEach(() => {
    localStorage.clear()
    resetUiStateForTests()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, status: 200, json: async () => ({ enabled: false, aliases: {}, theme: null }) })),
    )
  })

  it('sets, updates and removes aliases and persists them', () => {
    const { result } = renderHook(() => useAliases())
    act(() => result.current.setAlias('Check email', '  Email check  '))
    expect(result.current.aliases).toEqual({ 'Check email': 'Email check' })
    expect(JSON.parse(localStorage.getItem(ALIASES_STORAGE_KEY)!)).toEqual({ 'Check email': 'Email check' })

    act(() => result.current.setAlias('Check email', 'Mail check'))
    expect(result.current.aliases).toEqual({ 'Check email': 'Mail check' })

    act(() => result.current.removeAlias('Check email'))
    expect(result.current.aliases).toEqual({})
    expect(localStorage.getItem(ALIASES_STORAGE_KEY)).toBeNull()
  })

  it('loads persisted aliases and ignores malformed storage', () => {
    localStorage.setItem(ALIASES_STORAGE_KEY, JSON.stringify({ A: 'B' }))
    const loaded = renderHook(() => useAliases())
    expect(loaded.result.current.aliases).toEqual({ A: 'B' })

    localStorage.setItem(ALIASES_STORAGE_KEY, '{broken')
    const broken = renderHook(() => useAliases())
    expect(broken.result.current.aliases).toEqual({})
  })

  it('treats an empty or unchanged alias as removal', () => {
    const { result } = renderHook(() => useAliases())
    act(() => result.current.setAlias('Check email', '   '))
    expect(result.current.aliases).toEqual({})
    act(() => result.current.setAlias('Check email', 'Email check'))
    act(() => result.current.setAlias('Check email', 'Check email'))
    expect(result.current.aliases).toEqual({})
  })

  it('adopts host aliases and sends changes as PATCH', async () => {
    const fetchMock = mockBackend({ enabled: true, aliases: { 'Check email': 'Email check' }, theme: null })
    const { result } = renderHook(() => useAliases())
    await waitFor(() => expect(result.current.aliases).toEqual({ 'Check email': 'Email check' }))

    act(() => result.current.setAlias('Daily digest', 'Digest'))
    expect(result.current.aliases).toEqual({ 'Check email': 'Email check', 'Daily digest': 'Digest' })
    await waitFor(() => {
      const patchCall = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')
      expect(patchCall).toBeDefined()
      expect(JSON.parse(patchCall![1]!.body!)).toEqual({
        aliases: { 'Check email': 'Email check', 'Daily digest': 'Digest' },
      })
    })
  })

  it('picks up alias changes made on another device', async () => {
    mockBackend({ enabled: true, aliases: {}, theme: null })
    const { result } = renderHook(() => useAliases())
    await waitFor(() => expect(result.current.aliases).toEqual({}))

    const { refreshUiState } = await import('@/lib/uiState')
    mockBackend({ enabled: true, aliases: { Remote: 'From TV' }, theme: null })
    await act(() => refreshUiState())
    await waitFor(() => expect(result.current.aliases).toEqual({ Remote: 'From TV' }))
  })
})
