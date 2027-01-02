import { beforeEach, describe, expect, it, vi } from 'vitest'
import { getUiState, patchUiState, refreshUiState, resetUiStateForTests } from './uiState'

function mockJsonResponse(body: unknown, ok = true, status = 200) {
  return vi.fn(async () => ({ ok, status, json: async () => body }))
}

describe('uiState', () => {
  beforeEach(() => {
    resetUiStateForTests()
  })

  it('stays client-only when the host state file is disabled', async () => {
    vi.stubGlobal('fetch', mockJsonResponse({ enabled: false, aliases: {}, theme: null }))
    await refreshUiState()
    expect(getUiState()).toEqual({ hostBacked: false, aliases: {}, theme: null, dismissedAlerts: [] })
  })

  it('loads host aliases and theme and sanitises malformed entries', async () => {
    vi.stubGlobal(
      'fetch',
      mockJsonResponse({
        enabled: true,
        aliases: { 'Check email': 'Email check', Bad: 42, Empty: '' },
        theme: 'dark',
      }),
    )
    await refreshUiState()
    expect(getUiState()).toEqual({
      hostBacked: true,
      aliases: { 'Check email': 'Email check' },
      theme: 'dark',
      dismissedAlerts: [],
    })
  })

  it('sanitises dismissed alert ids from the host state', async () => {
    vi.stubGlobal(
      'fetch',
      mockJsonResponse({
        enabled: true,
        aliases: {},
        theme: null,
        dismissed_alerts: [' pending-decisions ', 'pending-decisions', '', 7, 'log-errors'],
      }),
    )
    await refreshUiState()
    expect(getUiState().dismissedAlerts).toEqual(['pending-decisions', 'log-errors'])
  })

  it('drops over-long dismissed ids and caps the list at 100', async () => {
    const many = Array.from({ length: 105 }, (_, index) => `alert-${index}`)
    vi.stubGlobal(
      'fetch',
      mockJsonResponse({
        enabled: true,
        aliases: {},
        theme: null,
        dismissed_alerts: ['x'.repeat(121), ...many],
      }),
    )
    await refreshUiState()
    const ids = getUiState().dismissedAlerts
    expect(ids).toHaveLength(100)
    expect(ids[0]).toBe('alert-5')
    expect(ids[ids.length - 1]).toBe('alert-104')
  })

  it('ignores an invalid theme value', async () => {
    vi.stubGlobal('fetch', mockJsonResponse({ enabled: true, aliases: {}, theme: 'neon' }))
    await refreshUiState()
    expect(getUiState().theme).toBeNull()
  })

  it('sends PATCH with JSON and adopts the response', async () => {
    const fetchMock = mockJsonResponse({ enabled: true, aliases: { A: 'B' }, theme: 'light' })
    vi.stubGlobal('fetch', fetchMock)
    await patchUiState({ aliases: { A: 'B' } })
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toBe('/api/ui-state')
    expect(init.method).toBe('PATCH')
    expect((init.headers as Record<string, string>)['Content-Type']).toBe('application/json')
    expect(JSON.parse(String(init.body))).toEqual({ aliases: { A: 'B' } })
    expect(getUiState()).toEqual({ hostBacked: true, aliases: { A: 'B' }, theme: 'light', dismissedAlerts: [] })
  })

  it('maps dismissedAlerts onto the snake_case PATCH field', async () => {
    const fetchMock = mockJsonResponse({
      enabled: true,
      aliases: {},
      theme: null,
      dismissed_alerts: ['pending-decisions'],
    })
    vi.stubGlobal('fetch', fetchMock)
    await patchUiState({ dismissedAlerts: ['pending-decisions'] })
    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit]
    expect(JSON.parse(String(init.body))).toEqual({ dismissed_alerts: ['pending-decisions'] })
    expect(getUiState().dismissedAlerts).toEqual(['pending-decisions'])
  })

  it('keeps the snapshot when the backend errors or is unreachable', async () => {
    vi.stubGlobal('fetch', mockJsonResponse({ detail: 'nope' }, false, 503))
    await patchUiState({ theme: 'dark' })
    expect(getUiState().hostBacked).toBe(false)

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('offline')
      }),
    )
    await refreshUiState()
    expect(getUiState()).toEqual({ hostBacked: false, aliases: {}, theme: null, dismissedAlerts: [] })
  })
})
