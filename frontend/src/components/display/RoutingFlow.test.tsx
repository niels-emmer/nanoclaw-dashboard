import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { RoutingFlow } from './RoutingFlow'
import { reversePath } from '@/lib/flowLayout'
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
    const marvin = screen.getByRole('button', { name: /Marvin: working/ })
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

describe('RoutingFlow compact (below lg) viewport', () => {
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

  const renderFlow = () => {
    const { container } = render(
      <RoutingFlow snapshot={makeSnapshot()} activities={[]} selectedAgentId={null} onAgentSelect={vi.fn()} />,
    )
    return container.querySelector('[class*="bg-muted/20"]') as HTMLElement
  }

  it('draws the flow at a legible fixed scale and pans horizontally', () => {
    setCompact(true)
    const viewport = renderFlow()
    expect(viewport.className).toContain('overflow-x-auto')
    expect(Number.parseInt(viewport.style.height)).toBeGreaterThan(0)
    const canvas = viewport.firstElementChild as HTMLElement
    expect(canvas.style.transform).toContain('scale(0.9)')
  })

  it('keeps the fit-to-box viewport on desktop widths', () => {
    setCompact(false)
    const viewport = renderFlow()
    expect(viewport.className).toContain('flex-1')
    expect(viewport.className).not.toContain('overflow-x-auto')
    expect(viewport.style.height).toBe('')
    const canvas = viewport.firstElementChild as HTMLElement
    expect(canvas.style.transform).toContain('scale(1)')
  })
})

