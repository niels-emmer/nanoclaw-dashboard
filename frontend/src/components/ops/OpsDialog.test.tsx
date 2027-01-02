import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { OpsDialog } from './OpsDialog'
import { makeSnapshot } from '@/test/fixtures'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('OpsDialog on the compact (below lg) layout', () => {
  const originalMatchMedia = window.matchMedia

  const setCompact = (compact: boolean) => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: compact && query.includes('max-width'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })) as unknown as typeof window.matchMedia
  }

  afterEach(() => {
    window.matchMedia = originalMatchMedia
  })

  it('hides the Backup tab', () => {
    setCompact(true)
    render(
      <OpsDialog open onOpenChange={vi.fn()} snapshot={makeSnapshot()} tab="overview" onTabChange={vi.fn()} />,
    )
    expect(screen.queryByRole('tab', { name: 'Backup' })).not.toBeInTheDocument()
    expect(screen.getByRole('tab', { name: 'Overview' })).toBeInTheDocument()
  })

  it('falls back to the overview when Backup was the selected tab', () => {
    setCompact(true)
    render(
      <OpsDialog open onOpenChange={vi.fn()} snapshot={makeSnapshot()} tab="backup" onTabChange={vi.fn()} />,
    )
    expect(screen.getByRole('tab', { name: 'Overview' })).toHaveAttribute('data-state', 'active')
    expect(screen.queryByText(/Backups run on the nanoclaw host only/)).not.toBeInTheDocument()
  })

  it('keeps the Backup tab on desktop widths', () => {
    setCompact(false)
    render(
      <OpsDialog open onOpenChange={vi.fn()} snapshot={makeSnapshot()} tab="overview" onTabChange={vi.fn()} />,
    )
    expect(screen.getByRole('tab', { name: 'Backup' })).toBeInTheDocument()
  })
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
