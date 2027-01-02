import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { DisplayHeader } from './DisplayHeader'
import { TooltipProvider } from '@/components/ui/tooltip'
import { makeSnapshot } from '@/test/fixtures'

describe('DisplayHeader', () => {
  it('shows source, KPIs and triggers actions', () => {
    const onOpenOps = vi.fn()
    const onToggleTheme = vi.fn()
    const onOpenPending = vi.fn()
    render(
      <TooltipProvider>
        <DisplayHeader
        snapshot={makeSnapshot()}
        connection="connected"
        now={Date.parse('2026-12-31T10:00:00Z')}
        resolvedTheme="dark"
        pendingCount={3}
        onOpenPending={onOpenPending}
        onToggleTheme={onToggleTheme}
        onOpenOps={onOpenOps}
        />
      </TooltipProvider>,
    )
    expect(screen.getByText('Live')).toBeInTheDocument()
    expect(screen.getByText('1/2')).toBeInTheDocument()
    expect(screen.getByText('110k')).toBeInTheDocument()
    expect(screen.getByText('$0.84')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /operations/i }))
    expect(onOpenOps).toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: /toggle light or dark/i }))
    expect(onToggleTheme).toHaveBeenCalled()
    expect(screen.getByText('wake in 35m')).toBeInTheDocument()
    const decisions = screen.getByRole('button', { name: /decisions/i })
    expect(decisions).toHaveTextContent('3')
    fireEvent.click(decisions)
    expect(onOpenPending).toHaveBeenCalled()
  })

  it('shows a mock badge and reconnecting state', () => {
    render(
      <TooltipProvider>
        <DisplayHeader
        snapshot={makeSnapshot({ source: { mode: 'mock', ok: true, detail: 'mock profile' } })}
        connection="reconnecting"
        now={Date.parse('2026-12-31T10:00:00Z')}
        resolvedTheme="light"
        pendingCount={0}
        onOpenPending={vi.fn()}
        onToggleTheme={vi.fn()}
        onOpenOps={vi.fn()}
      />
      </TooltipProvider>,
    )
    expect(screen.getByText('Mock data')).toBeInTheDocument()
    expect(screen.getByText('Reconnecting')).toBeInTheDocument()
  })
})
