import { describe, expect, it } from 'vitest'
import { computeFlowLayout } from './flowLayout'
import { makeAgent, makeSnapshot } from '@/test/fixtures'

describe('computeFlowLayout', () => {
  it('places channels, primaries, connected agents and reports unlinked agents', () => {
    const snapshot = makeSnapshot({
      agents: [
        makeAgent(),
        makeAgent({ id: 'ag-researcher', label: 'Researcher', primary: false }),
        makeAgent({ id: 'ag-orphan', label: 'Orphan', primary: false }),
      ],
      topology: {
        channels: [
          { id: 'whatsapp', label: 'WhatsApp', count: 3, agent_ids: ['ag-marvin'], active_agents: 1 },
          { id: 'matrix', label: 'Matrix', count: 1, agent_ids: [], active_agents: 0 },
        ],
        edges: [{ source: 'ag-marvin', target: 'ag-researcher' }],
      },
    })
    const layout = computeFlowLayout(snapshot)
    const ids = layout.nodes.map((n) => n.id)
    expect(ids).toContain('channel:whatsapp')
    expect(ids).toContain('channel:matrix')
    expect(ids).toContain('agent:ag-marvin')
    expect(ids).toContain('agent:ag-researcher')
    expect(ids).not.toContain('agent:ag-orphan')
    expect(layout.unlinked.map((a) => a.id)).toEqual(['ag-orphan'])
    expect(layout.edges.some((e) => e.source === 'channel:whatsapp' && e.target === 'agent:ag-marvin')).toBe(true)
    expect(layout.edges.some((e) => e.source === 'agent:ag-marvin' && e.target === 'agent:ag-researcher')).toBe(true)
    for (const edge of layout.edges) {
      expect(ids).toContain(edge.source)
      expect(ids).toContain(edge.target)
    }
    expect(layout.width).toBeGreaterThan(0)
    expect(layout.height).toBeGreaterThan(0)
  })

  it('splits an oversized layer into multiple columns', () => {
    const agents = [
      makeAgent(),
      ...Array.from({ length: 12 }, (_, index) =>
        makeAgent({ id: `ag-${index}`, label: `Agent ${index}`, primary: false }),
      ),
    ]
    const snapshot = makeSnapshot({
      agents,
      topology: {
        channels: [{ id: 'cli', label: 'CLI', count: 1, agent_ids: ['ag-marvin'], active_agents: 0 }],
        edges: agents.slice(1).map((agent) => ({ source: 'ag-marvin', target: agent.id })),
      },
    })
    const layout = computeFlowLayout(snapshot, 5)
    const agentColumns = new Set(layout.nodes.filter((n) => n.kind === 'agent').map((n) => n.column))
    expect(agentColumns.size).toBeGreaterThanOrEqual(3)
    const xs = new Set(layout.nodes.filter((n) => n.kind === 'agent').map((n) => n.x))
    expect(xs.size).toBe(agentColumns.size)
  })

  it('marks backward edges as dashed', () => {
    const snapshot = makeSnapshot({
      agents: [
        makeAgent(),
        makeAgent({ id: 'ag-a', label: 'A', primary: false }),
        makeAgent({ id: 'ag-b', label: 'B', primary: false }),
      ],
      topology: {
        channels: [{ id: 'cli', label: 'CLI', count: 1, agent_ids: ['ag-marvin'], active_agents: 0 }],
        edges: [
          { source: 'ag-marvin', target: 'ag-a' },
          { source: 'ag-marvin', target: 'ag-b' },
          { source: 'ag-a', target: 'ag-b' },
          { source: 'ag-b', target: 'ag-marvin' },
        ],
      },
    })
    const layout = computeFlowLayout(snapshot)
    const back = layout.edges.find((e) => e.source === 'agent:ag-b' && e.target === 'agent:ag-marvin')
    expect(back?.dashed).toBe(true)
  })
})
