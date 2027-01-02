import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AttentionBanner } from './AttentionBanner'

describe('AttentionBanner', () => {
  it('renders nothing without alerts', () => {
    const { container } = render(<AttentionBanner alerts={[]} onOpen={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('offers Review for a pending-decisions alert', () => {
    const onOpenPending = vi.fn()
    render(
      <AttentionBanner
        alerts={[
          {
            id: 'pending-decisions',
            kind: 'pending',
            severity: 'warning',
            title: '3 decisions waiting on you',
            detail: '2 questions · 1 channel request',
          },
        ]}
        onOpen={vi.fn()}
        onOpenPending={onOpenPending}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('3 decisions waiting on you')
    fireEvent.click(screen.getByRole('button', { name: 'Review' }))
    expect(onOpenPending).toHaveBeenCalled()
  })

  it('shows the primary alert and extra count and opens details', () => {
    const onOpen = vi.fn()
    render(
      <AttentionBanner
        alerts={[
          { id: 'a', kind: 'approval', severity: 'warning', title: 'Add calendar MCP', detail: 'add_mcp_server' },
          { id: 'b', kind: 'error', severity: 'error', title: 'Delivery failed', detail: '' },
        ]}
        onOpen={onOpen}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Delivery failed')
    expect(screen.getByText('(+1 more alert)')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    expect(onOpen).toHaveBeenCalled()
  })

  it('offers an Open agent action for agent-scoped alerts', () => {
    const onOpenAgent = vi.fn()
    render(
      <AttentionBanner
        alerts={[
          {
            id: 'tool-long',
            kind: 'stuck',
            severity: 'warning',
            title: 'mr-vibecoder Bash running for 17m',
            detail: 'Tool has been running longer than 5 minutes',
            agent_id: 'ag-vibe',
          },
        ]}
        agentIds={['ag-vibe']}
        onOpen={vi.fn()}
        onOpenAgent={onOpenAgent}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open agent' }))
    expect(onOpenAgent).toHaveBeenCalledWith('ag-vibe')
  })

  it('hides Open agent when the alert references an unknown agent', () => {
    render(
      <AttentionBanner
        alerts={[
          {
            id: 'tool-long',
            kind: 'stuck',
            severity: 'warning',
            title: 'Removed agent Bash running for 17m',
            detail: '',
            agent_id: 'ag-gone',
          },
        ]}
        agentIds={['ag-vibe']}
        onOpen={vi.fn()}
        onOpenAgent={vi.fn()}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Open agent' })).not.toBeInTheDocument()
  })

  it('dismisses the displayed notice via the close button', () => {
    const onDismiss = vi.fn()
    render(
      <AttentionBanner
        alerts={[
          { id: 'pending-decisions', kind: 'pending', severity: 'warning', title: '3 decisions waiting on you', detail: '' },
          { id: 'log-errors', kind: 'log', severity: 'warning', title: '3 recent error lines', detail: '' },
        ]}
        onOpen={vi.fn()}
        onDismiss={onDismiss}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss notice' }))
    expect(onDismiss).toHaveBeenCalledWith('pending-decisions')
  })

  it('omits the dismiss button when no handler is given', () => {
    render(
      <AttentionBanner
        alerts={[{ id: 'log-errors', kind: 'log', severity: 'warning', title: '3 recent error lines', detail: '' }]}
        onOpen={vi.fn()}
      />,
    )
    expect(screen.queryByRole('button', { name: 'Dismiss notice' })).not.toBeInTheDocument()
  })

  it('offers a View logs action for log alerts', () => {
    const onOpenLogs = vi.fn()
    render(
      <AttentionBanner
        alerts={[{ id: 'log-errors', kind: 'log', severity: 'warning', title: '3 recent error lines in nanoclaw.log', detail: '' }]}
        onOpen={vi.fn()}
        onOpenLogs={onOpenLogs}
      />,
    )
    fireEvent.click(screen.getByRole('button', { name: 'View logs' }))
    expect(onOpenLogs).toHaveBeenCalled()
  })
})
