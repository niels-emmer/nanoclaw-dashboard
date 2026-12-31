import type { AgentSnapshot, DashboardSnapshot } from './types'

export interface FlowNode {
  id: string
  kind: 'channel' | 'agent'
  x: number
  y: number
  width: number
  height: number
  column: number
  agentId?: string
  channelId?: string
}

export interface FlowEdge {
  id: string
  source: string
  target: string
  dashed: boolean
  path: string
}

export interface FlowLayout {
  nodes: FlowNode[]
  edges: FlowEdge[]
  width: number
  height: number
  unlinked: AgentSnapshot[]
}

const CHANNEL_W = 164
const CHANNEL_H = 46
const AGENT_W = 204
const AGENT_H = 76
const COL_GAP = 58
const ROW_GAP = 12
const PAD = 32
const MAX_ROWS = 8
const NODE_PAD = 4
const CORNER_RADIUS = 10

interface ColumnSpec {
  width: number
  items: FlowNode[]
}

type EdgeSide = 'left' | 'right'

interface EdgeSpec {
  id: string
  source: string
  target: string
  dashed: boolean
  sourceNode: FlowNode
  targetNode: FlowNode
  sourceSide: EdgeSide
  targetSide: EdgeSide
  sourcePortY?: number
  targetPortY?: number
}

type Point = [number, number]

