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
    expect(getUiState()).toEqual({ hostBacked: false, aliases: {}, theme: null })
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
    })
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
    expect(getUiState()).toEqual({ hostBacked: true, aliases: { A: 'B' }, theme: 'light' })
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
    expect(getUiState()).toEqual({ hostBacked: false, aliases: {}, theme: null })
  })
})
