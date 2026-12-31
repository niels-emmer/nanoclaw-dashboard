import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OpsDialog } from './OpsDialog'
import { makeSnapshot } from '@/test/fixtures'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('OpsDialog', () => {
  it('uses the controlled tab and reports tab changes', () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        status: 200,
        json: async () => ({ lines: [] }),
      }),
    )
    const onTabChange = vi.fn()
    render(
      <OpsDialog
        open
        onOpenChange={vi.fn()}
        snapshot={makeSnapshot()}
        tab="logs"
        onTabChange={onTabChange}
      />,
    )
    expect(screen.getByRole('tab', { name: 'Logs' })).toHaveAttribute('data-state', 'active')
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Usage' }), { button: 0 })
    expect(onTabChange).toHaveBeenCalledWith('usage')
  })
})
