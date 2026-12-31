import { useState } from 'react'
import { Activity } from 'lucide-react'
import { DisplayHeader } from '@/components/display/DisplayHeader'
import { AttentionBanner } from '@/components/display/AttentionBanner'
import { RoutingFlow } from '@/components/display/RoutingFlow'
import { ActivityFeed } from '@/components/display/ActivityFeed'
import { AgentSheet } from '@/components/display/AgentSheet'
import { OpsDialog } from '@/components/ops/OpsDialog'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Skeleton } from '@/components/ui/skeleton'
import { useDashboardStream } from '@/hooks/useDashboardStream'
import { useNow } from '@/hooks/useNow'
import { useTheme } from '@/hooks/useTheme'
import { ACTIVITY_META } from '@/lib/activityMeta'
import { formatTime } from '@/lib/format'
import type { ActivityEvent } from '@/lib/types'

function ActivityDialog({
  event,
  onClose,
  onOpenAgent,
}: {
  event: ActivityEvent | null
  onClose: () => void
  onOpenAgent: (agentId: string) => void
}) {
  if (!event) return null
  const meta = ACTIVITY_META[event.kind]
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
        <p className="text-sm leading-relaxed break-words whitespace-pre-wrap">{event.summary}</p>
        {event.tool && (
          <p className="text-muted-foreground font-mono text-xs">
            tool: {event.tool} · status: {event.status}
          </p>
        )}
        {event.agent_id && (
          <div className="flex justify-end">
            <Button size="sm" variant="outline" onClick={() => onOpenAgent(event.agent_id!)}>
              Open agent
            </Button>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function LoadingScreen() {
  return (
    <div className="flex h-full flex-col gap-3 p-3">
      <Skeleton className="h-16 w-full rounded-xl" />
      <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <Skeleton className="h-full w-full rounded-xl" />
        <Skeleton className="h-full w-full rounded-xl" />
      </div>
      <div className="text-muted-foreground flex items-center justify-center gap-2 text-sm">
        <Activity className="size-4 animate-pulse" />
        Connecting to NanoClaw dashboard…
      </div>
    </div>
  )
}

export default function App() {
  const { snapshot, activities, connection } = useDashboardStream()
  const { resolved, toggleTheme } = useTheme()
  const now = useNow(1000)
  const [opsOpen, setOpsOpen] = useState(false)
  const [opsTab, setOpsTab] = useState('overview')
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null)
  const [selectedActivity, setSelectedActivity] = useState<ActivityEvent | null>(null)

  if (!snapshot) return <LoadingScreen />

  const selectedAgent = selectedAgentId ? snapshot.agents.find((agent) => agent.id === selectedAgentId) ?? null : null
  const openOps = (tab = 'overview') => {
    setOpsTab(tab)
    setOpsOpen(true)
  }

  return (
    <div className="bg-background flex h-full flex-col gap-3 overflow-hidden p-3">
      <DisplayHeader
        snapshot={snapshot}
        connection={connection}
        now={now}
        resolvedTheme={resolved}
        onToggleTheme={toggleTheme}
        onOpenOps={() => openOps()}
      />
      <AttentionBanner
        alerts={snapshot.alerts}
        onOpen={() => openOps()}
        onOpenAgent={(id) => setSelectedAgentId(id)}
        onOpenLogs={() => openOps('logs')}
        agentIds={snapshot.agents.map((agent) => agent.id)}
      />
      <main className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <RoutingFlow
          snapshot={snapshot}
          activities={activities}
          selectedAgentId={selectedAgentId}
          onAgentSelect={(id) => setSelectedAgentId(id)}
        />
        <ActivityFeed activities={activities} onSelect={(event) => setSelectedActivity(event)} />
      </main>

      <AgentSheet
        agent={selectedAgent}
        open={!!selectedAgent}
        onOpenChange={(open) => {
          if (!open) setSelectedAgentId(null)
        }}
      />
      <OpsDialog open={opsOpen} onOpenChange={setOpsOpen} snapshot={snapshot} tab={opsTab} onTabChange={setOpsTab} />
      <ActivityDialog
        event={selectedActivity}
        onClose={() => setSelectedActivity(null)}
        onOpenAgent={(id) => {
          setSelectedActivity(null)
          setSelectedAgentId(id)
        }}
      />
    </div>
  )
}
