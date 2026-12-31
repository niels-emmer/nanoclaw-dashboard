import { ShieldAlert, TriangleAlert } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { Alert } from '@/lib/types'

interface Props {
  alerts: Alert[]
  onOpen: () => void
}

export function AttentionBanner({ alerts, onOpen }: Props) {
  if (alerts.length === 0) return null
  const hasError = alerts.some((a) => a.severity === 'error')
  const primary = alerts.find((a) => a.severity === 'error') ?? alerts[0]
  const extra = alerts.length - 1
  return (
    <div
      role="alert"
      className={
        hasError
          ? 'border-destructive/40 bg-destructive/10 flex shrink-0 items-center gap-3 rounded-lg border px-4 py-2'
          : 'border-warning/40 bg-warning/10 flex shrink-0 items-center gap-3 rounded-lg border px-4 py-2'
      }
    >
      {hasError ? (
        <ShieldAlert className="text-destructive size-4 shrink-0" />
      ) : (
        <TriangleAlert className="text-warning size-4 shrink-0" />
      )}
      <div className="min-w-0 flex-1">
        <span className="text-sm font-medium">{primary.title}</span>
        {primary.detail ? <span className="text-muted-foreground ml-2 text-sm">— {primary.detail}</span> : null}
        {extra > 0 && (
          <span className="text-muted-foreground ml-2 text-sm">
            (+{extra} more alert{extra > 1 ? 's' : ''})
          </span>
        )}
      </div>
      <Button size="sm" variant="ghost" onClick={onOpen}>
        Details
      </Button>
    </div>
  )
}
