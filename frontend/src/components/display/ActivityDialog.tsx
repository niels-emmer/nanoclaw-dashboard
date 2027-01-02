import { useId, useState, type FormEvent } from 'react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { ACTIVITY_META } from '@/lib/activityMeta'
import { getAlias, type AliasMap } from '@/lib/aliases'
import { formatTime } from '@/lib/format'
import type { ActivityEvent } from '@/lib/types'

interface Props {
  event: ActivityEvent | null
  aliases: AliasMap
  onClose: () => void
  onOpenAgent: (agentId: string) => void
  onSetAlias: (target: string, alias: string) => void
  onRemoveAlias: (target: string) => void
}

export function ActivityDialog({ event, aliases, onClose, onOpenAgent, onSetAlias, onRemoveAlias }: Props) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const inputId = useId()

  if (!event) return null

  const meta = ACTIVITY_META[event.kind]
  const target = event.summary
  const alias = getAlias(aliases, target)
  const displayed = alias ?? target

  const openEditor = () => {
    setDraft(alias ?? '')
    setEditing(true)
  }

  const closeEditor = () => {
    setEditing(false)
    setDraft('')
  }

  const handleSubmit = (submitEvent: FormEvent<HTMLFormElement>) => {
    submitEvent.preventDefault()
    const value = draft.trim()
    if (!value) return
    onSetAlias(target, value)
    closeEditor()
  }

  const handleRemove = () => {
    onRemoveAlias(target)
    closeEditor()
  }

  return (
    <Dialog open={!!event} onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <div className="flex items-center gap-2">
            <Badge variant={event.kind === 'error' ? 'destructive' : 'secondary'}>{meta.label}</Badge>
            <DialogTitle className="text-base">
              {event.source} → {event.target}
            </DialogTitle>
          </div>
          <DialogDescription className="font-mono text-xs">{formatTime(event.timestamp)}</DialogDescription>
        </DialogHeader>
        <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{displayed}</p>
        {event.tool && (
          <p className="text-muted-foreground font-mono text-xs">
            tool: {event.tool} · status: {event.status}
          </p>
        )}
        {event.attachments > 0 && (
          <p className="text-muted-foreground text-xs">
            {event.attachments} attachment{event.attachments === 1 ? '' : 's'}
          </p>
        )}
        {editing && (
          <form onSubmit={handleSubmit} className="space-y-2.5 rounded-lg border p-3">
            <div className="space-y-1">
              <label htmlFor={inputId} className="text-sm font-medium">
                Alias for this message
              </label>
              <p className="text-muted-foreground text-xs">
                Every message with this exact text is shown as the alias in the live activity stream.
              </p>
            </div>
            <div className="bg-muted text-muted-foreground max-h-24 overflow-y-auto rounded-md p-2 font-mono text-xs break-words whitespace-pre-wrap">
              {target}
            </div>
            <input
              id={inputId}
              value={draft}
              onChange={(changeEvent) => setDraft(changeEvent.target.value)}
              placeholder="Short label shown in the feed"
              className="border-input bg-background placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/50 h-8 w-full rounded-md border px-3 text-sm outline-none focus-visible:ring-[3px]"
              autoFocus
            />
            <div className="flex flex-wrap items-center justify-end gap-2">
              {alias && (
                <Button type="button" size="sm" variant="ghost" className="text-destructive hover:text-destructive mr-auto" onClick={handleRemove}>
                  Remove alias
                </Button>
              )}
              <Button type="button" size="sm" variant="outline" onClick={closeEditor}>
                Cancel
              </Button>
              <Button type="submit" size="sm" disabled={draft.trim().length === 0}>
                Save
              </Button>
            </div>
          </form>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          {event.agent_id && (
            <Button size="sm" variant="outline" onClick={() => onOpenAgent(event.agent_id!)}>
              Open agent
            </Button>
          )}
          <Button size="sm" variant="outline" aria-expanded={editing} onClick={() => (editing ? closeEditor() : openEditor())}>
            {alias ? 'Edit / remove alias' : 'Add alias'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  )
}