describe('RoutingFlow message flow', () => {
  const snapshot = makeSnapshot({
    topology: {
      channels: [
        { id: 'whatsapp', label: 'WhatsApp', count: 31, agent_ids: ['ag-marvin'], active_agents: 1 },
        { id: 'matrix', label: 'Matrix', count: 3, agent_ids: ['ag-marvin'], active_agents: 0 },
      ],
      edges: [{ source: 'ag-marvin', target: 'ag-researcher' }],
    },
  })
  const now = new Date().toISOString()

  it('sends a message dot from the event source node to its destination along the connection', () => {
    const activity = makeActivity({
      timestamp: now,
      source_node: 'channel:whatsapp',
      target_node: 'agent:ag-marvin',
    })
    const { container } = render(
      <RoutingFlow snapshot={snapshot} activities={[activity]} selectedAgentId={null} onAgentSelect={vi.fn()} />,
    )
    const dots = Array.from(container.querySelectorAll('[data-flow-dot]'))
    expect(dots).toHaveLength(1)
    expect(dots[0]).toHaveAttribute('data-dot-from', 'channel:whatsapp')
    expect(dots[0]).toHaveAttribute('data-dot-to', 'agent:ag-marvin')
    const edge = container.querySelector('path[data-edge="channel:whatsapp->agent:ag-marvin"]')!
    expect(edge.getAttribute('d')).toBeTruthy()
    expect(dots[0].querySelector('path')!.getAttribute('d')).toBe(edge.getAttribute('d'))
  })

  it('travels the reverse path when the message goes the other way', () => {
    const activity = makeActivity({
      timestamp: now,
      source_node: 'agent:ag-marvin',
      target_node: 'channel:whatsapp',
    })
    const { container } = render(
      <RoutingFlow snapshot={snapshot} activities={[activity]} selectedAgentId={null} onAgentSelect={vi.fn()} />,
    )
    const dot = container.querySelector('[data-flow-dot]')!
    expect(dot).toHaveAttribute('data-dot-from', 'agent:ag-marvin')
    expect(dot).toHaveAttribute('data-dot-to', 'channel:whatsapp')
    const edge = container.querySelector('path[data-edge="channel:whatsapp->agent:ag-marvin"]')!
    const guide = dot.querySelector('path')!.getAttribute('d')
    expect(guide).not.toBe(edge.getAttribute('d'))
    expect(guide).toBe(reversePath(edge.getAttribute('d')!))
    expect(guide).not.toMatch(/NaN/)
  })

  it('draws every connection as one plain dotted line with no arrowheads', () => {
    const { container } = render(
      <RoutingFlow snapshot={snapshot} activities={[]} selectedAgentId={null} onAgentSelect={vi.fn()} />,
    )
    const edges = Array.from(container.querySelectorAll('path[data-edge]'))
    expect(edges.length).toBeGreaterThan(0)
    for (const edge of edges) {
      expect(edge.getAttribute('stroke-dasharray')).toBe('1 7')
      expect(edge.getAttribute('marker-end')).toBeNull()
      expect(edge.getAttribute('marker-start')).toBeNull()
    }
    expect(container.querySelector('marker')).toBeNull()
  })

  it('does not send a dot for a tool event', () => {
    const activity = makeActivity({
      kind: 'tool',
      timestamp: now,
      agent_id: 'ag-marvin',
      source_node: 'agent:ag-marvin',
      target_node: 'tool',
    })
    const { container } = render(
      <RoutingFlow snapshot={snapshot} activities={[activity]} selectedAgentId={null} onAgentSelect={vi.fn()} />,
    )
    expect(container.querySelectorAll('[data-flow-dot]')).toHaveLength(0)
  })

  it('skips events that were already stale when the dot mounted', () => {
    const old = new Date(Date.now() - 60_000).toISOString()
    const activity = makeActivity({
      timestamp: old,
      source_node: 'channel:whatsapp',
      target_node: 'agent:ag-marvin',
    })
    const { container } = render(
      <RoutingFlow snapshot={snapshot} activities={[activity]} selectedAgentId={null} onAgentSelect={vi.fn()} />,
    )
    expect(container.querySelectorAll('[data-flow-dot]')).toHaveLength(0)
  })

  it('follows the reverse path for a same-column agent pair', () => {
    const siblings = makeSnapshot({
      agents: [
        makeAgent(),
        makeAgent({ id: 'ag-a', label: 'Alpha', primary: false, activity_count: 2 }),
        makeAgent({ id: 'ag-b', label: 'Beta', primary: false, activity_count: 1 }),
      ],
      topology: {
        channels: [{ id: 'cli', label: 'CLI', count: 1, agent_ids: ['ag-marvin'], active_agents: 0 }],
        edges: [
          { source: 'ag-marvin', target: 'ag-a' },
          { source: 'ag-marvin', target: 'ag-b' },
          { source: 'ag-a', target: 'ag-b' },
        ],
      },
    })
    const activity = makeActivity({
      timestamp: now,
      source_node: 'agent:ag-b',
      target_node: 'agent:ag-a',
    })
    const { container } = render(
      <RoutingFlow snapshot={siblings} activities={[activity]} selectedAgentId={null} onAgentSelect={vi.fn()} />,
    )
    const dot = container.querySelector('[data-flow-dot]')!
    expect(dot).toHaveAttribute('data-dot-from', 'agent:ag-b')
    expect(dot).toHaveAttribute('data-dot-to', 'agent:ag-a')
    const edge = container.querySelector('path[data-edge="agent:ag-a->agent:ag-b"]')!
    expect(dot.querySelector('path')!.getAttribute('d')).toBe(reversePath(edge.getAttribute('d')!))
  })
})

describe('RoutingFlow active working indicator', () => {
  it('shows phase labels for working agents and keeps idle agents quiet', () => {
    const snapshot = makeSnapshot({
      agents: [
        makeAgent({ id: 'ag-thinking', label: 'Thinker', active: true, phase: 'thinking', current_tool: null, tool_elapsed_ms: null }),
        makeAgent({ id: 'ag-responding', label: 'Writer', active: true, phase: 'responding', current_tool: null, tool_elapsed_ms: null }),
        makeAgent({ id: 'ag-idle', label: 'Sleeper', active: false, phase: null, state: 'idle', current_tool: null, tool_elapsed_ms: null }),
      ],
      topology: {
        channels: [{ id: 'cli', label: 'CLI', count: 1, agent_ids: ['ag-thinking'], active_agents: 1 }],
        edges: [],
      },
    })
    const { container } = render(
      <RoutingFlow snapshot={snapshot} activities={[]} selectedAgentId={null} onAgentSelect={vi.fn()} />,
    )
    expect(screen.getAllByText('Thinking…').length).toBeGreaterThan(0)
    expect(screen.getAllByText('Responding…').length).toBeGreaterThan(0)
    expect(container.querySelectorAll('button[data-active="true"]')).toHaveLength(2)
    const idle = screen.getByRole('button', { name: /Sleeper: idle/ })
    expect(idle).toHaveAttribute('data-active', 'false')
    expect(screen.getByText('Working')).toBeInTheDocument()
  })
})
