import { ShieldAlert, TriangleAlert, XIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'
import type { Alert } from '@/lib/types'

interface Props {
  alerts: Alert[]
  onOpen: () => void
  onOpenPending?: () => void
  onOpenAgent?: (agentId: string) => void
  onOpenLogs?: () => void
  onDismiss?: (alertId: string) => void
  agentIds?: string[]
}

export function AttentionBanner({ alerts, onOpen, onOpenPending, onOpenAgent, onOpenLogs, onDismiss, agentIds }: Props) {
  if (alerts.length === 0) return null
  const hasError = alerts.some((a) => a.severity === 'error')
  const primary = alerts.find((a) => a.severity === 'error') ?? alerts[0]
  const extra = alerts.length - 1
  const agentId = primary.agent_id
  const knownAgent = agentId != null && (agentIds === undefined || agentIds.includes(agentId))
  const showOpenAgent = Boolean(knownAgent && onOpenAgent)
  const showViewLogs = primary.kind === 'log' && Boolean(onOpenLogs)
  const showOpenPending = primary.kind === 'pending' && Boolean(onOpenPending)
  return (
    <div
      className={
        hasError
          ? 'border-destructive/40 bg-destructive/10 flex shrink-0 items-center gap-3 rounded-lg border px-4 py-2'
          : 'border-warning/40 bg-warning/10 flex shrink-0 items-center gap-3 rounded-lg border px-4 py-2'
      }
    >
      <span
        className={cn(
          'grid size-7 shrink-0 place-items-center rounded-md',
          hasError ? 'bg-destructive/15 text-destructive' : 'bg-warning/20 text-warning',
        )}
      >
        {hasError ? <ShieldAlert className="size-4" /> : <TriangleAlert className="size-4" />}
      </span>
      <div role="alert" className="min-w-0 flex-1">
        <span className="text-sm font-medium">{primary.title}</span>
        {primary.detail ? <span className="text-muted-foreground ml-2 text-sm">— {primary.detail}</span> : null}
        {extra > 0 && (
          <span className="text-muted-foreground ml-2 text-sm">
            (+{extra} more alert{extra > 1 ? 's' : ''})
          </span>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {showOpenPending ? (
          <Button size="sm" variant="outline" onClick={() => onOpenPending?.()}>
            Review
          </Button>
        ) : null}
        {showOpenAgent && agentId ? (
          <Button size="sm" variant="outline" onClick={() => onOpenAgent?.(agentId)}>
            Open agent
          </Button>
        ) : null}
        {showViewLogs ? (
          <Button size="sm" variant="outline" onClick={onOpenLogs}>
            View logs
          </Button>
        ) : null}
        <Button size="sm" variant="ghost" onClick={onOpen}>
          Details
        </Button>
        {onDismiss ? (
          <Button
            size="sm"
            variant="ghost"
            className="px-2"
            aria-label="Dismiss notice"
            title="Dismiss notice"
            onClick={() => onDismiss(primary.id)}
          >
            <XIcon className="size-4" />
          </Button>
        ) : null}
      </div>
    </div>
  )
}