export function computeFlowLayout(snapshot: DashboardSnapshot, maxRows = MAX_ROWS): FlowLayout {
  const agents = snapshot.agents
  const agentById = new Map(agents.map((a) => [a.id, a]))
  const channelNodes = snapshot.topology.channels.map((c) => ({
    channelId: c.id,
    agentIds: c.agent_ids.filter((id) => agentById.has(id)),
  }))

  const wired = new Set<string>()
  for (const channel of channelNodes) {
    for (const agentId of channel.agentIds) wired.add(agentId)
  }

  const adjacency = new Map<string, Set<string>>()
  const addAdj = (a: string, b: string) => {
    if (!agentById.has(a) || !agentById.has(b) || a === b) return
    if (!adjacency.has(a)) adjacency.set(a, new Set())
    if (!adjacency.has(b)) adjacency.set(b, new Set())
    adjacency.get(a)!.add(b)
    adjacency.get(b)!.add(a)
  }
  for (const edge of snapshot.topology.edges) addAdj(edge.source, edge.target)

  let primaries = agents.filter((a) => a.primary || wired.has(a.id)).map((a) => a.id)
  if (primaries.length === 0 && agents.length > 0) {
    const best = [...agents].sort(
      (a, b) => (adjacency.get(b.id)?.size ?? 0) - (adjacency.get(a.id)?.size ?? 0),
    )[0]
    primaries = [best.id]
  }

  const depth = new Map<string, number>()
  const queue: string[] = []
  for (const id of primaries) {
    depth.set(id, 0)
    queue.push(id)
  }
  while (queue.length > 0) {
    const current = queue.shift()!
    const currentDepth = depth.get(current)!
    for (const neighbour of adjacency.get(current) ?? []) {
      if (!depth.has(neighbour)) {
        depth.set(neighbour, currentDepth + 1)
        queue.push(neighbour)
      }
    }
  }

  const unlinked = agents.filter((a) => !depth.has(a.id))
  const layers = new Map<number, string[]>()
  for (const agent of agents) {
    const d = depth.get(agent.id)
    if (d == null) continue
    if (!layers.has(d)) layers.set(d, [])
    layers.get(d)!.push(agent.id)
  }
  for (const ids of layers.values()) {
    ids.sort((a, b) => {
      const aa = agentById.get(a)!
      const bb = agentById.get(b)!
      return Number(bb.activity_count) - Number(aa.activity_count) || aa.label.localeCompare(bb.label)
    })
  }

  const columns: ColumnSpec[] = []
  const splitIntoColumns = (
    ids: string[],
    makeNode: (id: string, column: number) => FlowNode,
    width: number,
  ) => {
    if (ids.length === 0) return
    const chunks = chunk(ids, maxRows)
    const firstColumn = columns.length
    chunks.forEach((items, index) => {
      columns.push({ width, items: items.map((id) => makeNode(id, firstColumn + index)) })
    })
  }

  splitIntoColumns(
    channelNodes.map((c) => c.channelId),
    (id) => ({
      id: `channel:${id}`,
      kind: 'channel',
      x: 0,
      y: 0,
      width: CHANNEL_W,
      height: CHANNEL_H,
      column: 0,
      channelId: id,
    }),
    CHANNEL_W,
  )
  const depths = [...layers.keys()].sort((a, b) => a - b)
  for (const d of depths) {
    const ids = layers.get(d) ?? []
    splitIntoColumns(
      ids,
      (id) => ({
        id: `agent:${id}`,
        kind: 'agent',
        x: 0,
        y: 0,
        width: AGENT_W,
        height: AGENT_H,
        column: 0,
        agentId: id,
      }),
      AGENT_W,
    )
  }

  // Column heights and vertical centering
  const columnHeights = columns.map((col) => {
    const itemHeight = col.items[0]?.height ?? 0
    const gap = col.items[0]?.kind === 'channel' ? 10 : ROW_GAP
    return col.items.length * itemHeight + Math.max(0, col.items.length - 1) * gap
  })
  const innerHeight = Math.max(1, ...columnHeights)
  let cursorX = PAD
  columns.forEach((col, index) => {
    const isChannelCol = col.items[0]?.kind === 'channel'
    const gap = isChannelCol ? 10 : ROW_GAP
    const height = columnHeights[index]
    let y = PAD + (innerHeight - height) / 2
    for (const item of col.items) {
      item.x = cursorX
      item.y = y
      item.column = index
      y += item.height + gap
    }
    cursorX += col.width + COL_GAP
  })
  const nodes = columns.flatMap((c) => c.items)
  const nodeIds = new Map(nodes.map((n) => [n.id, n]))
  const width = Math.max(1, cursorX - COL_GAP + PAD)
  const height = innerHeight + PAD * 2

  // Build edge specs from topology (channel -> agent, agent -> agent)
  const specs: EdgeSpec[] = []
  const edgeSeen = new Set<string>()
  const pushSpec = (source: string, target: string) => {
    const sourceNode = nodeIds.get(source)
    const targetNode = nodeIds.get(target)
    if (!sourceNode || !targetNode) return
    const key = `${source}->${target}`
    if (edgeSeen.has(key)) return
    edgeSeen.add(key)
    const forward = targetNode.column > sourceNode.column
    const sameColumn = targetNode.column === sourceNode.column
    specs.push({
      id: key,
      source,
      target,
      dashed: !forward,
      sourceNode,
      targetNode,
      sourceSide: forward ? 'right' : 'left',
      targetSide: forward ? 'left' : sameColumn ? 'left' : 'right',
    })
  }
  for (const channel of channelNodes) {
    for (const agentId of channel.agentIds) {
      pushSpec(`channel:${channel.channelId}`, `agent:${agentId}`)
    }
  }
  for (const edge of snapshot.topology.edges) {
    pushSpec(`agent:${edge.source}`, `agent:${edge.target}`)
  }

  assignPorts(specs)
  const geometry = new EdgeGeometry(columns, nodes, height)
  const edges: FlowEdge[] = specs.map((spec) => ({
    id: spec.id,
    source: spec.source,
    target: spec.target,
    dashed: spec.dashed,
    path: geometry.route(spec),
  }))

  return { nodes, edges, width, height, unlinked }
}

function assignPorts(specs: EdgeSpec[]): void {
  const endpoints = new Map<string, Array<{ spec: EdgeSpec; end: 'source' | 'target'; otherY: number }>>()
  const add = (spec: EdgeSpec, end: 'source' | 'target', node: FlowNode, side: EdgeSide, other: FlowNode) => {
    const key = `${node.id}:${side}`
    if (!endpoints.has(key)) endpoints.set(key, [])
    endpoints.get(key)!.push({ spec, end, otherY: other.y + other.height / 2 })
  }
  for (const spec of specs) {
    add(spec, 'source', spec.sourceNode, spec.sourceSide, spec.targetNode)
    add(spec, 'target', spec.targetNode, spec.targetSide, spec.sourceNode)
  }
  for (const [key, items] of endpoints) {
    const nodeId = key.slice(0, key.lastIndexOf(':'))
    const node = items[0].end === 'source' ? items[0].spec.sourceNode : items[0].spec.targetNode
    if (!node || node.id !== nodeId) continue
    items.sort((a, b) => a.otherY - b.otherY || a.spec.id.localeCompare(b.spec.id))
    const count = items.length
    items.forEach((item, index) => {
      const y = node.y + (node.height * (index + 1)) / (count + 1)
      if (item.end === 'source') item.spec.sourcePortY = y
      else item.spec.targetPortY = y
    })
  }
}

