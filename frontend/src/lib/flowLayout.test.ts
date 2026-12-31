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

function points(path: string): Array<[number, number]> {
  const nums = path.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? []
  const result: Array<[number, number]> = []
  for (let i = 0; i + 1 < nums.length; i += 2) result.push([nums[i], nums[i + 1]])
  return result
}

describe('edge routing geometry', () => {
  it('routes edges through gaps and never through node interiors', () => {
    const snapshot = makeSnapshot({
      agents: [
        makeAgent(),
        makeAgent({ id: 'ag-a', label: 'A', primary: false }),
        makeAgent({ id: 'ag-b', label: 'B', primary: false }),
        makeAgent({ id: 'ag-c', label: 'C', primary: false }),
      ],
      topology: {
        channels: [
          { id: 'whatsapp', label: 'WhatsApp', count: 2, agent_ids: ['ag-marvin'], active_agents: 1 },
          { id: 'matrix', label: 'Matrix', count: 1, agent_ids: ['ag-marvin'], active_agents: 0 },
        ],
        edges: [
          { source: 'ag-marvin', target: 'ag-a' },
          { source: 'ag-marvin', target: 'ag-b' },
          { source: 'ag-marvin', target: 'ag-c' },
          { source: 'ag-a', target: 'ag-c' },
          { source: 'ag-b', target: 'ag-marvin' },
          { source: 'ag-c', target: 'ag-marvin' },
          { source: 'ag-a', target: 'ag-b' },
        ],
      },
    })
    const layout = computeFlowLayout(snapshot)
    const nodeById = new Map(layout.nodes.map((n) => [n.id, n]))
    expect(layout.edges.length).toBeGreaterThan(0)
    for (const edge of layout.edges) {
      expect(edge.path.startsWith('M ')).toBe(true)
      const pts = points(edge.path)
      expect(pts.length).toBeGreaterThanOrEqual(2)
      const source = nodeById.get(edge.source)!
      const target = nodeById.get(edge.target)!
      const first = pts[0]
      const last = pts[pts.length - 1]
      if (edge.dashed) {
        expect(Math.abs(first[0] - source.x)).toBeLessThan(0.2)
        const expectedTargetX = source.column === target.column ? target.x : target.x + target.width
        expect(Math.abs(last[0] - expectedTargetX)).toBeLessThan(0.2)
      } else {
        expect(Math.abs(first[0] - (source.x + source.width))).toBeLessThan(0.2)
        expect(Math.abs(last[0] - target.x)).toBeLessThan(0.2)
      }
      const inner = pts.slice(1, -1)
      for (const [x, y] of inner) {
        for (const node of layout.nodes) {
          const insideX = x > node.x + 1 && x < node.x + node.width - 1
          const insideY = y > node.y + 1 && y < node.y + node.height - 1
          expect(insideX && insideY, `${edge.id} point ${x},${y} inside ${node.id}`).toBe(false)
        }
      }
    }
  })

  it('gives dotted back edges a back-side entry and outer-lane detour', () => {
    const snapshot = makeSnapshot({
      agents: [
        makeAgent(),
        makeAgent({ id: 'ag-child', label: 'Child', primary: false }),
      ],
      topology: {
        channels: [{ id: 'cli', label: 'CLI', count: 1, agent_ids: ['ag-marvin'], active_agents: 0 }],
        edges: [
          { source: 'ag-marvin', target: 'ag-child' },
          { source: 'ag-child', target: 'ag-marvin' },
        ],
      },
    })
    const layout = computeFlowLayout(snapshot)
    const forward = layout.edges.find((e) => e.source === 'agent:ag-marvin' && e.target === 'agent:ag-child')!
    const back = layout.edges.find((e) => e.source === 'agent:ag-child' && e.target === 'agent:ag-marvin')!
    expect(forward.dashed).toBe(false)
    expect(back.dashed).toBe(true)
    expect(back.path).not.toEqual(forward.path)
    const backPts = points(back.path)
    const marvin = layout.nodes.find((n) => n.id === 'agent:ag-marvin')!
    const child = layout.nodes.find((n) => n.id === 'agent:ag-child')!
    // Adjacent back edge exits the source's left side and enters the target's right side,
    // staying inside the empty gutter between the two boxes.
    expect(backPts[0][0]).toBeCloseTo(child.x, 1)
    expect(backPts[backPts.length - 1][0]).toBeCloseTo(marvin.x + marvin.width, 1)
    for (const [x] of backPts) {
      expect(x).toBeGreaterThanOrEqual(marvin.x + marvin.width - 0.2)
      expect(x).toBeLessThanOrEqual(child.x + 0.2)
    }
    expect(back.path).not.toMatch(/^M .* C .* C /)
  })

  it('routes multi-column back edges through a free lane rather than through boxes', () => {
    const snapshot = makeSnapshot({
      agents: [
        makeAgent(),
        makeAgent({ id: 'ag-a', label: 'A', primary: false }),
        makeAgent({ id: 'ag-b', label: 'B', primary: false, activity_count: 1 }),
      ],
      topology: {
        channels: [{ id: 'cli', label: 'CLI', count: 1, agent_ids: ['ag-marvin'], active_agents: 0 }],
        edges: [
          { source: 'ag-marvin', target: 'ag-a' },
          { source: 'ag-a', target: 'ag-b' },
          { source: 'ag-b', target: 'ag-marvin' },
        ],
      },
    })
    const layout = computeFlowLayout(snapshot)
    const back = layout.edges.find((e) => e.source === 'agent:ag-b' && e.target === 'agent:ag-marvin')!
    expect(back.dashed).toBe(true)
    const pts = points(back.path)
    const marvin = layout.nodes.find((n) => n.id === 'agent:ag-marvin')!
    expect(pts[pts.length - 1][0]).toBeCloseTo(marvin.x + marvin.width, 1)
    for (const [x, y] of pts.slice(1, -1)) {
      for (const node of layout.nodes) {
        const insideX = x > node.x + 1 && x < node.x + node.width - 1
        const insideY = y > node.y + 1 && y < node.y + node.height - 1
        expect(insideX && insideY, `back point ${x},${y} inside ${node.id}`).toBe(false)
      }
    }
  })
})
