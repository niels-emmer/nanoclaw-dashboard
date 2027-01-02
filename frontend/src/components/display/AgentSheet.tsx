import { useEffect, useState } from 'react'
import { ArrowDownLeft, ArrowUpRight, MessageSquare } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { apiUrl } from '@/lib/config'
import { formatAgo, formatCost, formatDuration, formatPercent, formatTime, formatTokens } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { AgentMessage, AgentSnapshot } from '@/lib/types'

interface Props {
  agent: AgentSnapshot | null
  open: boolean
  onOpenChange: (open: boolean) => void
}

interface MessagesResponse {
  agent_id: string
  messages: AgentMessage[]
}


function Detail({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="mt-0.5 truncate text-sm font-medium">{children}</dd>
    </div>
  )
}

export function AgentSheet({ agent, open, onOpenChange }: Props) {
  const [messages, setMessages] = useState<AgentMessage[]>([])
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const agentId = agent?.id ?? null

  useEffect(() => {
    if (!open || !agentId) return
    const controller = new AbortController()
    setLoading(true)
    setError(null)
    setMessages([])
    fetch(apiUrl(`/api/agents/${encodeURIComponent(agentId)}/messages?limit=50`), { signal: controller.signal })
      .then(async (res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        return (await res.json()) as MessagesResponse
      })
      .then((data) => setMessages(data.messages))
      .catch((err: unknown) => {
        if (err instanceof DOMException && err.name === 'AbortError') return
        setError(err instanceof Error ? err.message : 'Could not load messages')
      })
      .finally(() => setLoading(false))
    return () => controller.abort()
  }, [agentId, open])

  if (!agent) return null

  const ctx = agent.context_percent
  const ctxBar = ctx == null ? 'bg-info' : ctx >= 95 ? 'bg-destructive' : ctx >= 85 ? 'bg-warning' : 'bg-info'
  const stateVariant =
    agent.state === 'error' ? 'destructive' : agent.active ? 'success' : agent.state === 'spinning_up' ? 'warning' : 'muted'
  const stateLabel = agent.state === 'error' ? 'Error' : agent.active ? 'Working' : agent.state === 'spinning_up' ? 'Starting' : 'Idle'

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="gap-0 p-0 sm:max-w-2xl">
        <SheetHeader>
          <div className="flex items-center gap-2">
            <SheetTitle className="truncate">{agent.label}</SheetTitle>
            <Badge variant={stateVariant}>{stateLabel}</Badge>
            {agent.primary && <Badge variant="outline">primary</Badge>}
            {agent.liveness === 'stale' && <Badge variant="warning">stale heartbeat</Badge>}
          </div>
          <SheetDescription className="truncate">
            {agent.folder ? `folder ${agent.folder}` : agent.id} · {agent.provider ?? 'provider unknown'} · {agent.model ?? 'model unknown'}
          </SheetDescription>
        </SheetHeader>
        <ScrollArea className="min-h-0 flex-1">
          <div className="space-y-6 p-5">
            <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
              <Detail label="Session">{agent.session_id ?? '—'}</Detail>
              <Detail label="Now">
                {agent.active
                  ? agent.phase === 'tool' && agent.current_tool
                    ? `${agent.current_tool}${agent.tool_elapsed_ms != null ? ` · ${formatDuration(agent.tool_elapsed_ms)}` : ''}`
                    : agent.phase === 'responding'
                      ? 'Responding…'
                      : 'Thinking…'
                  : 'Idle'}
              </Detail>
              <Detail label="Last active">{formatAgo(agent.last_active, Date.now())}</Detail>
              <Detail label="Tokens today">{formatTokens(agent.tokens_today.total)}</Detail>
              <Detail label="Est. cost today">{formatCost(agent.cost_today_usd)}</Detail>
              <Detail label="Activity count">{agent.activity_count}</Detail>
              <Detail label="Effort">{agent.effort ?? '—'}</Detail>
              <Detail label="Remote commands today">
                {agent.remote_commands_today}
                {agent.remote_denied_today > 0 ? (
                  <span className="text-warning"> · {agent.remote_denied_today} denied</span>
                ) : null}
              </Detail>
              <Detail label="Last remote command">
                {agent.last_remote_command ? (
                  <span className="font-mono text-xs">{agent.last_remote_command}</span>
                ) : (
                  '—'
                )}
              </Detail>
            </dl>

            <div>
              <div className="mb-1.5 flex items-baseline justify-between gap-2 text-sm">
                <span className="font-medium">Context window</span>
                <span className="text-muted-foreground text-xs tabular-nums">
                  {agent.context_tokens != null ? `${formatTokens(agent.context_tokens)} / ${formatTokens(agent.context_limit)}` : 'no usage data'}
                  {ctx != null ? ` · ${formatPercent(ctx)}` : ''}
                </span>
              </div>
              <Progress value={ctx ?? 0} indicatorClassName={ctxBar} />
              <div className="text-muted-foreground mt-1.5 text-xs">
                Today: input {formatTokens(agent.tokens_today.input)} · output {formatTokens(agent.tokens_today.output)} · cache read{' '}
                {formatTokens(agent.tokens_today.cache_read)}
              </div>
            </div>

            {(agent.mcp_servers.length > 0 || agent.mounts.length > 0) && (
              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <h3 className="mb-1.5 text-sm font-medium">Tools (MCP servers)</h3>
                  {agent.mcp_servers.length === 0 ? (
                    <p className="text-muted-foreground text-sm">No MCP servers configured.</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {agent.mcp_servers.map((name) => (
                        <Badge key={name} variant="outline">
                          {name}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
                <div>
                  <h3 className="mb-1.5 text-sm font-medium">Mounts</h3>
                  {agent.mounts.length === 0 ? (
                    <p className="text-muted-foreground text-sm">No extra mounts.</p>
                  ) : (
                    <div className="flex flex-wrap gap-1.5">
                      {agent.mounts.map((mount) => (
                        <Badge key={mount} variant="secondary" className="font-mono">
                          {mount}
                        </Badge>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {agent.skills.length > 0 && (
              <div>
                <h3 className="mb-1.5 text-sm font-medium">Skills</h3>
                <div className="flex flex-wrap gap-1.5">
                  {agent.skills.map((skill) => (
                    <Badge key={skill} variant="secondary">
                      {skill}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            <div>
              <h3 className="mb-2 text-sm font-medium">Recent messages</h3>
              {loading ? (
                <p className="text-muted-foreground text-sm">Loading messages…</p>
              ) : error ? (
                <p className="text-destructive text-sm">{error}</p>
              ) : messages.length === 0 ? (
                <p className="text-muted-foreground flex items-center gap-2 text-sm">
                  <MessageSquare className="size-4" /> No recent messages for this agent.
                </p>
              ) : (
                <ul className="space-y-2.5">
                  {messages.map((message) => (
                    <li
                      key={message.id}
                      className={cn(
                        'rounded-lg border p-3',
                        message.direction === 'out' ? 'bg-muted/40' : 'bg-card',
                      )}
                    >
                      <div className="text-muted-foreground mb-1 flex items-center gap-2 text-xs">
                        {message.direction === 'in' ? (
                          <ArrowDownLeft className="size-3.5 shrink-0" aria-label="incoming" />
                        ) : (
                          <ArrowUpRight className="size-3.5 shrink-0" aria-label="outgoing" />
                        )}
                        <span className="text-foreground truncate font-medium">
                          {message.source} → {message.target}
                        </span>
                        <span className="ml-auto shrink-0 font-mono tabular-nums">
                          {message.timestamp ? formatTime(message.timestamp) : '—'}
                        </span>
                      </div>
                      <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{message.content}</p>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </ScrollArea>
      </SheetContent>
    </Sheet>
  )
}
