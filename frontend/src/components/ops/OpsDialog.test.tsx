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

describe('OpsDialog access tab', () => {
  it('renders exposure policies and unknown senders', () => {
    const snapshot = makeSnapshot({
      exposure: {
        unregistered_total: 1,
        unregistered_recent_24h: 1,
        unregistered_messages: 9,
        unregistered: [
          {
            channel: 'WhatsApp',
            subject: '+31 6 12345678',
            reason: 'no_agent_wired',
            messages: 9,
            first_seen: '2026-12-30T10:00:00Z',
            last_seen: '2026-12-31T10:00:00Z',
          },
        ],
        open_channels: ['telegram'],
        owners: 1,
        admins: 1,
        users: 3,
        dm_mappings: 1,
        memberships: 2,
      },
    })
    render(
      <OpsDialog open onOpenChange={vi.fn()} snapshot={snapshot} tab="access" onTabChange={vi.fn()} />,
    )
    expect(screen.getByRole('tab', { name: 'Access' })).toHaveAttribute('data-state', 'active')
    expect(screen.getByText('Unknown senders (1)')).toBeInTheDocument()
    expect(screen.getByText('+31 6 12345678')).toBeInTheDocument()
    expect(screen.getByText('Public — unknown senders allowed')).toBeInTheDocument()
  })
})

describe('OpsDialog hygiene card', () => {
  it('renders backup age, breaker, error log and version state', () => {
    render(
      <OpsDialog open onOpenChange={vi.fn()} snapshot={makeSnapshot()} tab="overview" onTabChange={vi.fn()} />,
    )
    expect(screen.getByText('Hygiene')).toBeInTheDocument()
    expect(screen.getByText('2.4 days ago')).toBeInTheDocument()
    expect(screen.getByText('never tripped')).toBeInTheDocument()
    expect(screen.getByText('v2.1.25 · schema 17')).toBeInTheDocument()
  })
})

describe('OpsDialog alerts card', () => {
  const alerts = [
    {
      id: 'pending-decisions',
      kind: 'pending',
      severity: 'warning' as const,
      title: '4 decisions waiting on you',
      detail: '1 question · 1 approval',
    },
    { id: 'log-errors', kind: 'log', severity: 'error' as const, title: '3 recent error lines', detail: '' },
  ]

  it('still lists dismissed notices with a restore action', () => {
    const onRestoreAlert = vi.fn()
    render(
      <OpsDialog
        open
        onOpenChange={vi.fn()}
        snapshot={makeSnapshot({ alerts })}
        tab="overview"
        onTabChange={vi.fn()}
        dismissedAlerts={['pending-decisions']}
        onRestoreAlert={onRestoreAlert}
      />,
    )
    expect(screen.getByText('4 decisions waiting on you')).toBeInTheDocument()
    expect(screen.getByText('dismissed')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Restore notice to banner/ }))
    expect(onRestoreAlert).toHaveBeenCalledWith('pending-decisions')
  })
})
