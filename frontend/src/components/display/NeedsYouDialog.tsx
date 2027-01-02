import { CircleHelp, MessagesSquare, ShieldAlert, UserPlus } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ScrollArea } from '@/components/ui/scroll-area'
import { formatAgo } from '@/lib/format'
import type { LucideIcon } from 'lucide-react'
import type { PendingDecision, PendingKind } from '@/lib/types'

interface Props {
  open: boolean
  onOpenChange: (open: boolean) => void
  pending: PendingDecision[]
  agentNames: Record<string, string>
  onOpenAgent: (agentId: string) => void
}

const KIND_META: Record<PendingKind, { label: string; icon: LucideIcon }> = {
  approval: { label: 'Approval', icon: ShieldAlert },
  question: { label: 'Question', icon: CircleHelp },
  channel: { label: 'Channel request', icon: MessagesSquare },
  sender: { label: 'New sender', icon: UserPlus },
}

function Expiry({ expiresAt, now }: { expiresAt: string; now: number }) {
  const then = Date.parse(expiresAt)
  if (Number.isNaN(then)) return null
  const remaining = then - now
  if (remaining <= 0) return <span className="text-destructive">expired</span>
  const mins = Math.floor(remaining / 60000)
  if (mins < 60) return <span className="text-warning">expires in {mins}m</span>
  const hours = Math.floor(mins / 60)
  return <span className="text-warning">expires in {hours}h</span>
}

export function NeedsYouDialog({ open, onOpenChange, pending, agentNames, onOpenAgent }: Props) {
  const now = Date.now()
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="text-base">
            Needs you ({pending.length})
          </DialogTitle>
          <DialogDescription>
            Waiting on a human in NanoClaw. This dashboard is read-only — approve or answer in NanoClaw itself.
          </DialogDescription>
        </DialogHeader>
        {pending.length === 0 ? (
          <p className="text-muted-foreground text-sm">Nothing is waiting on you.</p>
        ) : (
          <ScrollArea className="max-h-[60vh] pr-2">
            <ul className="space-y-2.5">
              {pending.map((item) => {
                const meta = KIND_META[item.kind] ?? KIND_META.approval
                const Icon = meta.icon
                const agentName = item.agent_id ? agentNames[item.agent_id] : null
                return (
                  <li key={item.id} className="bg-card rounded-lg border p-3">
                    <div className="mb-1 flex flex-wrap items-center gap-2">
                      <Badge variant="secondary" className="gap-1">
                        <Icon className="size-3" />
                        {meta.label}
                      </Badge>
                      <span className="text-sm font-medium">{item.title}</span>
                      <span className="text-muted-foreground ml-auto text-xs tabular-nums">
                        {formatAgo(item.created_at, now)}
                      </span>
                    </div>
                    {(item.detail || item.subject || item.source) && (
                      <div className="text-muted-foreground flex flex-wrap items-center gap-x-2 text-xs">
                        {item.source ? <span>{item.source}</span> : null}
                        {item.subject ? <span className="font-mono">{item.subject}</span> : null}
                        {item.detail ? <span className="break-words">{item.detail}</span> : null}
                      </div>
                    )}
                    {item.options.length > 0 && (
                      <ul className="mt-2 space-y-1">
                        {item.options.map((option) => (
                          <li key={option} className="bg-muted/40 rounded px-2 py-1 text-xs">
                            {option}
                          </li>
                        ))}
                      </ul>
                    )}
                    <div className="mt-2 flex items-center gap-2 text-xs">
                      {item.expires_at ? <Expiry expiresAt={item.expires_at} now={now} /> : null}
                      {agentName && item.agent_id ? (
                        <button
                          type="button"
                          onClick={() => onOpenAgent(item.agent_id as string)}
                          className="text-muted-foreground hover:text-foreground ml-auto underline-offset-2 hover:underline"
                        >
                          {agentName}
                        </button>
                      ) : null}
                    </div>
                  </li>
                )
              })}
            </ul>
          </ScrollArea>
        )}
      </DialogContent>
    </Dialog>
  )
}
