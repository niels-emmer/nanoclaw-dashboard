import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { RoutingFlow } from './RoutingFlow'
import { makeActivity, makeAgent, makeSnapshot } from '@/test/fixtures'

describe('RoutingFlow', () => {
  it('renders channels and agents and opens an agent on click', () => {
    const snapshot = makeSnapshot()
    const onAgentSelect = vi.fn()
    render(
      <RoutingFlow
        snapshot={snapshot}
        activities={[]}
        selectedAgentId={null}
        onAgentSelect={onAgentSelect}
      />,
    )
    expect(screen.getByText('Routing')).toBeInTheDocument()
    expect(screen.getByText('WhatsApp')).toBeInTheDocument()
    const marvin = screen.getByRole('button', { name: /Marvin: running/ })
    fireEvent.click(marvin)
    expect(onAgentSelect).toHaveBeenCalledWith('ag-marvin')
  })

  it('shows unlinked agents in a tray and handles click', () => {
    const snapshot = makeSnapshot({
      agents: [
        makeAgent(),
        makeAgent({ id: 'ag-orphan', label: 'Orphan', primary: false }),
      ],
      topology: {
        channels: [{ id: 'cli', label: 'CLI', count: 1, agent_ids: ['ag-marvin'], active_agents: 1 }],
        edges: [],
      },
    })
    const onAgentSelect = vi.fn()
    render(
      <RoutingFlow snapshot={snapshot} activities={[makeActivity()]} selectedAgentId={null} onAgentSelect={onAgentSelect} />,
    )
    expect(screen.getByText('Unlinked')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Orphan' }))
    expect(onAgentSelect).toHaveBeenCalledWith('ag-orphan')
  })

  it('renders an empty state with no agents', () => {
    const snapshot = makeSnapshot({
      agents: [],
      topology: { channels: [], edges: [] },
      source: { mode: 'unavailable', ok: false, detail: 'central database not found: v2.db' },
    })
    render(<RoutingFlow snapshot={snapshot} activities={[]} selectedAgentId={null} onAgentSelect={vi.fn()} />)
    expect(screen.getByText('No agents reported')).toBeInTheDocument()
    expect(screen.getByText('central database not found: v2.db')).toBeInTheDocument()
  })
})
