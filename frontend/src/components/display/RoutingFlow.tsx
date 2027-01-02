import { useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Badge } from '@/components/ui/badge'
import { useElementSize } from '@/hooks/useElementSize'
import { useCompactViewport } from '@/hooks/useCompactViewport'
import { channelIcon, channelTone } from '@/lib/channels'
import { agentInitials, agentTone } from '@/lib/agentColors'
import { cn } from '@/lib/utils'
import { computeFlowLayout, pairKey, type FlowEdge, type FlowNode } from '@/lib/flowLayout'
import { formatDuration, formatPercent, formatShortModel } from '@/lib/format'
import type { ActivityEvent, AgentSnapshot, DashboardSnapshot } from '@/lib/types'

// In compact mode the flow is drawn at a legible fixed scale that pans.
const COMPACT_SCALE = 0.9

// A message dot takes 1 s to travel an edge, hovers 1 s at its destination, then
// fades out over 300 ms. An event older than that when its dot mounts is not
// animated (skew / replay guard), so a mounted dot is never cut short by age.
const DOT_TRAVEL_MS = 1000
const DOT_HOLD_MS = 1000
const DOT_FADE_MS = 300
const DOT_FADE_IN_MS = 150
const DOT_LIFETIME_MS = DOT_TRAVEL_MS + DOT_HOLD_MS + DOT_FADE_MS
// The WebSocket replays its buffered feed on connect; an event older than this
// when its dot mounts is backlog, not something happening now. Live events can
// lag a few seconds behind the watcher, so keep a generous margin.
const DOT_STALE_MS = DOT_LIFETIME_MS + 8000

interface FlowDotSpec {
  key: string
  from: string
  to: string
  path: string
  /** Event timestamp in ms since the epoch. */
  at: number
}

interface Props {
  snapshot: DashboardSnapshot
  activities: ActivityEvent[]
  selectedAgentId: string | null
  onAgentSelect: (agentId: string) => void
}

function stateDotClass(agent: AgentSnapshot): string {
  if (agent.state === 'error') return 'bg-destructive'
  if (agent.active) return 'bg-success'
  if (agent.state === 'spinning_up') return 'bg-warning'
  return 'bg-muted-foreground/35'
}

function workingLabel(agent: AgentSnapshot): string {
  if (agent.phase === 'tool' && agent.current_tool) {
    return `${agent.current_tool}${agent.tool_elapsed_ms != null ? ` ${formatDuration(agent.tool_elapsed_ms)}` : ''}`
  }
  if (agent.phase === 'responding') return 'Responding…'
  return 'Thinking…'
}

function legendDot(color: string, label: string) {
  return (
    <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs">
      <span className={cn('size-2 rounded-full', color)} />
      {label}
    </span>
  )
}

/**
 * One message travelling a connection: 1 s from source to destination, 1 s
 * hovering at the destination, then a 300 ms fade. The hidden guide path is
 * only there to sample positions along the routed curve.
 */
