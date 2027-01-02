import { act, renderHook, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { resetUiStateForTests } from '@/lib/uiState'
import { DISMISSED_ALERTS_STORAGE_KEY, useDismissedAlerts } from './useDismissedAlerts'

function mockBackend(state: { enabled: boolean; aliases: Record<string, string>; theme: string | null; dismissed_alerts: string[] }) {
  const fetchMock = vi.fn(async (_input: unknown, init?: { method?: string; body?: string }) => {
    if (init?.method === 'PATCH') {
      const patch = JSON.parse(init.body ?? '{}') as { dismissed_alerts?: string[] }
      state = { ...state, ...patch }
    }
    return { ok: true, status: 200, json: async () => state }
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

describe('useDismissedAlerts', () => {
  beforeEach(() => {
    localStorage.clear()
    resetUiStateForTests()
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ enabled: false, aliases: {}, theme: null, dismissed_alerts: [] }),
      })),
    )
  })

  it('dismisses and restores notices and persists them locally', () => {
    const { result } = renderHook(() => useDismissedAlerts())
    act(() => result.current.dismiss('pending-decisions'))
    expect(result.current.dismissed).toEqual(['pending-decisions'])
    expect(JSON.parse(localStorage.getItem(DISMISSED_ALERTS_STORAGE_KEY)!)).toEqual(['pending-decisions'])

    act(() => result.current.dismiss('pending-decisions'))
    expect(result.current.dismissed).toEqual(['pending-decisions'])

    act(() => result.current.restore('pending-decisions'))
    expect(result.current.dismissed).toEqual([])
    expect(localStorage.getItem(DISMISSED_ALERTS_STORAGE_KEY)).toBeNull()
  })

  it('loads persisted dismissals and ignores malformed storage', () => {
    localStorage.setItem(DISMISSED_ALERTS_STORAGE_KEY, JSON.stringify(['log-errors']))
    const loaded = renderHook(() => useDismissedAlerts())
    expect(loaded.result.current.dismissed).toEqual(['log-errors'])

    localStorage.setItem(DISMISSED_ALERTS_STORAGE_KEY, '{broken')
    const broken = renderHook(() => useDismissedAlerts())
    expect(broken.result.current.dismissed).toEqual([])
  })

  it('adopts host dismissals and sends changes as PATCH (device-wide)', async () => {
    const fetchMock = mockBackend({
      enabled: true,
      aliases: {},
      theme: null,
      dismissed_alerts: ['unregistered-senders'],
    })
    const { result } = renderHook(() => useDismissedAlerts())
    await waitFor(() => expect(result.current.dismissed).toEqual(['unregistered-senders']))

    act(() => result.current.dismiss('pending-decisions'))
    expect(result.current.dismissed).toEqual(['unregistered-senders', 'pending-decisions'])
    await waitFor(() => {
      const patchCall = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')
      expect(patchCall).toBeDefined()
      expect(JSON.parse(patchCall![1]!.body!)).toEqual({
        dismissed_alerts: ['unregistered-senders', 'pending-decisions'],
      })
    })

    act(() => result.current.restore('unregistered-senders'))
    await waitFor(() => {
      const patchCalls = fetchMock.mock.calls.filter(([, init]) => init?.method === 'PATCH')
      expect(JSON.parse(patchCalls[patchCalls.length - 1]![1]!.body!)).toEqual({
        dismissed_alerts: ['pending-decisions'],
      })
    })
  })
})

describe('useDismissedAlerts host sync edge cases', () => {
  beforeEach(() => {
    localStorage.clear()
    resetUiStateForTests()
  })

  it('keeps a dismissal made before host state loads and syncs it afterwards', async () => {
    type JsonResponse = { ok: boolean; status: number; json: () => Promise<unknown> }
    let resolveGet: ((value: JsonResponse) => void) | null = null
    const host = { dismissed_alerts: [] as string[] }
    const fetchMock = vi.fn((_input: unknown, init?: { method?: string; body?: string }): Promise<JsonResponse> => {
      if (init?.method === 'PATCH') {
        const patch = JSON.parse(init.body ?? '{}') as { dismissed_alerts?: string[] }
        host.dismissed_alerts = patch.dismissed_alerts ?? []
        return Promise.resolve({
          ok: true,
          status: 200,
          json: async () => ({ enabled: true, aliases: {}, theme: null, dismissed_alerts: host.dismissed_alerts }),
        })
      }
      return new Promise<JsonResponse>((resolve) => {
        resolveGet = resolve
      })
    })
    vi.stubGlobal('fetch', fetchMock)

    const { result } = renderHook(() => useDismissedAlerts())
    act(() => result.current.dismiss('log-errors'))
    expect(result.current.dismissed).toEqual(['log-errors'])

    await act(async () => {
      resolveGet?.({
        ok: true,
        status: 200,
        json: async () => ({ enabled: true, aliases: {}, theme: null, dismissed_alerts: [] }),
      })
    })
    await waitFor(() => {
      const patchCall = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')
      expect(patchCall).toBeDefined()
      expect(JSON.parse(String(patchCall![1]!.body))).toEqual({ dismissed_alerts: ['log-errors'] })
    })
    await waitFor(() => expect(result.current.dismissed).toEqual(['log-errors']))
  })

  it('does not resurrect stale local dismissals when host state loads', async () => {
    localStorage.setItem(DISMISSED_ALERTS_STORAGE_KEY, JSON.stringify(['stale-notice']))
    const fetchMock = mockBackend({ enabled: true, aliases: {}, theme: null, dismissed_alerts: [] })
    const { result } = renderHook(() => useDismissedAlerts())
    await waitFor(() => expect(result.current.dismissed).toEqual([]))
    expect(fetchMock.mock.calls.some(([, init]) => init?.method === 'PATCH')).toBe(false)
  })

  it('caps the list at 100, evicting the oldest notice', async () => {
    const full = Array.from({ length: 100 }, (_, index) => `alert-${index}`)
    const fetchMock = mockBackend({ enabled: true, aliases: {}, theme: null, dismissed_alerts: full })
    const { result } = renderHook(() => useDismissedAlerts())
    await waitFor(() => expect(result.current.dismissed).toHaveLength(100))

    act(() => result.current.dismiss('fresh-notice'))
    expect(result.current.dismissed).toHaveLength(100)
    expect(result.current.dismissed[0]).toBe('alert-1')
    expect(result.current.dismissed[99]).toBe('fresh-notice')
    await waitFor(() => {
      const patchCall = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH')
      const body = JSON.parse(String(patchCall![1]!.body)) as { dismissed_alerts: string[] }
      expect(body.dismissed_alerts).toHaveLength(100)
      expect(body.dismissed_alerts[99]).toBe('fresh-notice')
    })
  })
})
