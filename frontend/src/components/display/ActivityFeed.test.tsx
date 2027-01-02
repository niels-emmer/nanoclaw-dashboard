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
    expect(screen.getAllByText('Email check')).toHaveLength(2)
    expect(screen.queryByText('Check email')).not.toBeInTheDocument()
    expect(screen.getByText('Check email (urgent)')).toBeInTheDocument()
    expect(screen.getByText('constructor')).toBeInTheDocument()
  })
})
