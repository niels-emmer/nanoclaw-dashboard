import { useMemo, useState } from 'react'
import { Inbox } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { ScrollArea } from '@/components/ui/scroll-area'
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { ACTIVITY_META, matchesFilter, type FeedFilter } from '@/lib/activityMeta'
import { groupActivities, groupLabel } from '@/lib/activityGroups'
import { type AliasMap } from '@/lib/aliases'
import { formatTime } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { ActivityEvent } from '@/lib/types'

interface Props {
  activities: ActivityEvent[]
  aliases: AliasMap
  onSelect: (event: ActivityEvent) => void
}

const FILTERS: Array<{ value: FeedFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'messages', label: 'Messages' },
  { value: 'tools', label: 'Tools' },
  { value: 'alerts', label: 'Alerts' },
]

export function ActivityFeed({ activities, aliases, onSelect }: Props) {
  const [filter, setFilter] = useState<FeedFilter>('all')
  // Group the rows the active tab shows, so events of another kind that are
  // hidden by the filter do not break a repeat run (a tool call between two
  // identical messages still shows as two rows in All, one "(nn)" row in Messages).
  const filtered = useMemo(() => {
    const matching = activities.filter((event) => matchesFilter(event.kind, filter))
    return groupActivities(matching).slice(0, 80)
  }, [activities, filter])

  return (
    <Card className="flex min-h-0 max-lg:h-[70dvh] flex-col gap-0 overflow-hidden py-0">
      <CardHeader className="flex-row items-center justify-between gap-3 space-y-0 border-b px-4 py-3">
        <div className="min-w-0">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <span className="bg-info size-2 shrink-0 rounded-full" aria-hidden />
            Live activity
          </CardTitle>
          <CardDescription className="truncate text-xs">Questions, replies, tools and alerts</CardDescription>
        </div>
        <Tabs value={filter} onValueChange={(value) => setFilter(value as FeedFilter)}>
          <TabsList className="h-8">
            {FILTERS.map((item) => (
              <TabsTrigger key={item.value} value={item.value} className="px-2.5 text-xs">
                {item.label}
              </TabsTrigger>
            ))}
          </TabsList>
        </Tabs>
      </CardHeader>
      <ScrollArea className="min-h-0 flex-1">
        <div role="log" aria-live="polite" aria-label="Live activity feed">
          {filtered.length === 0 ? (
            <div className="text-muted-foreground grid h-full min-h-40 place-items-center p-6 text-center text-sm">
              <div>
                <Inbox className="mx-auto mb-2 size-5 opacity-60" />
                <p>{activities.length === 0 ? 'Listening for activity…' : 'Nothing matches this filter.'}</p>
              </div>
            </div>
          ) : (
            filtered.map((group) => {
              const event = group.event
              const meta = ACTIVITY_META[event.kind]
              const Icon = meta.icon
              const isError = event.kind === 'error'
              const isApproval = event.kind === 'approval'
              return (
                <button
                  key={event.id}
                  type="button"
                  onClick={() => onSelect(event)}
                  className={cn(
                    'hover:bg-muted/50 focus-visible:bg-muted focus-visible:ring-ring flex w-full items-start gap-3 border-b px-4 py-2.5 text-left transition-colors last:border-b-0 focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset',
                    isError && 'bg-destructive/5',
                    isApproval && 'bg-warning/5',
                  )}
                >
                  <span
                    className={cn('mt-0.5 grid size-7 shrink-0 place-items-center rounded-md border border-transparent', meta.tone)}
                    aria-hidden
                  >
                    <Icon className="size-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-2">
                      <span className="text-muted-foreground min-w-0 flex-1 truncate text-xs">
                        <span className="text-foreground font-medium">{event.source}</span>
                        <span className="mx-1 opacity-60">→</span>
                        <span>{event.target}</span>
                      </span>
                      {event.kind === 'tool' && event.tool && (
                        <Badge
                          variant="outline"
                          className="h-4 shrink-0 border-violet-500/30 bg-violet-500/10 px-1 font-mono text-[10px] text-violet-600 dark:text-violet-400"
                        >
                          {event.tool}
                        </Badge>
                      )}
                      <time className="text-muted-foreground shrink-0 font-mono text-[11px] tabular-nums">
                        {formatTime(event.timestamp)}
                      </time>
                    </span>
                    <span
                      className={cn(
                        'mt-0.5 line-clamp-2 block text-sm leading-snug',
                        isError ? 'text-destructive' : 'text-foreground',
                      )}
                    >
                      {groupLabel(group, aliases)}
                    </span>
                  </span>
                </button>
              )
            })
          )}
        </div>
      </ScrollArea>
    </Card>
  )
}
