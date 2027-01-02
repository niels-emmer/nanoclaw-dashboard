import { Activity, Moon, RotateCw, SlidersHorizontal, Sun, TriangleAlert } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip'
import { formatClock, formatCost, formatPercent, formatTokens, formatUntil } from '@/lib/format'
import type { ConnectionState } from '@/hooks/useDashboardStream'
import { cn } from '@/lib/utils'
import type { DashboardSnapshot } from '@/lib/types'

interface Props {
  snapshot: DashboardSnapshot
  connection: ConnectionState
  now: number
  resolvedTheme: 'light' | 'dark'
  pendingCount: number
  onOpenPending: () => void
  onToggleTheme: () => void
  onOpenOps: () => void
}

function Kpi({ label, value, hint, valueClass }: { label: string; value: string; hint?: string; valueClass?: string }) {
  return (
    <div className="flex flex-col leading-tight" title={hint}>
      <span className="text-muted-foreground text-[11px] font-medium tracking-wide uppercase">{label}</span>
      <span className={cn('text-lg font-semibold tabular-nums', valueClass)}>{value}</span>
    </div>
  )
}

export function DisplayHeader({
  snapshot,
  connection,
  now,
  resolvedTheme,
  pendingCount,
  onOpenPending,
  onToggleTheme,
  onOpenOps,
}: Props) {
  const { source, agents, usage, system, instance } = snapshot
  const running = agents.filter((a) => a.active).length
  const errors = agents.filter((a) => a.state === 'error').length
  const wakes = agents
    .map((a) => (a.next_wake_at ? Date.parse(a.next_wake_at) : Number.NaN))
    .filter((ts) => !Number.isNaN(ts) && ts > now)
  const nextWake = wakes.length ? Math.min(...wakes) : null
  const showWake = nextWake != null && nextWake - now <= 60 * 60 * 1000
  const wakeLabel = showWake && nextWake != null ? formatUntil(new Date(nextWake).toISOString(), now) : null
  const sourceVariant = source.mode === 'live' ? 'success' : source.mode === 'mock' ? 'warning' : 'destructive'
  const sourceLabel = source.mode === 'live' ? 'Live' : source.mode === 'mock' ? 'Mock data' : 'Unavailable'
  const version = instance.version ? `v${instance.version}` : null

  return (
    <header className="bg-card flex shrink-0 flex-wrap items-center gap-x-5 gap-y-2 rounded-xl border px-4 py-2">
      <div className="flex min-w-0 items-center gap-3">
        <div className="bg-brand text-brand-foreground grid size-9 shrink-0 place-items-center rounded-lg">
          <Activity className="size-5" />
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h1 className="text-base leading-tight font-semibold tracking-tight">NanoClaw</h1>
            <Tooltip>
              <TooltipTrigger asChild>
                <Badge variant={sourceVariant} className="cursor-default">
                  {sourceLabel}
                </Badge>
              </TooltipTrigger>
              <TooltipContent side="bottom">{source.detail || source.mode}</TooltipContent>
            </Tooltip>
            {connection !== 'connected' && (
              <Badge variant="outline" className="text-warning gap-1">
                {connection === 'reconnecting' ? <RotateCw className="size-3 animate-spin" /> : null}
                {connection === 'connecting' ? 'Connecting' : 'Reconnecting'}
              </Badge>
            )}
          </div>
          <div className="text-muted-foreground truncate text-xs">
            {instance.hostname ?? 'nanoclaw'}
            {version ? ` · ${version}` : ''}
          </div>
        </div>
      </div>

      <div className="hidden h-8 w-px bg-border sm:block" />

      <div className="flex flex-wrap items-center gap-x-6 gap-y-1">
        <Kpi
          label="Agents working"
          value={`${running}/${agents.length}`}
          valueClass={errors > 0 ? 'text-destructive' : running > 0 ? 'text-success' : undefined}
          hint={errors > 0 ? `${errors} agent(s) in error state` : 'Currently processing a turn'}
        />
        <Kpi
          label="Context peak"
          value={formatPercent(usage.peak_context_percent)}
          valueClass={
            usage.peak_context_percent != null && usage.peak_context_percent >= 95
              ? 'text-destructive'
              : usage.peak_context_percent != null && usage.peak_context_percent >= 85
                ? 'text-warning'
                : undefined
          }
          hint="Highest agent context-window usage today"
        />
        <Kpi
          label="Tokens today"
          value={formatTokens(usage.tokens_today.total)}
          hint={`Input ${formatTokens(usage.tokens_today.input)} · Output ${formatTokens(usage.tokens_today.output)} · Cache read ${formatTokens(usage.tokens_today.cache_read)}`}
        />
        <Kpi label="Est. cost today" value={formatCost(usage.cost_today_usd)} hint={usage.pricing_note || 'Estimated, not a bill'} />
        <button
          type="button"
          onClick={onOpenPending}
          className="hover:bg-muted -mx-1.5 flex flex-col items-start rounded-md px-1.5 py-0.5 leading-tight transition-colors"
          title="Decisions waiting on a human in NanoClaw"
        >
          <span className="text-muted-foreground text-[11px] font-medium tracking-wide uppercase">Decisions</span>
          <span className={pendingCount > 0 ? 'text-warning text-lg font-semibold tabular-nums' : 'text-lg font-semibold tabular-nums'}>
            {pendingCount}
          </span>
        </button>
        <div className="hidden items-center gap-x-5 2xl:flex">
          <Kpi
            label="Host CPU"
            value={system.cpu_percent == null ? '—' : `${system.cpu_percent.toFixed(0)}%`}
            hint={system.hostname ?? undefined}
          />
          <Kpi
            label="Memory"
            value={
              system.memory_used_mb != null && system.memory_total_mb
                ? `${Math.round((system.memory_used_mb / system.memory_total_mb) * 100)}%`
                : '—'
            }
            hint={
              system.memory_used_mb != null && system.memory_total_mb
                ? `${(system.memory_used_mb / 1024).toFixed(1)} / ${(system.memory_total_mb / 1024).toFixed(1)} GB`
                : undefined
            }
          />
        </div>
      </div>

      <div className="ml-auto flex items-center gap-2">
        {errors > 0 && (
          <Badge variant="destructive" className="gap-1">
            <TriangleAlert className="size-3" />
            {errors} error{errors > 1 ? 's' : ''}
          </Badge>
        )}
        {showWake && wakeLabel && (
          <Badge variant="outline" className="text-muted-foreground gap-1" title="Next scheduled agent wake">
            wake {wakeLabel}
          </Badge>
        )}
        <span className="text-muted-foreground font-mono text-sm tabular-nums" aria-label="Clock">
          {formatClock(now)}
        </span>
        <Button variant="ghost" size="icon" onClick={onToggleTheme} aria-label="Toggle light or dark theme" title="Toggle theme">
          {resolvedTheme === 'dark' ? <Sun className="size-4" /> : <Moon className="size-4" />}
        </Button>
        <Button variant="outline" size="sm" onClick={onOpenOps}>
          <SlidersHorizontal className="size-4" />
          Operations
        </Button>
      </div>
    </header>
  )
}
