import { describe, expect, it } from 'vitest'
import { computeFlowLayout, pairKey, reversePath } from './flowLayout'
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
        channels: [{ id: 'cli', label: 'CLI', count: 1, agent_ids: ['ag-marvin'], active_agents: 0, open: false, is_group: false }],
        edges: agents.slice(1).map((agent) => ({ source: 'ag-marvin', target: agent.id })),
      },
    })
    const layout = computeFlowLayout(snapshot, 5)
    const agentColumns = new Set(layout.nodes.filter((n) => n.kind === 'agent').map((n) => n.column))
    expect(agentColumns.size).toBeGreaterThanOrEqual(3)
    const xs = new Set(layout.nodes.filter((n) => n.kind === 'agent').map((n) => n.x))
    expect(xs.size).toBe(agentColumns.size)
  })

  it('collapses reciprocal agent links into one bi-directional edge', () => {
    const snapshot = makeSnapshot({
      agents: [
        makeAgent(),
        makeAgent({ id: 'ag-a', label: 'A', primary: false }),
        makeAgent({ id: 'ag-b', label: 'B', primary: false }),
      ],
      topology: {
        channels: [{ id: 'cli', label: 'CLI', count: 1, agent_ids: ['ag-marvin'], active_agents: 0, open: false, is_group: false }],
        edges: [
          { source: 'ag-marvin', target: 'ag-a' },
          { source: 'ag-marvin', target: 'ag-b' },
          { source: 'ag-a', target: 'ag-b' },
          { source: 'ag-b', target: 'ag-marvin' },
        ],
      },
    })
    const layout = computeFlowLayout(snapshot)
    const pair = layout.edges.filter(
      (e) => pairKey(e.source, e.target) === pairKey('agent:ag-marvin', 'agent:ag-b'),
    )
    // marvin<->b is one connection, drawn left-to-right, not a forward/back pair.
    expect(pair).toHaveLength(1)
    expect(pair[0].source).toBe('agent:ag-marvin')
    expect(pair[0].target).toBe('agent:ag-b')
    expect(pair[0].route).toBe('forward')
    const forwardPts = points(pair[0].path)
    const reversePts = points(pair[0].reversePath)
    expect(reversePts[0][0]).toBeCloseTo(forwardPts[forwardPts.length - 1][0], 1)
    expect(reversePts[reversePts.length - 1][0]).toBeCloseTo(forwardPts[0][0], 1)
    // Same-column siblings still get a single edge, routed around the outer lane.
    const siblings = layout.edges.filter(
      (e) => pairKey(e.source, e.target) === pairKey('agent:ag-a', 'agent:ag-b'),
    )
    expect(siblings).toHaveLength(1)
    expect(siblings[0].route).toBe('back')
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
      if (edge.route === 'back') {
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

  it('routes a stacked same-column link directly between facing ports', () => {
    const snapshot = makeSnapshot({
      agents: [
        makeAgent(),
        makeAgent({ id: 'ag-up', label: 'Up', primary: false, activity_count: 3 }),
        makeAgent({ id: 'ag-down', label: 'Down', primary: false, activity_count: 2 }),
      ],
      topology: {
        channels: [{ id: 'cli', label: 'CLI', count: 1, agent_ids: ['ag-marvin'], active_agents: 0 }],
        edges: [
          { source: 'ag-marvin', target: 'ag-up' },
          { source: 'ag-marvin', target: 'ag-down' },
          { source: 'ag-up', target: 'ag-down' },
        ],
      },
    })
    const layout = computeFlowLayout(snapshot)
    const up = layout.nodes.find((n) => n.id === 'agent:ag-up')!
    const down = layout.nodes.find((n) => n.id === 'agent:ag-down')!
    expect(up.column).toBe(down.column)
    const link = layout.edges.find(
      (e) => pairKey(e.source, e.target) === pairKey('agent:ag-up', 'agent:ag-down'),
    )!
    expect(link.route).toBe('back')
    // One curve, no elbows: a single cubic that stays in the gutter beside the column.
    expect(link.path.match(/[CLQ]/g)).toHaveLength(1)
    const pts = points(link.path)
    const [sx, sy] = pts[0]
    const [tx, ty] = pts[pts.length - 1]
    expect(Math.abs(sx - down.x)).toBeLessThan(0.2)
    expect(Math.abs(tx - up.x)).toBeLessThan(0.2)
    // Ports face each other: the lower card attaches near its top, the upper card near its bottom.
    expect(sy).toBeGreaterThan(ty)
    expect(sy).toBeLessThan(down.y + down.height / 2)
    expect(ty).toBeGreaterThan(up.y + up.height / 2)
    for (const [x] of pts) expect(x).toBeLessThanOrEqual(down.x)
  })

  it('loops a same-column link around the outer lane when another card sits between', () => {
    const snapshot = makeSnapshot({
      agents: [
        makeAgent(),
        makeAgent({ id: 'ag-a', label: 'A', primary: false, activity_count: 3 }),
        makeAgent({ id: 'ag-b', label: 'B', primary: false, activity_count: 2 }),
        makeAgent({ id: 'ag-c', label: 'C', primary: false, activity_count: 1 }),
      ],
      topology: {
        channels: [{ id: 'cli', label: 'CLI', count: 1, agent_ids: ['ag-marvin'], active_agents: 0 }],
        edges: [
          { source: 'ag-marvin', target: 'ag-a' },
          { source: 'ag-marvin', target: 'ag-b' },
          { source: 'ag-marvin', target: 'ag-c' },
          { source: 'ag-a', target: 'ag-c' },
        ],
      },
    })
    const layout = computeFlowLayout(snapshot)
    const link = layout.edges.find((e) => pairKey(e.source, e.target) === pairKey('agent:ag-a', 'agent:ag-c'))!
    expect(link.route).toBe('back')
    // Detour: leaves the card, runs up to an outer lane and comes back (elbows, not one curve).
    expect(link.path.match(/[LQ]/g)?.length ?? 0).toBeGreaterThan(2)
  })

  it('draws a reciprocal link once, with a reverse path for the other direction', () => {
    const snapshot = makeSnapshot({
      agents: [
        makeAgent(),
        makeAgent({ id: 'ag-child', label: 'Child', primary: false }),
      ],
      topology: {
        channels: [{ id: 'cli', label: 'CLI', count: 1, agent_ids: ['ag-marvin'], active_agents: 0, open: false, is_group: false }],
        edges: [
          { source: 'ag-marvin', target: 'ag-child' },
          { source: 'ag-child', target: 'ag-marvin' },
        ],
      },
    })
    const layout = computeFlowLayout(snapshot)
    const links = layout.edges.filter(
      (e) => pairKey(e.source, e.target) === pairKey('agent:ag-marvin', 'agent:ag-child'),
    )
    expect(links).toHaveLength(1)
    const link = links[0]
    expect(link.route).toBe('forward')
    const marvin = layout.nodes.find((n) => n.id === 'agent:ag-marvin')!
    const child = layout.nodes.find((n) => n.id === 'agent:ag-child')!
    const forwardPts = points(link.path)
    const reversePts = points(link.reversePath)
    // Forward: marvin's right edge -> child's left edge. Reverse: the opposite.
    expect(forwardPts[0][0]).toBeCloseTo(marvin.x + marvin.width, 1)
    expect(forwardPts[forwardPts.length - 1][0]).toBeCloseTo(child.x, 1)
    expect(reversePts[0][0]).toBeCloseTo(child.x, 1)
    expect(reversePts[reversePts.length - 1][0]).toBeCloseTo(marvin.x + marvin.width, 1)
  })

  it('routes a multi-column reciprocal link forward through a free lane, not through boxes', () => {
    const snapshot = makeSnapshot({
      agents: [
        makeAgent(),
        makeAgent({ id: 'ag-a', label: 'A', primary: false }),
        makeAgent({ id: 'ag-b', label: 'B', primary: false, activity_count: 1 }),
      ],
      topology: {
        channels: [{ id: 'cli', label: 'CLI', count: 1, agent_ids: ['ag-marvin'], active_agents: 0, open: false, is_group: false }],
        edges: [
          { source: 'ag-marvin', target: 'ag-a' },
          { source: 'ag-a', target: 'ag-b' },
          { source: 'ag-b', target: 'ag-marvin' },
        ],
      },
    })
    const layout = computeFlowLayout(snapshot)
    const links = layout.edges.filter(
      (e) => pairKey(e.source, e.target) === pairKey('agent:ag-b', 'agent:ag-marvin'),
    )
    expect(links).toHaveLength(1)
    const link = links[0]
    expect(link.source).toBe('agent:ag-marvin')
    expect(link.route).toBe('forward')
    const pts = points(link.path)
    const marvin = layout.nodes.find((n) => n.id === 'agent:ag-marvin')!
    expect(pts[pts.length - 1][0]).toBeCloseTo(layout.nodes.find((n) => n.id === 'agent:ag-b')!.x, 1)
    expect(pts[0][0]).toBeCloseTo(marvin.x + marvin.width, 1)
    for (const [x, y] of pts.slice(1, -1)) {
      for (const node of layout.nodes) {
        const insideX = x > node.x + 1 && x < node.x + node.width - 1
        const insideY = y > node.y + 1 && y < node.y + node.height - 1
        expect(insideX && insideY, `point ${x},${y} inside ${node.id}`).toBe(false)
      }
    }
  })
})

describe('reversePath', () => {
  it('reverses polylines, quadratics and cubics from end back to start', () => {
    expect(reversePath('M 10 20 L 40 20 Q 50 20 50 30 L 50 80')).toBe(
      'M 50 80 L 50 30 Q 50 20 40 20 L 10 20',
    )
    expect(reversePath('M 0 0 C 10 0 20 10 30 10')).toBe('M 30 10 C 20 10 10 0 0 0')
    expect(reversePath('M 5 5 L 9 5')).toBe('M 9 5 L 5 5')
  })

  it('round-trips back to the original path', () => {
    const path = 'M 10 20 L 40 20 Q 50 20 50 30 L 50 80'
    expect(reversePath(reversePath(path))).toBe(path)
  })

  it('accepts comma-separated cubic route data', () => {
    // router cubic output uses "x y, x y, x y"
    expect(reversePath('M 458 393.7 C 487 393.7, 487 157.3, 516 157.3')).toBe(
      'M 516 157.3 C 487 157.3 487 393.7 458 393.7',
    )
    expect(reversePath(reversePath('M 458 393.7 C 487 393.7, 487 157.3, 516 157.3'))).toBe(
      'M 458 393.7 C 487 393.7 487 157.3 516 157.3',
    )
  })

  it('produces finite coordinates for every routed edge', () => {
    const snapshot = makeSnapshot({
      agents: [
        makeAgent(),
        makeAgent({ id: 'ag-a', label: 'A', primary: false }),
        makeAgent({ id: 'ag-b', label: 'B', primary: false, activity_count: 3 }),
        makeAgent({ id: 'ag-c', label: 'C', primary: false, activity_count: 1 }),
      ],
      topology: {
        channels: [{ id: 'cli', label: 'CLI', count: 1, agent_ids: ['ag-marvin'], active_agents: 0 }],
        edges: [
          { source: 'ag-marvin', target: 'ag-a' },
          { source: 'ag-marvin', target: 'ag-b' },
          { source: 'ag-marvin', target: 'ag-c' },
          { source: 'ag-a', target: 'ag-b' },
          { source: 'ag-b', target: 'ag-a' },
          { source: 'ag-b', target: 'ag-c' },
        ],
      },
    })
    const layout = computeFlowLayout(snapshot)
    expect(layout.edges.length).toBeGreaterThan(0)
    for (const edge of layout.edges) {
      expect(edge.path, edge.id).not.toMatch(/NaN/)
      expect(edge.reversePath, edge.id).not.toMatch(/NaN/)
      expect(edge.reversePath.startsWith('M '), edge.id).toBe(true)
    }
  })
})

function centre(node: { y: number; height: number }): number {
  return node.y + node.height / 2
}

function expectNoOverlap(layout: ReturnType<typeof computeFlowLayout>): void {
  for (let i = 0; i < layout.nodes.length; i++) {
    for (let j = i + 1; j < layout.nodes.length; j++) {
      const a = layout.nodes[i]
      const b = layout.nodes[j]
      const overlapX = a.x < b.x + b.width && b.x < a.x + a.width
      const overlapY = a.y < b.y + b.height && b.y < a.y + a.height
      expect(overlapX && overlapY, `${a.id} overlaps ${b.id}`).toBe(false)
    }
  }
}

describe('dynamic agent placement', () => {
  it('puts a child directly right of its head agent even when the parent layer overflows', () => {
    const peers = Array.from({ length: 10 }, (_, index) =>
      makeAgent({
        id: `ag-peer-${index}`,
        label: `Peer ${index}`,
        primary: false,
        activity_count: 50 - index,
      }),
    )
    const head = makeAgent({ id: 'ag-vibe', label: 'Vibe', primary: false, activity_count: 100 })
    const child = makeAgent({ id: 'ag-fe', label: 'Frontend', primary: false, activity_count: 5 })
    const snapshot = makeSnapshot({
      agents: [makeAgent(), head, ...peers, child],
      topology: {
        channels: [{ id: 'cli', label: 'CLI', count: 1, agent_ids: ['ag-marvin'], active_agents: 0, open: false, is_group: false }],
        edges: [
          { source: 'ag-marvin', target: 'ag-vibe' },
          ...peers.map((peer) => ({ source: 'ag-marvin', target: peer.id })),
          { source: 'ag-vibe', target: 'ag-fe' },
        ],
      },
    })
    const layout = computeFlowLayout(snapshot)
    const node = (id: string) => layout.nodes.find((n) => n.id === `agent:${id}`)!
    const headNode = node('ag-vibe')
    const childNode = node('ag-fe')
    // 11 direct children overflow into a second column, but the grandchild still
    // sits directly right of its own head agent instead of past the overflow.
    expect(childNode.column).toBe(headNode.column + 1)
    expect(Math.abs(centre(childNode) - centre(headNode))).toBeLessThan(1)
    // The stacked agent column keeps a clear vertical gap between cards.
    const stacked = layout.nodes
      .filter((n) => n.kind === 'agent' && n.column === headNode.column)
      .sort((a, b) => a.y - b.y)
    expect(stacked).toHaveLength(8)
    for (let index = 1; index < stacked.length; index++) {
      const gap = stacked[index].y - (stacked[index - 1].y + stacked[index - 1].height)
      expect(gap).toBeGreaterThanOrEqual(20)
    }
    expectNoOverlap(layout)
  })

  it('centres sibling children vertically around their head agent', () => {
    const snapshot = makeSnapshot({
      agents: [
        makeAgent(),
        makeAgent({ id: 'ag-trip', label: 'Trip Control', primary: false }),
        makeAgent({ id: 'ag-lg', label: 'Local Guide', primary: false, activity_count: 2 }),
        makeAgent({ id: 'ag-rs', label: 'Route Scout', primary: false, activity_count: 1 }),
      ],
      topology: {
        channels: [{ id: 'cli', label: 'CLI', count: 1, agent_ids: ['ag-marvin'], active_agents: 0, open: false, is_group: false }],
        edges: [
          { source: 'ag-marvin', target: 'ag-trip' },
          { source: 'ag-trip', target: 'ag-lg' },
          { source: 'ag-trip', target: 'ag-rs' },
        ],
      },
    })
    const layout = computeFlowLayout(snapshot)
    const node = (id: string) => layout.nodes.find((n) => n.id === `agent:${id}`)!
    const trip = node('ag-trip')
    const lg = node('ag-lg')
    const rs = node('ag-rs')
    expect(lg.column).toBe(trip.column + 1)
    expect(rs.column).toBe(trip.column + 1)
    const siblings = [lg, rs].sort((a, b) => centre(a) - centre(b))
    expect(centre(siblings[0])).toBeLessThan(centre(trip))
    expect(centre(siblings[1])).toBeGreaterThan(centre(trip))
    expect(Math.abs(centre(siblings[0]) + centre(siblings[1]) - centre(trip) * 2)).toBeLessThan(0.5)
    expectNoOverlap(layout)
  })

  it('uses the nearest free column when the adjacent column is full', () => {
    const peers = Array.from({ length: 15 }, (_, index) =>
      makeAgent({ id: `ag-peer-${index}`, label: `Peer ${index}`, primary: false, activity_count: 40 - index }),
    )
    const head = makeAgent({ id: 'ag-head', label: 'Head', primary: false, activity_count: 100 })
    const child = makeAgent({ id: 'ag-child', label: 'Child', primary: false, activity_count: 5 })
    const snapshot = makeSnapshot({
      agents: [makeAgent(), head, ...peers, child],
      topology: {
        channels: [{ id: 'cli', label: 'CLI', count: 1, agent_ids: ['ag-marvin'], active_agents: 0, open: false, is_group: false }],
        edges: [
          { source: 'ag-marvin', target: 'ag-head' },
          ...peers.map((peer) => ({ source: 'ag-marvin', target: peer.id })),
          { source: 'ag-head', target: 'ag-child' },
        ],
      },
    })
    const layout = computeFlowLayout(snapshot)
    const node = (id: string) => layout.nodes.find((n) => n.id === `agent:${id}`)!
    const headNode = node('ag-head')
    const childNode = node('ag-child')
    // 16 depth-1 children fill two columns; the child still takes the nearest free
    // column to the right of its head rather than a same/earlier column.
    expect(childNode.column).toBeGreaterThan(headNode.column)
    expect(childNode.column).toBe(headNode.column + 2)
    const edge = layout.edges.find((e) => e.source === 'agent:ag-head' && e.target === 'agent:ag-child')
    expect(edge?.route).toBe('forward')
    expectNoOverlap(layout)
  })

  it('keeps a tall sibling group inside the canvas band without overlap', () => {
    const peers = Array.from({ length: 7 }, (_, index) =>
      makeAgent({ id: `ag-peer-${index}`, label: `Peer ${index}`, primary: false, activity_count: 40 - index }),
    )
    const head = makeAgent({ id: 'ag-head', label: 'Head', primary: false, activity_count: 100 })
    const children = Array.from({ length: 5 }, (_, index) =>
      makeAgent({ id: `ag-child-${index}`, label: `Child ${index}`, primary: false, activity_count: 5 - index }),
    )
    const snapshot = makeSnapshot({
      agents: [makeAgent(), head, ...peers, ...children],
      topology: {
        channels: [{ id: 'cli', label: 'CLI', count: 1, agent_ids: ['ag-marvin'], active_agents: 0, open: false, is_group: false }],
        edges: [
          { source: 'ag-marvin', target: 'ag-head' },
          ...peers.map((peer) => ({ source: 'ag-marvin', target: peer.id })),
          ...children.map((child) => ({ source: 'ag-head', target: child.id })),
        ],
      },
    })
    const layout = computeFlowLayout(snapshot)
    const childNodes = layout.nodes
      .filter((n) => n.id.startsWith('agent:ag-child-'))
      .sort((a, b) => a.y - b.y)
    expect(childNodes).toHaveLength(5)
    expectNoOverlap(layout)
    for (const node of layout.nodes) {
      expect(node.y).toBeGreaterThanOrEqual(32)
      expect(node.y + node.height).toBeLessThanOrEqual(layout.height - 32)
    }
    for (let index = 1; index < childNodes.length; index++) {
      const gap = childNodes[index].y - (childNodes[index - 1].y + childNodes[index - 1].height)
      expect(gap).toBeGreaterThanOrEqual(20)
    }
  })
})