class EdgeGeometry {
  private readonly colNodes: FlowNode[][]
  private readonly colRight: number[]
  private readonly gutters: number[]
  private readonly topLane: number
  private readonly bottomLane: number

  private readonly height: number

  constructor(columns: ColumnSpec[], nodes: FlowNode[], height: number) {
    this.height = height
    this.colNodes = columns.map((_, column) => nodes.filter((n) => n.column === column))
    this.colRight = columns.map((_, column) => {
      const col = this.colNodes[column]
      return col.length > 0 ? Math.max(...col.map((n) => n.x + n.width)) : 0
    })
    this.gutters = []
    for (let c = 0; c < columns.length - 1; c++) {
      const left = Math.min(...this.colNodes[c + 1].map((n) => n.x))
      this.gutters.push((this.colRight[c] + left) / 2)
    }
    this.topLane = 10
    this.bottomLane = height - 10
  }

  route(spec: EdgeSpec): string {
    if (spec.dashed) return this.routeBack(spec)
    return this.routeForward(spec)
  }

  private routeForward(spec: EdgeSpec): string {
    const source = spec.sourceNode
    const target = spec.targetNode
    const sx = source.x + source.width
    const sy = spec.sourcePortY ?? source.y + source.height / 2
    const tx = target.x
    const ty = spec.targetPortY ?? target.y + target.height / 2

    if (target.column === source.column + 1) {
      const dx = Math.max(20, tx - sx)
      const handle = dx * 0.5
      return `M ${round(sx)} ${round(sy)} C ${round(sx + handle)} ${round(sy)}, ${round(tx - handle)} ${round(ty)}, ${round(tx)} ${round(ty)}`
    }

    const g1 = this.gutters[source.column]
    const g2 = this.gutters[target.column - 1]
    const desiredY = (sy + ty) / 2
    const laneY = this.findForwardLane(source.column + 1, target.column - 1, desiredY)
    return roundedPolyline(
      [
        [sx, sy],
        [g1, sy],
        [g1, laneY],
        [g2, laneY],
        [g2, ty],
        [tx, ty],
      ],
      CORNER_RADIUS,
    )
  }

  private findForwardLane(firstCol: number, lastCol: number, desiredY: number): number {
    const minY = this.topLane + 8
    const maxY = this.bottomLane - 8
    let intervals: Array<[number, number]> = [[minY, maxY]]
    for (let c = firstCol; c <= lastCol; c++) {
      const blocked = this.colNodes[c]
        .map((n) => [n.y - NODE_PAD, n.y + n.height + NODE_PAD] as [number, number])
        .sort((a, b) => a[0] - b[0])
      const next: Array<[number, number]> = []
      for (const [start, end] of intervals) {
        let cursor = start
        for (const [bStart, bEnd] of blocked) {
          if (bEnd <= cursor || bStart >= end) continue
          if (bStart > cursor) next.push([cursor, Math.min(bStart, end)])
          cursor = Math.max(cursor, bEnd)
        }
        if (cursor < end) next.push([cursor, end])
      }
      intervals = next
      if (intervals.length === 0) break
    }
    if (intervals.length === 0) {
      return desiredY > this.height / 2 ? this.bottomLane : this.topLane
    }
    let best = intervals[0][0]
    let bestDistance = Infinity
    for (const [start, end] of intervals) {
      const candidate = Math.min(Math.max(desiredY, start), end)
      const distance = Math.abs(candidate - desiredY)
      if (distance < bestDistance) {
        bestDistance = distance
        best = candidate
      }
    }
    return best
  }

