import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ActivityFeed } from './ActivityFeed'
import { makeActivity } from '@/test/fixtures'

describe('ActivityFeed', () => {
  const activities = [
    makeActivity({ id: 'e1', kind: 'message', summary: 'Hello there' }),
    makeActivity({ id: 'e2', kind: 'tool', summary: 'Running Bash', tool: 'Bash', source: 'Marvin', target: 'tool' }),
    makeActivity({ id: 'e3', kind: 'error', summary: 'Delivery failed' }),
  ]

  it('filters by kind and selects events', () => {
    const onSelect = vi.fn()
    render(<ActivityFeed activities={activities} aliases={{}} onSelect={onSelect} />)
    expect(screen.getByText('Hello there')).toBeInTheDocument()
    expect(screen.getByText('Running Bash')).toBeInTheDocument()

    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Tools' }))
    expect(screen.getByText('Running Bash')).toBeInTheDocument()
    expect(screen.queryByText('Hello there')).not.toBeInTheDocument()

    fireEvent.click(screen.getByText('Running Bash'))
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'e2' }))
  })

  it('shows alerts filter and empty state', () => {
    render(<ActivityFeed activities={[makeActivity({ kind: 'message' })]} aliases={{}} onSelect={vi.fn()} />)
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Alerts' }))
    expect(screen.getByText('Nothing matches this filter.')).toBeInTheDocument()
  })

  it('shows the initial empty state', () => {
    render(<ActivityFeed activities={[]} aliases={{}} onSelect={vi.fn()} />)
    expect(screen.getByText('Listening for activity…')).toBeInTheDocument()
  })

  it('substitutes aliases for exact summary matches only', () => {
    const repeated = [
      makeActivity({ id: 'a1', kind: 'message', summary: 'Check email' }),
      makeActivity({ id: 'a2', kind: 'message', summary: 'Check email' }),
      makeActivity({ id: 'a3', kind: 'message', summary: 'Check email (urgent)' }),
      makeActivity({ id: 'a4', kind: 'message', summary: 'constructor' }),
    ]
    render(
      <ActivityFeed activities={repeated} aliases={{ 'Check email': 'Email check' }} onSelect={vi.fn()} />,
    )
    expect(screen.getAllByText('Email check (2)')).toHaveLength(1)
    expect(screen.queryByText('Check email')).not.toBeInTheDocument()
    expect(screen.getByText('Check email (urgent)')).toBeInTheDocument()
    expect(screen.getByText('constructor')).toBeInTheDocument()
  })

  it('collapses consecutive identical messages into a counter and resets after a different one', () => {
    const repeated = [
      makeActivity({ id: 'r5', kind: 'message', summary: 'ProtonMail MCP new-mail check' }),
      makeActivity({ id: 'r4', kind: 'message', summary: 'ProtonMail MCP new-mail check' }),
      makeActivity({ id: 'r3', kind: 'message', summary: 'Reply sent' }),
      makeActivity({ id: 'r2', kind: 'message', summary: 'ProtonMail MCP new-mail check' }),
      makeActivity({ id: 'r1', kind: 'message', summary: 'ProtonMail MCP new-mail check' }),
      makeActivity({ id: 'r0', kind: 'message', summary: 'ProtonMail MCP new-mail check' }),
    ]
    render(<ActivityFeed activities={repeated} aliases={{}} onSelect={vi.fn()} />)
    expect(screen.getAllByText('ProtonMail MCP new-mail check (2)')).toHaveLength(1)
    expect(screen.getAllByText('ProtonMail MCP new-mail check (3)')).toHaveLength(1)
    expect(screen.getByText('Reply sent')).toBeInTheDocument()
  })

  it('groups within the active tab, so a hidden event does not split a repeat run', () => {
    const events = [
      makeActivity({ id: 'm3', kind: 'message', summary: 'Check mail' }),
      makeActivity({ id: 't2', kind: 'tool', summary: 'Running Bash', tool: 'Bash' }),
      makeActivity({ id: 'm1', kind: 'message', summary: 'Check mail' }),
    ]
    render(<ActivityFeed activities={events} aliases={{}} onSelect={vi.fn()} />)
    // In All the tool row sits between the two messages, so each run is its own row.
    expect(screen.getAllByText('Check mail')).toHaveLength(2)
    fireEvent.mouseDown(screen.getByRole('tab', { name: 'Messages' }))
    expect(screen.getAllByText('Check mail (2)')).toHaveLength(1)
    expect(screen.queryByText('Running Bash')).not.toBeInTheDocument()
  })

  it('shows alias and counter together and opens the newest event of a repeat', () => {
    const onSelect = vi.fn()
    const repeated = [
      makeActivity({ id: 'p2', kind: 'message', summary: 'Check mailbox' }),
      makeActivity({ id: 'p1', kind: 'message', summary: 'Check mailbox' }),
    ]
    render(
      <ActivityFeed
        activities={repeated}
        aliases={{ 'Check mailbox': 'Mail check' }}
        onSelect={onSelect}
      />,
    )
    const row = screen.getByText('Mail check (2)')
    expect(screen.queryByText('Check mailbox')).not.toBeInTheDocument()
    fireEvent.click(row)
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: 'p2' }))
  })
})