function MessageDot({ dot }: { dot: FlowDotSpec }) {
  const pathRef = useRef<SVGPathElement | null>(null)
  const circleRef = useRef<SVGCircleElement | null>(null)
  const [done, setDone] = useState(false)

  useEffect(() => {
    const path = pathRef.current
    const circle = circleRef.current
    if (!path || !circle) return
    if (Date.now() - dot.at > DOT_STALE_MS) {
      setDone(true)
      return
    }
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches ?? false
    const canSample = typeof path.getTotalLength === 'function' && typeof path.getPointAtLength === 'function'
    const total = canSample ? path.getTotalLength() : 0
    const start = performance.now()
    let frame = 0

    const draw = (elapsed: number) => {
      const travel = reduceMotion || !canSample ? 1 : Math.min(1, elapsed / DOT_TRAVEL_MS)
      if (canSample) {
        const point = path.getPointAtLength(total * (1 - (1 - travel) ** 2))
        circle.setAttribute('cx', point.x.toFixed(1))
        circle.setAttribute('cy', point.y.toFixed(1))
      }
      const hoverUntil = DOT_TRAVEL_MS + DOT_HOLD_MS
      const fadeIn = Math.min(1, elapsed / DOT_FADE_IN_MS)
      const fadeOut = elapsed <= hoverUntil ? 1 : Math.max(0, 1 - (elapsed - hoverUntil) / DOT_FADE_MS)
      circle.setAttribute('opacity', Math.min(fadeIn, fadeOut).toFixed(2))
    }

    const step = (time: number) => {
      const elapsed = time - start
      draw(elapsed)
      if (elapsed >= DOT_LIFETIME_MS) {
        setDone(true)
        return
      }
      frame = requestAnimationFrame(step)
    }

    draw(0)
    if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(step)
    return () => {
      if (typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame)
    }
  }, [dot.at])

  if (done) return null
  return (
    <g data-flow-dot={dot.key} data-dot-from={dot.from} data-dot-to={dot.to}>
      <path ref={pathRef} d={dot.path} fill="none" stroke="none" />
      <circle ref={circleRef} r={4} fill="var(--info)" stroke="var(--card)" strokeWidth={1.5} opacity={0} />
    </g>
  )
}