  private routeBack(spec: EdgeSpec): string {
    const source = spec.sourceNode
    const target = spec.targetNode
    const sy = spec.sourcePortY ?? source.y + source.height / 2
    const ty = spec.targetPortY ?? target.y + target.height / 2

    if (source.column === target.column) {
      // Same-column edge: loop out to the left gutter and around the nearest outer lane.
      const sx = source.x
      const tx = target.x
      const baseLeft = source.x
      const gOut = baseLeft - 24
      const gIn = baseLeft - 12
      const topCost = Math.abs(sy - this.topLane) + Math.abs(ty - this.topLane)
      const bottomCost = Math.abs(this.bottomLane - sy) + Math.abs(this.bottomLane - ty)
      const laneY = topCost <= bottomCost ? this.topLane : this.bottomLane
      return roundedPolyline(
        [
          [sx, sy],
          [gOut, sy],
          [gOut, laneY],
          [gIn, laneY],
          [gIn, ty],
          [tx, ty],
        ],
        CORNER_RADIUS,
      )
    }

    // Back edge: leave from the source's left side and enter the target's right side,
    // so both endpoints face the empty inter-column gutters.
    const sx = source.x
    const tx = target.x + target.width
    if (target.column === source.column - 1) {
      // Adjacent columns share the gutter: a short dotted S-curve, fully visible.
      const midX = (sx + tx) / 2
      if (Math.abs(sy - ty) < 0.5) {
        return `M ${round(sx)} ${round(sy)} L ${round(tx)} ${round(ty)}`
      }
      return `M ${round(sx)} ${round(sy)} C ${round(midX)} ${round(sy)}, ${round(midX)} ${round(ty)}, ${round(tx)} ${round(ty)}`
    }

    const gOut = this.gutters[source.column - 1]
    const gIn = this.gutters[target.column]
    const desiredY = (sy + ty) / 2
    const laneY = this.findForwardLane(target.column + 1, source.column - 1, desiredY)
    return roundedPolyline(
      [
        [sx, sy],
        [gOut, sy],
        [gOut, laneY],
        [gIn, laneY],
        [gIn, ty],
        [tx, ty],
      ],
      CORNER_RADIUS,
    )
  }
}

function round(value: number): number {
  return Math.round(value * 10) / 10
}

function dedupePoints(points: Point[]): Point[] {
  const result: Point[] = []
  for (const point of points) {
    const last = result[result.length - 1]
    if (!last || Math.abs(last[0] - point[0]) > 0.01 || Math.abs(last[1] - point[1]) > 0.01) {
      result.push(point)
    }
  }
  if (result.length === 2) {
    const [a, b] = result
    if (Math.abs(a[0] - b[0]) < 0.01 || Math.abs(a[1] - b[1]) < 0.01) return result
  }
  return result
}

export function roundedPolyline(points: Point[], radius: number): string {
  const pts = dedupePoints(points)
  if (pts.length === 0) return ''
  if (pts.length < 3) {
    return pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${round(p[0])} ${round(p[1])}`).join(' ')
  }
  let d = `M ${round(pts[0][0])} ${round(pts[0][1])}`
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1]
    const current = pts[i]
    const next = pts[i + 1]
    const v1x = current[0] - prev[0]
    const v1y = current[1] - prev[1]
    const v2x = next[0] - current[0]
    const v2y = next[1] - current[1]
    const l1 = Math.hypot(v1x, v1y)
    const l2 = Math.hypot(v2x, v2y)
    if (l1 < 0.01 || l2 < 0.01) continue
    const cross = v1x * v2y - v1y * v2x
    if (Math.abs(cross) < 0.01 * l1 * l2) {
      d += ` L ${round(current[0])} ${round(current[1])}`
      continue
    }
    const r = Math.min(radius, l1 / 2, l2 / 2)
    const a: Point = [current[0] - (v1x / l1) * r, current[1] - (v1y / l1) * r]
    const b: Point = [current[0] + (v2x / l2) * r, current[1] + (v2y / l2) * r]
    d += ` L ${round(a[0])} ${round(a[1])} Q ${round(current[0])} ${round(current[1])} ${round(b[0])} ${round(b[1])}`
  }
  const last = pts[pts.length - 1]
  d += ` L ${round(last[0])} ${round(last[1])}`
  return d
}

export function chunk<T>(items: T[], size: number): T[][] {
  const result: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size))
  }
  return result
}
