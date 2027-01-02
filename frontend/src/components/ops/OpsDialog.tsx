import { useEffect, useMemo, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Progress } from '@/components/ui/progress'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Separator } from '@/components/ui/separator'
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { useFetchJson } from '@/hooks/useFetchJson'
import { useCompactViewport } from '@/hooks/useCompactViewport'
import { formatAgo, formatCost, formatDuration, formatPercent, formatTime, formatTokens, formatUntil } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { ConfigFileContent, ConfigGroup, DashboardSnapshot, LogLine } from '@/lib/types'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  snapshot: DashboardSnapshot
  tab: string
  onTabChange: (tab: string) => void
  /** Alert ids dismissed from the main-screen banner (still listed here). */
  dismissedAlerts?: string[]
  onRestoreAlert?: (alertId: string) => void
}

function Metric({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <Card className="py-0">
      <CardHeader className="px-3 pt-3">
        <CardDescription className="text-[11px] tracking-wide uppercase">{label}</CardDescription>
        <CardTitle className="text-xl tabular-nums">{value}</CardTitle>
      </CardHeader>
      <CardContent className="text-muted-foreground px-3 pb-3 text-xs">{hint ?? '\u00a0'}</CardContent>
    </Card>
  )
}

function OverviewPanel({
  snapshot,
  dismissedAlerts = [],
  onRestoreAlert,
}: {
  snapshot: DashboardSnapshot
  dismissedAlerts?: string[]
  onRestoreAlert?: (alertId: string) => void
}) {
  const { instance, system, alerts, agents, topology, exposure, delivery } = snapshot
  const memPct =
    system.memory_used_mb != null && system.memory_total_mb
      ? Math.round((system.memory_used_mb / system.memory_total_mb) * 100)
      : null
  const diskPct =
    system.disk_used_gb != null && system.disk_total_gb
      ? Math.round((system.disk_used_gb / system.disk_total_gb) * 100)
      : null
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Instance" value={instance.version ? `v${instance.version}` : '—'} hint={`${instance.name} · ${instance.hostname ?? 'unknown host'}`} />
        <Metric label="Active / sessions" value={`${system.active_sessions} / ${system.total_sessions}`} hint="working agents / total sessions" />
        <Metric
          label="Host CPU"
          value={system.cpu_percent == null ? '—' : `${system.cpu_percent.toFixed(0)}%`}
          hint={system.hostname ?? undefined}
        />
        <Metric
          label="Uptime"
          value={system.uptime_seconds == null ? '—' : formatDuration(system.uptime_seconds * 1000)}
          hint={instance.platform ?? undefined}
        />
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Memory</CardTitle>
            <CardDescription>
              {system.memory_used_mb != null && system.memory_total_mb
                ? `${(system.memory_used_mb / 1024).toFixed(1)} GB used of ${(system.memory_total_mb / 1024).toFixed(1)} GB`
                : 'not available'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Progress value={memPct ?? 0} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Disk (nanoclaw volume)</CardTitle>
            <CardDescription>
              {system.disk_used_gb != null && system.disk_total_gb
                ? `${system.disk_used_gb.toFixed(1)} GB used of ${system.disk_total_gb.toFixed(1)} GB`
                : 'not available'}
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Progress value={diskPct ?? 0} />
          </CardContent>
        </Card>
      </div>

      {alerts.length > 0 && (
        <Card>
          <CardHeader>
            <CardTitle className="text-sm">Alerts ({alerts.length})</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5">
            {alerts.map((alert) => {
              const dismissed = dismissedAlerts.includes(alert.id)
              return (
                <div key={alert.id} className="flex items-start gap-2 text-sm">
                  <Badge variant={alert.severity === 'error' ? 'destructive' : 'warning'}>{alert.severity}</Badge>
                  <span className={cn('min-w-0 flex-1', dismissed && 'opacity-70')}>
                    <span className="font-medium">{alert.title}</span>
                    {alert.detail ? <span className="text-muted-foreground"> — {alert.detail}</span> : null}
                  </span>
                  {dismissed && (
                    <span className="flex shrink-0 items-center gap-1.5">
                      <Badge variant="muted">dismissed</Badge>
                      {onRestoreAlert ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 px-2 text-xs"
                          aria-label={`Restore notice to banner: ${alert.title}`}
                          onClick={() => onRestoreAlert(alert.id)}
                        >
                          Restore
                        </Button>
                      ) : null}
                    </span>
                  )}
                </div>
              )
            })}
          </CardContent>
        </Card>
      )}

      <Card className="py-0">
        <CardHeader className="px-4 pt-4">
          <CardTitle className="text-sm">Exposure</CardTitle>
          <CardDescription>Who can reach the instance from outside the wiring</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-x-6 gap-y-2 px-4 pb-4 text-sm sm:grid-cols-2 xl:grid-cols-4">
          <div>
            <div className="text-muted-foreground text-xs">Unknown senders</div>
            <div className="font-medium tabular-nums">
              {exposure.unregistered_total}
              {exposure.unregistered_recent_24h > 0 ? (
                <span className="text-warning ml-2 text-xs font-normal">{exposure.unregistered_recent_24h} in last 24h</span>
              ) : null}
            </div>
            <div className="text-muted-foreground text-xs">{exposure.unregistered_messages.toLocaleString()} messages</div>
          </div>
          <div>
            <div className="text-muted-foreground text-xs">Open channels</div>
            <div className="flex flex-wrap items-center gap-1.5 font-medium">
              {exposure.open_channels.length === 0 ? (
                '—'
              ) : (
                exposure.open_channels.map((channel) => (
                  <Badge key={channel} variant="warning">
                    {channel}
                  </Badge>
                ))
              )}
            </div>
            <div className="text-muted-foreground text-xs">unknown sender policy = public</div>
          </div>
          <div>
            <div className="text-muted-foreground text-xs">Roles</div>
            <div className="font-medium tabular-nums">
              {exposure.owners} owner{exposure.owners === 1 ? '' : 's'} · {exposure.admins} admin{exposure.admins === 1 ? '' : 's'}
            </div>
            <div className="text-muted-foreground text-xs">{exposure.users} users</div>
          </div>
          <div>
            <div className="text-muted-foreground text-xs">Mappings</div>
            <div className="font-medium tabular-nums">
              {exposure.memberships} membership{exposure.memberships === 1 ? '' : 's'} · {exposure.dm_mappings} DM mapping{exposure.dm_mappings === 1 ? '' : 's'}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="py-0">
        <CardHeader className="px-4 pt-4">
          <CardTitle className="text-sm">Delivery &amp; schedule today</CardTitle>
          <CardDescription>Outbound delivery, turn latency and queued wakes</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-x-6 gap-y-2 px-4 pb-4 text-sm sm:grid-cols-2 xl:grid-cols-4">
          <div>
            <div className="text-muted-foreground text-xs">Delivered / failed</div>
            <div className="font-medium tabular-nums">
              <span className="text-success">{delivery.delivered_today}</span>
              {' / '}
              <span className={delivery.failed_today > 0 ? 'text-destructive' : undefined}>{delivery.failed_today}</span>
              {delivery.success_percent != null ? (
                <span
                  className={cn(
                    'ml-2 text-xs font-normal',
                    delivery.success_percent >= 99
                      ? 'text-success'
                      : delivery.success_percent < 90
                        ? 'text-destructive'
                        : 'text-warning',
                  )}
                >
                  {delivery.success_percent}%
                </span>
              ) : null}
            </div>
            <div className="text-muted-foreground text-xs">
              {delivery.avg_latency_ms != null ? `avg ${formatDuration(delivery.avg_latency_ms)}` : 'no delivery latency'}
            </div>
          </div>
          <div>
            <div className="text-muted-foreground text-xs">Turn latency</div>
            <div className="font-medium tabular-nums">
              p50 {formatDuration(delivery.turn_p50_ms)} · p95 {formatDuration(delivery.turn_p95_ms)}
            </div>
            <div className="text-muted-foreground text-xs">{delivery.turns_today} turns today</div>
          </div>
          <div>
            <div className="text-muted-foreground text-xs">Scheduled</div>
            <div className="font-medium tabular-nums">
              {delivery.scheduled_pending} pending · {delivery.recurring_tasks} recurring
            </div>
            <div className="text-muted-foreground text-xs">{delivery.next_wake_at ? `next wake ${formatUntil(delivery.next_wake_at, Date.now())}` : 'nothing scheduled'}</div>
          </div>
          <div>
            <div className="text-muted-foreground text-xs">Retries</div>
            <div className="font-medium tabular-nums">
              {agents.reduce((sum, agent) => sum + (agent.retries ?? 0), 0)}
            </div>
            <div className="text-muted-foreground text-xs">messages retried</div>
          </div>
        </CardContent>
      </Card>

      <Card className="py-0">
        <CardHeader className="px-4 pt-4">
          <CardTitle className="text-sm">Hygiene</CardTitle>
          <CardDescription>Backups, breaker, error log and version state</CardDescription>
        </CardHeader>
        <CardContent className="grid gap-x-6 gap-y-2 px-4 pb-4 text-sm sm:grid-cols-2 xl:grid-cols-4">
          <div>
            <div className="text-muted-foreground text-xs">Last full backup</div>
            <div
              className={cn(
                'font-medium tabular-nums',
                system.backup_age_days != null && system.backup_age_days > 7 && 'text-warning',
              )}
            >
              {system.backup_age_days != null ? `${system.backup_age_days} days ago` : '—'}
            </div>
            <div className="text-muted-foreground text-xs">{system.backup_at ? formatTime(system.backup_at) : 'no backup found'}</div>
          </div>
          <div>
            <div className="text-muted-foreground text-xs">Circuit breaker</div>
            <div className="font-medium tabular-nums">
              {system.breaker_attempt != null ? `attempt ${system.breaker_attempt}` : 'never tripped'}
            </div>
            <div className="text-muted-foreground text-xs">
              {system.circuit_breaker_at ? formatAgo(system.circuit_breaker_at, Date.now()) : 'no record'}
            </div>
          </div>
          <div>
            <div className="text-muted-foreground text-xs">Error log</div>
            <div className="font-medium tabular-nums">
              {system.error_log_bytes ? `${(system.error_log_bytes / (1024 * 1024)).toFixed(1)} MB` : '—'}
            </div>
            <div className={cn('text-xs', system.error_log_recent > 0 ? 'text-warning' : 'text-muted-foreground')}>
              {system.error_log_recent} error line{system.error_log_recent === 1 ? '' : 's'} in last 256 KB
            </div>
          </div>
          <div>
            <div className="text-muted-foreground text-xs">Version / schema</div>
            <div className="font-medium tabular-nums">
              v{instance.version ?? '—'} · schema {instance.schema_version ?? '—'}
            </div>
            <div className="text-muted-foreground text-xs">
              {instance.upgrade_version ? `upgraded to ${instance.upgrade_version}` : 'no upgrade record'}
              {instance.onecli_versions && Object.keys(instance.onecli_versions).length > 0
                ? ` · onecli ${Object.values(instance.onecli_versions).join(' / ')}`
                : ''}
            </div>
          </div>
        </CardContent>
      </Card>

      <div className="grid gap-3 xl:grid-cols-2">
        <Card className="py-0">
          <CardHeader className="px-4 pt-4">
            <CardTitle className="text-sm">Channels</CardTitle>
            <CardDescription>Messaging groups wired to agents</CardDescription>
          </CardHeader>
          <CardContent className="px-0 pb-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Channel</TableHead>
                  <TableHead>Chats</TableHead>
                  <TableHead>Agents</TableHead>
                  <TableHead className="pr-4">Active</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {topology.channels.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={4} className="text-muted-foreground pl-4">
                      No channels reported.
                    </TableCell>
                  </TableRow>
                ) : (
                  topology.channels.map((channel) => (
                    <TableRow key={channel.id}>
                      <TableCell className="pl-4 font-medium">{channel.label}</TableCell>
                      <TableCell>{channel.count}</TableCell>
                      <TableCell>{channel.agent_ids.length}</TableCell>
                      <TableCell className="pr-4">{channel.active_agents}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card className="py-0">
          <CardHeader className="px-4 pt-4">
            <CardTitle className="text-sm">Agents</CardTitle>
            <CardDescription>Live runtime state</CardDescription>
          </CardHeader>
          <CardContent className="px-0 pb-0">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Agent</TableHead>
                  <TableHead>State</TableHead>
                  <TableHead>Now</TableHead>
                  <TableHead>Model</TableHead>
                  <TableHead className="pr-4">Context</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {agents.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={5} className="text-muted-foreground pl-4">
                      No agents reported.
                    </TableCell>
                  </TableRow>
                ) : (
                  agents.map((agent) => (
                    <TableRow key={agent.id}>
                      <TableCell className="pl-4 font-medium">{agent.label}</TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            agent.state === 'error' ? 'destructive' : agent.active ? 'success' : 'muted'
                          }
                        >
                          {agent.state === 'error' ? 'error' : agent.active ? 'working' : 'idle'}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground max-w-28 truncate text-xs">
                        {agent.active
                          ? agent.phase === 'tool' && agent.current_tool
                            ? `${agent.current_tool}${agent.tool_elapsed_ms != null ? ` ${Math.round(agent.tool_elapsed_ms / 1000)}s` : ''}`
                            : agent.phase === 'responding'
                              ? 'Responding…'
                              : 'Thinking…'
                          : '—'}
                      </TableCell>
                      <TableCell className="text-muted-foreground max-w-40 truncate text-xs">{agent.model ?? '—'}</TableCell>
                      <TableCell className="pr-4 tabular-nums">{formatPercent(agent.context_percent)}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}

function UsagePanel({ snapshot }: { snapshot: DashboardSnapshot }) {
  const { usage, agents } = snapshot
  const tokens = usage.tokens_today
  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric label="Tokens today" value={formatTokens(tokens.total)} hint={`${tokens.total.toLocaleString()} tokens`} />
        <Metric label="Input / Output" value={`${formatTokens(tokens.input)} / ${formatTokens(tokens.output)}`} hint="prompt vs completion tokens" />
        <Metric label="Cache read / write" value={`${formatTokens(tokens.cache_read)} / ${formatTokens(tokens.cache_write)}`} hint="cached prompt tokens" />
        <Metric
          label="Est. cost today"
          value={formatCost(usage.cost_today_usd)}
          hint={usage.cost_complete ? usage.pricing_note || 'Estimated from model rates' : 'Some models have no pricing; estimate is incomplete'}
        />
      </div>

      {usage.unknown_models.length > 0 && (
        <Card className="border-warning/40 bg-warning/5">
          <CardContent className="pt-4 text-sm">
            No pricing entry for: <span className="font-mono">{usage.unknown_models.join(', ')}</span>. Tokens are counted; cost is
            excluded. Add rates via NANOCLAW_PRICING_FILE.
          </CardContent>
        </Card>
      )}

      <Card className="py-0">
        <CardHeader className="px-4 pt-4">
          <CardTitle className="text-sm">Per-agent usage (today)</CardTitle>
          <CardDescription>Context is the latest assistant turn against the configured window limit.</CardDescription>
        </CardHeader>
        <CardContent className="px-0 pb-2">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Agent</TableHead>
                <TableHead>Model</TableHead>
                <TableHead>Context</TableHead>
                <TableHead>Tokens</TableHead>
                <TableHead className="pr-4 text-right">Est. cost</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {agents.map((agent) => {
                const pct = agent.context_percent
                const bar = pct == null ? 'bg-info' : pct >= 95 ? 'bg-destructive' : pct >= 85 ? 'bg-warning' : 'bg-info'
                return (
                  <TableRow key={agent.id}>
                    <TableCell className="pl-4 font-medium">{agent.label}</TableCell>
                    <TableCell className="text-muted-foreground max-w-44 truncate text-xs">{agent.model ?? '—'}</TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        <Progress value={pct ?? 0} className="h-1.5 w-24" indicatorClassName={bar} />
                        <span className="text-xs tabular-nums">{formatPercent(pct)}</span>
                      </div>
                    </TableCell>
                    <TableCell className="tabular-nums">{formatTokens(agent.tokens_today.total)}</TableCell>
                    <TableCell className="pr-4 text-right tabular-nums">{formatCost(agent.cost_today_usd)}</TableCell>
                  </TableRow>
                )
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {usage.by_model.length > 0 && (
        <Card className="py-0">
          <CardHeader className="px-4 pt-4">
            <CardTitle className="text-sm">By model (today)</CardTitle>
          </CardHeader>
          <CardContent className="px-0 pb-2">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="pl-4">Model</TableHead>
                  <TableHead>Tokens</TableHead>
                  <TableHead className="pr-4 text-right">Est. cost</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {usage.by_model.map((row) => (
                  <TableRow key={row.model}>
                    <TableCell className="pl-4 font-mono text-xs">{row.model}</TableCell>
                    <TableCell className="tabular-nums">{formatTokens(row.tokens.total)}</TableCell>
                    <TableCell className="pr-4 text-right tabular-nums">{formatCost(row.cost_usd)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      )}

      <p className="text-muted-foreground text-xs">
        Usage is parsed from OpenCode session databases and Claude-style session JSONL files on the nanoclaw host. Groups using other harnesses show “—”.{' '}
        {usage.pricing_note}
      </p>
    </div>
  )
}

const POLICY_LABELS: Record<string, string> = {
  public: 'Public — unknown senders allowed',
  request_approval: 'Request approval',
  strict: 'Strict — known senders only',
}

function AccessPanel({ snapshot }: { snapshot: DashboardSnapshot }) {
  const { exposure, topology } = snapshot
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Metric
          label="Unknown senders"
          value={String(exposure.unregistered_total)}
          hint={`${exposure.unregistered_recent_24h} in last 24h · ${exposure.unregistered_messages.toLocaleString()} messages`}
        />
        <Metric label="Open channels" value={String(exposure.open_channels.length)} hint="unknown sender policy = public" />
        <Metric label="Roles" value={`${exposure.owners} / ${exposure.admins}`} hint="owners / admins" />
        <Metric label="Users & mappings" value={`${exposure.users} · ${exposure.dm_mappings}`} hint={`${exposure.memberships} group memberships`} />
      </div>

      <Card className="py-0">
        <CardHeader className="px-4 pt-4">
          <CardTitle className="text-sm">Sender policies by channel</CardTitle>
          <CardDescription>What NanoClaw does with people who are not registered</CardDescription>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Channel</TableHead>
                <TableHead>Policy</TableHead>
                <TableHead>Chats</TableHead>
                <TableHead className="pr-4">Instance</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {topology.channels.map((channel) => (
                <TableRow key={channel.id}>
                  <TableCell className="pl-4 font-medium">
                    {channel.label}
                    {channel.is_group ? <span className="text-muted-foreground ml-2 text-xs">groups</span> : null}
                  </TableCell>
                  <TableCell>
                    <Badge variant={channel.open ? 'warning' : 'muted'}>
                      {POLICY_LABELS[channel.policy ?? ''] ?? channel.policy ?? 'unknown'}
                    </Badge>
                  </TableCell>
                  <TableCell className="tabular-nums">{channel.count}</TableCell>
                  <TableCell className="pr-4 text-xs">{channel.instance ?? '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <Card className="py-0">
        <CardHeader className="px-4 pt-4">
          <CardTitle className="text-sm">Unknown senders ({exposure.unregistered_total})</CardTitle>
          <CardDescription>People who messaged a channel but are not registered with an agent</CardDescription>
        </CardHeader>
        <CardContent className="px-0 pb-0">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="pl-4">Sender</TableHead>
                <TableHead>Channel</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead>Messages</TableHead>
                <TableHead>First seen</TableHead>
                <TableHead className="pr-4">Last seen</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {exposure.unregistered.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={6} className="text-muted-foreground pl-4">
                    No unknown senders.
                  </TableCell>
                </TableRow>
              ) : (
                exposure.unregistered.map((sender) => (
                  <TableRow key={`${sender.channel}-${sender.subject}`}>
                    <TableCell className="pl-4 font-mono text-xs">{sender.subject ?? '—'}</TableCell>
                    <TableCell>{sender.channel}</TableCell>
                    <TableCell className="text-muted-foreground text-xs">{sender.reason}</TableCell>
                    <TableCell className="tabular-nums">{sender.messages}</TableCell>
                    <TableCell className="text-muted-foreground text-xs">{sender.first_seen ? formatTime(sender.first_seen) : '—'}</TableCell>
                    <TableCell className="pr-4 text-xs">
                      {sender.last_seen ? formatTime(sender.last_seen) : '—'}
                      {sender.last_seen ? <span className="text-muted-foreground ml-1">({formatAgo(sender.last_seen, Date.now())})</span> : null}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  )
}

function ConfigPanel() {
  const tree = useFetchJson<{ groups: ConfigGroup[] }>('/api/config/tree')
  const [selected, setSelected] = useState<string | null>(null)
  const files = useMemo(() => tree.data?.groups.flatMap((group) => group.files.map((file) => ({ ...file, group: group.label }))) ?? [], [tree.data])

  useEffect(() => {
    if (!selected && files.length > 0) setSelected(files[0].path)
  }, [files, selected])

  const file = useFetchJson<ConfigFileContent>(selected ? `/api/config/file?path=${encodeURIComponent(selected)}` : null)

  return (
    <div className="grid min-h-[60vh] gap-3 lg:grid-cols-[300px_minmax(0,1fr)]">
      <Card className="flex min-h-0 flex-col overflow-hidden py-0">
        <CardHeader className="border-b px-4 pt-4 pb-3">
          <CardTitle className="text-sm">Configuration files</CardTitle>
          <CardDescription>Markdown under groups/, container/ and root docs</CardDescription>
        </CardHeader>
        <ScrollArea className="min-h-0 flex-1">
          <div className="p-2">
            {tree.loading && <p className="text-muted-foreground p-2 text-sm">Loading…</p>}
            {tree.error && <p className="text-destructive p-2 text-sm">{tree.error}</p>}
            {tree.data?.groups.map((group) => (
              <div key={group.id} className="mb-3">
                <div className="text-muted-foreground px-2 py-1 text-xs font-medium tracking-wide uppercase">{group.label}</div>
                {group.files.map((entry) => (
                  <button
                    key={entry.path}
                    type="button"
                    onClick={() => setSelected(entry.path)}
                    className={cn(
                      'hover:bg-muted focus-visible:ring-ring block w-full truncate rounded-md px-2 py-1.5 text-left font-mono text-xs focus-visible:ring-2 focus-visible:outline-none',
                      selected === entry.path && 'bg-muted font-medium',
                    )}
                    title={entry.path}
                  >
                    {entry.name}
                  </button>
                ))}
              </div>
            ))}
            {tree.data && tree.data.groups.length === 0 && (
              <p className="text-muted-foreground p-2 text-sm">No markdown configuration files found.</p>
            )}
          </div>
        </ScrollArea>
      </Card>
      <Card className="flex min-h-0 flex-col overflow-hidden py-0">
        <CardHeader className="border-b px-4 pt-4 pb-3">
          <CardTitle className="truncate font-mono text-sm">{selected ?? 'Select a file'}</CardTitle>
          <CardDescription>{file.data ? `${file.data.content.length.toLocaleString()} characters (max 20,000 shown)` : '\u00a0'}</CardDescription>
        </CardHeader>
        <ScrollArea className="min-h-0 flex-1">
          <div className="p-4">
            {file.loading && <p className="text-muted-foreground text-sm">Loading…</p>}
            {file.error && <p className="text-destructive text-sm">{file.error}</p>}
            {file.data && (
              <pre className="font-mono text-xs leading-relaxed break-words whitespace-pre-wrap">{file.data.content}</pre>
            )}
          </div>
        </ScrollArea>
      </Card>
    </div>
  )
}

function LogsPanel() {
  const logs = useFetchJson<{ lines: LogLine[] }>('/api/logs?limit=300', 5000)
  const [level, setLevel] = useState<'all' | 'error' | 'warn'>('all')
  const lines = useMemo(() => {
    const all = logs.data?.lines ?? []
    const filtered =
      level === 'error'
        ? all.filter((line) => line.level.toUpperCase() === 'ERROR')
        : level === 'warn'
          ? all.filter((line) => line.level.toUpperCase() === 'WARN')
          : all
    return [...filtered].reverse()
  }, [logs.data, level])

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground text-xs">Level</span>
        <div className="flex gap-1">
          {(['all', 'warn', 'error'] as const).map((value) => (
            <Button
              key={value}
              size="sm"
              variant={level === value ? 'default' : 'outline'}
              onClick={() => setLevel(value)}
            >
              {value === 'all' ? 'All' : value === 'warn' ? 'Warnings' : 'Errors'}
            </Button>
          ))}
        </div>
        <Button size="sm" variant="ghost" className="ml-auto" onClick={logs.reload}>
          <RefreshCw className="size-4" />
          Refresh
        </Button>
        <span className="text-muted-foreground text-xs">Auto-refreshes every 5s · newest first</span>
      </div>
      <Card className="py-0">
        <ScrollArea className="h-[55vh]">
          <div role="log" aria-label="Nanoclaw log tail" className="divide-y font-mono text-xs">
            {logs.loading && !logs.data && <p className="text-muted-foreground p-4">Loading logs…</p>}
            {logs.error && <p className="text-destructive p-4">{logs.error}</p>}
            {lines.length === 0 && !logs.loading && <p className="text-muted-foreground p-4">No log lines match.</p>}
            {lines.map((line, index) => (
              <div key={index} className="flex gap-3 px-4 py-1.5">
                <span
                  className={cn(
                    'w-12 shrink-0 font-semibold',
                    line.level === 'ERROR' ? 'text-destructive' : line.level === 'WARN' ? 'text-warning' : 'text-muted-foreground',
                  )}
                >
                  {line.level}
                </span>
                <span className="break-words whitespace-pre-wrap">{line.text}</span>
              </div>
            ))}
          </div>
        </ScrollArea>
      </Card>
    </div>
  )
}

function BackupPanel() {
  const sample = `cd backend
python -m app.backup.cli create \\
  --root ~/nanoclaw \\
  --backup-dir ~/nanoclaw-backups \\
  --categories agents,memory`
  const restore = `python -m app.backup.cli plan --backup-dir ~/nanoclaw-backups <backup-id>
python -m app.backup.cli restore-script --backup-dir ~/nanoclaw-backups <backup-id> --output restore.sh
bash restore.sh plan       # dry-run on the nanoclaw host
bash restore.sh import     # or: restore (full-system backups)`
  return (
    <div className="max-w-3xl space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-sm">Backups run on the nanoclaw host only</CardTitle>
          <CardDescription>
            This dashboard is read-only: no backup endpoints, tokens or download links exist in the web app. Use the host-side CLI from
            the backend virtualenv on the machine that owns the nanoclaw checkout.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p>
            Categories: <span className="font-mono text-xs">full, agents, orchestrator, channels, users, memory, tasks, env, history</span>. The{' '}
            <span className="font-mono text-xs">env</span> category encrypts <span className="font-mono text-xs">.env</span> and needs a
            passphrase via <span className="font-mono text-xs">NANOCLAW_BACKUP_PASSPHRASE</span>.
          </p>
          <div>
            <div className="mb-1 text-xs font-medium">Create a backup</div>
            <pre className="bg-muted overflow-x-auto rounded-md p-3 font-mono text-xs">{sample}</pre>
          </div>
          <Separator />
          <div>
            <div className="mb-1 text-xs font-medium">Plan, inspect and run the restore script</div>
            <pre className="bg-muted overflow-x-auto rounded-md p-3 font-mono text-xs">{restore}</pre>
          </div>
          <p className="text-muted-foreground text-xs">
            See <span className="font-mono">docs/BACKUP.md</span> in the repository for the full category and restore reference.
          </p>
        </CardContent>
      </Card>
    </div>
  )
}

export function OpsDialog({ open, onOpenChange, snapshot, tab, onTabChange, dismissedAlerts, onRestoreAlert }: Props) {
  const compact = useCompactViewport()
  // Backup instructions are a host-side desktop task; hidden on the compact
  // (below lg) layout, falling back to the overview tab if it was selected.
  const backupHidden = compact && tab === 'backup'
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[92vh] max-w-[min(1500px,96vw)] flex-col gap-3 sm:max-w-[min(1500px,96vw)]">
        <DialogHeader className="pr-8">
          <DialogTitle>Operations</DialogTitle>
          <DialogDescription>
            Instance health, usage, configuration{compact ? '' : ', backup instructions'} and logs. Everything here is read-only.
          </DialogDescription>
        </DialogHeader>
        <Tabs
          value={backupHidden ? 'overview' : tab}
          onValueChange={onTabChange}
          className="flex min-h-0 flex-1 flex-col"
        >
          <TabsList className="w-fit shrink-0">
            <TabsTrigger value="overview">Overview</TabsTrigger>
            <TabsTrigger value="access">Access</TabsTrigger>
            <TabsTrigger value="usage">Usage</TabsTrigger>
            <TabsTrigger value="config">Configuration</TabsTrigger>
            <TabsTrigger value="logs">Logs</TabsTrigger>
            {!compact && <TabsTrigger value="backup">Backup</TabsTrigger>}
          </TabsList>
          <div className="min-h-0 flex-1 overflow-y-auto pr-1">
            <TabsContent value="overview" className="mt-1">
              <OverviewPanel snapshot={snapshot} dismissedAlerts={dismissedAlerts} onRestoreAlert={onRestoreAlert} />
            </TabsContent>
            <TabsContent value="access" className="mt-1">
              <AccessPanel snapshot={snapshot} />
            </TabsContent>
            <TabsContent value="usage" className="mt-1">
              <UsagePanel snapshot={snapshot} />
            </TabsContent>
            <TabsContent value="config" className="mt-1">
              <ConfigPanel />
            </TabsContent>
            <TabsContent value="logs" className="mt-1">
              <LogsPanel />
            </TabsContent>
            {!compact && (
              <TabsContent value="backup" className="mt-1">
                <BackupPanel />
              </TabsContent>
            )}
          </div>
        </Tabs>
      </DialogContent>
    </Dialog>
  )
}