export function RoutingFlow({ snapshot, activities, selectedAgentId, onAgentSelect }: Props) {
  const layout = useMemo(() => computeFlowLayout(snapshot), [snapshot])
  const { ref, width, height } = useElementSize<HTMLDivElement>()
  const compact = useCompactViewport()
  const agentMap = useMemo(() => new Map(snapshot.agents.map((a) => [a.id, a])), [snapshot.agents])
  const channelMap = useMemo(() => new Map(snapshot.topology.channels.map((c) => [c.id, c])), [snapshot.topology.channels])

  const snapshotTime = Date.parse(snapshot.generated_at) || Date.now()
  const activeNodes = useMemo(() => {
    const nodes = new Set<string>()
    for (const event of activities) {
      const ts = Date.parse(event.timestamp)
      if (Number.isNaN(ts)) continue
      const age = snapshotTime - ts
      if (age < -2000 || age > 3000) continue
      if (event.source_node) nodes.add(event.source_node)
      if (event.target_node) nodes.add(event.target_node)
      if (!event.source_node && event.agent_id) nodes.add(`agent:${event.agent_id}`)
    }
    return nodes
  }, [activities, snapshotTime])

  // One travelling dot per message event, along the connection between its
  // source and target node, in the direction the message actually moved. Each
  // dot guards its own age at mount and removes itself when the animation ends.
  const dots = useMemo<FlowDotSpec[]>(() => {
    const edgeByPair = new Map<string, FlowEdge>()
    for (const edge of layout.edges) edgeByPair.set(pairKey(edge.source, edge.target), edge)
    const result: FlowDotSpec[] = []
    for (const event of activities) {
      const at = Date.parse(event.timestamp)
      if (Number.isNaN(at)) continue
      const from = event.source_node ?? (event.agent_id ? `agent:${event.agent_id}` : null)
      const to = event.target_node ?? null
      if (!from || !to) continue
      const edge = edgeByPair.get(pairKey(from, to))
      if (!edge) continue
      result.push({ key: event.id, from, to, path: from === edge.source ? edge.path : edge.reversePath, at })
    }
    return result
  }, [activities, layout.edges])

  const scale = compact
    ? COMPACT_SCALE
    : width > 0 && height > 0
      ? Math.max(0.35, Math.min(width / layout.width, height / layout.height, 1.12))
      : 1
  const scaledW = layout.width * scale
  const scaledH = layout.height * scale
  const offsetX = Math.max(0, (width - scaledW) / 2)
  const offsetY = compact ? 0 : Math.max(0, (height - scaledH) / 2)

  const renderNode = (node: FlowNode) => {
    if (node.kind === 'channel') {
      const channel = channelMap.get(node.channelId ?? '')
      if (!channel) return null
      const Icon = channelIcon(channel.id)
      const isRecent = activeNodes.has(node.id)
      return (
        <div
          key={node.id}
          className={cn(
            'bg-card absolute flex items-center gap-2 rounded-lg border px-2.5 shadow-xs',
            isRecent && 'border-info/70',
          )}
          style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
          title={`${channel.label} · ${channel.count} chat${channel.count === 1 ? '' : 's'}${channel.policy ? ` · sender policy: ${channel.policy}` : ''}`}
        >
          {isRecent && (
            <span aria-hidden className="border-info pointer-events-none absolute -inset-0.5 rounded-lg border-2 opacity-80 motion-safe:animate-pulse" />
          )}
          <span className={cn('grid size-6 shrink-0 place-items-center rounded-md', channelTone(channel.id))}>
            <Icon className="size-3.5" />
          </span>
          <span className="truncate text-sm font-medium">{channel.label}</span>
          {channel.open && (
            <span
              className="bg-warning size-2 shrink-0 rounded-full"
              aria-label="open to unknown senders"
              title="Open channel — unknown senders allowed"
            />
          )}
          <Badge variant="muted" className="ml-auto shrink-0 px-1.5 py-0 text-[11px]">
            {channel.count}
          </Badge>
          {channel.active_agents > 0 && <span className="bg-success size-2 shrink-0 rounded-full" aria-label="active" />}
        </div>
      )
    }
    const agent = agentMap.get(node.agentId ?? '')
    if (!agent) return null
    const isSelected = selectedAgentId === agent.id
    const isRecent = activeNodes.has(node.id) || activeNodes.has(`agent:${agent.id}`)
    const isActive = agent.active
    const pct = agent.context_percent
    const barColor = pct == null ? 'bg-info' : pct >= 95 ? 'bg-destructive' : pct >= 85 ? 'bg-warning' : 'bg-info'
    return (
      <button
        key={node.id}
        type="button"
        data-active={isActive ? 'true' : 'false'}
        data-phase={agent.phase ?? undefined}
        onClick={() => onAgentSelect(agent.id)}
        aria-label={`${agent.label}: ${isActive ? `working, ${workingLabel(agent)}` : agent.state}, context ${formatPercent(agent.context_percent)}`}
        className={cn(
          'bg-card focus-visible:ring-ring absolute flex flex-col justify-between rounded-lg border p-2.5 text-left transition-colors hover:border-foreground/30 focus-visible:ring-2 focus-visible:outline-none',
          agent.state === 'error' && 'border-destructive/60',
          isActive && agent.state !== 'error' && 'border-success/50',
          isSelected && 'ring-brand ring-2',
        )}
        style={{ left: node.x, top: node.y, width: node.width, height: node.height }}
      >
        {isRecent && (
          <span aria-hidden className="border-info pointer-events-none absolute -inset-0.5 rounded-lg border-2 opacity-80 motion-safe:animate-pulse" />
        )}
        <span className="flex items-center gap-1.5">
          <span className="relative flex shrink-0">
            <span
              className={cn(
                'grid size-5 place-items-center rounded-md text-[10px] font-semibold',
                agentTone(agent.id),
              )}
              aria-hidden
            >
              {agentInitials(agent.label)}
            </span>
            <span
              className={cn(
                'ring-card absolute -right-0.5 -bottom-0.5 size-2 rounded-full ring-2',
                stateDotClass(agent),
              )}
              aria-hidden
            />
            {isActive && (
              <span aria-hidden className="bg-success absolute -right-0.5 -bottom-0.5 size-2 rounded-full opacity-60 ring-2 ring-card motion-safe:animate-ping" />
            )}
          </span>
          <span className="truncate text-sm font-semibold">{agent.label}</span>
          {agent.primary && (
            <Badge variant="outline" className="border-brand/40 text-brand ml-auto h-4 shrink-0 px-1 text-[10px]">
              primary
            </Badge>
          )}
        </span>
        <span className="flex items-center justify-between gap-2">
          <span className="min-w-0 truncate">
            {isActive ? (
              <span className="text-success inline-flex items-center gap-1 text-xs font-medium">
                <RefreshCw className="size-3 shrink-0 motion-safe:animate-spin" aria-hidden />
                <span className="truncate">{workingLabel(agent)}</span>
              </span>
            ) : (
              <span className="text-muted-foreground truncate text-xs">{formatShortModel(agent.model)}</span>
            )}
          </span>
          <span className="text-muted-foreground shrink-0 text-[11px] tabular-nums">
            {pct == null ? '—' : `${pct.toFixed(0)}%`}
          </span>
        </span>
        <span className="bg-muted block h-1.5 w-full overflow-hidden rounded-full">
          <span className={cn('block h-full rounded-full transition-all', barColor)} style={{ width: `${pct ?? 0}%` }} />
        </span>
      </button>
    )
  }

  const renderEdge = (edge: FlowEdge) => (
    <path
      key={edge.id}
      data-edge={edge.id}
      d={edge.path}
      fill="none"
      strokeLinecap="round"
      strokeWidth={1.5}
      strokeDasharray="1 7"
      stroke="var(--muted-foreground)"
      strokeOpacity={0.45}
    />
  )

  const hasAgents = snapshot.agents.length > 0

  return (
    <Card className="flex min-h-0 flex-col gap-0 overflow-hidden py-0">
      <CardHeader className="flex-row items-center justify-between gap-3 space-y-0 border-b px-4 py-3">
        <div className="min-w-0">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <span className="bg-brand size-2 shrink-0 rounded-full" aria-hidden />
            Routing
          </CardTitle>
          <CardDescription className="truncate text-xs">
            Channels → agents → agent-to-agent links
          </CardDescription>
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {legendDot('bg-info', 'Message')}
          {legendDot('bg-success', 'Working')}
          {legendDot('bg-muted-foreground/40', 'Idle')}
          {legendDot('bg-destructive', 'Error')}
        </div>
      </CardHeader>
      <div
        ref={ref}
        className={cn(
          'bg-muted/20 relative min-h-0 overflow-hidden',
          compact ? 'flex-none overflow-x-auto overflow-y-hidden' : 'flex-1',
        )}
        style={compact ? { height: hasAgents ? Math.round(scaledH) : 120 } : undefined}
      >
        {hasAgents ? (
          <div
            className="absolute top-0 left-0"
            style={{
              width: layout.width,
              height: layout.height,
              transform: `translate(${offsetX}px, ${offsetY}px) scale(${scale})`,
              transformOrigin: 'top left',
            }}
          >
            <svg width={layout.width} height={layout.height} className="pointer-events-none absolute inset-0 overflow-visible" aria-hidden>
              {layout.edges.map(renderEdge)}
              {dots.map((dot) => (
                <MessageDot key={dot.key} dot={dot} />
              ))}
            </svg>
            {layout.nodes.map(renderNode)}
          </div>
        ) : (
          <div className="grid h-full place-items-center p-6 text-center">
            <div>
              <p className="text-sm font-medium">No agents reported</p>
              <p className="text-muted-foreground mt-1 text-xs">{snapshot.source.detail || 'Waiting for telemetry'}</p>
            </div>
          </div>
        )}
      </div>
      {layout.unlinked.length > 0 && (
        <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-t px-4 py-2">
          <span className="text-muted-foreground mr-1 text-xs">Unlinked</span>
          {layout.unlinked.map((agent) => (
            <button
              key={agent.id}
              type="button"
              onClick={() => onAgentSelect(agent.id)}
              className="hover:bg-muted focus-visible:ring-ring inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs focus-visible:ring-2 focus-visible:outline-none"
            >
              <span className={cn('size-1.5 rounded-full', stateDotClass(agent))} />
              {agent.label}
            </button>
          ))}
        </div>
      )}
    </Card>
  )
}
