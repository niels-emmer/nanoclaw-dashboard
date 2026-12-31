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
const PAD = 16
const MAX_ROWS = 8

interface ColumnSpec {
  width: number
  items: FlowNode[]
}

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
  const nodeColumn = new Map<string, number>()
  columns.forEach((col, index) => {
    const isChannelCol = col.items[0]?.kind === 'channel'
    const gap = isChannelCol ? 10 : ROW_GAP
    const height = columnHeights[index]
    let y = PAD + (innerHeight - height) / 2
    for (const item of col.items) {
      item.x = cursorX
      item.y = y
      item.column = index
      nodeColumn.set(item.id, index)
      y += item.height + gap
    }
    cursorX += col.width + COL_GAP
  })
  const nodes = columns.flatMap((c) => c.items)
  const nodeIds = new Set(nodes.map((n) => n.id))

  const edges: FlowEdge[] = []
  const edgeSeen = new Set<string>()
  const pushEdge = (source: string, target: string) => {
    if (!nodeIds.has(source) || !nodeIds.has(target)) return
    const key = `${source}->${target}`
    if (edgeSeen.has(key)) return
    edgeSeen.add(key)
    const sourceCol = nodeColumn.get(source) ?? 0
    const targetCol = nodeColumn.get(target) ?? 0
    edges.push({ id: key, source, target, dashed: targetCol <= sourceCol })
  }
  for (const channel of channelNodes) {
    for (const agentId of channel.agentIds) {
      pushEdge(`channel:${channel.channelId}`, `agent:${agentId}`)
    }
  }
  for (const edge of snapshot.topology.edges) {
    pushEdge(`agent:${edge.source}`, `agent:${edge.target}`)
  }

  const width = Math.max(1, cursorX - COL_GAP + PAD)
  const height = innerHeight + PAD * 2
  return { nodes, edges, width, height, unlinked }
}

export function chunk<T>(items: T[], size: number): T[][] {
  const result: T[][] = []
  for (let i = 0; i < items.length; i += size) {
    result.push(items.slice(i, i + size))
  }
  return result
}

export function edgePath(edge: FlowEdge, nodeMap: Map<string, FlowNode>): string {
  const source = nodeMap.get(edge.source)
  const target = nodeMap.get(edge.target)
  if (!source || !target) return ''
  const sx = source.x + source.width
  const sy = source.y + source.height / 2
  const tx = target.x
  const ty = target.y + target.height / 2
  const dx = Math.max(28, (tx - sx) / 2)
  if (tx >= sx) {
    return `M ${sx} ${sy} C ${sx + dx} ${sy}, ${tx - dx} ${ty}, ${tx} ${ty}`
  }
  // Back edge: route around with a wider loop.
  return `M ${sx} ${sy} C ${sx + 70} ${sy}, ${tx - 70} ${ty}, ${tx} ${ty}`
}
