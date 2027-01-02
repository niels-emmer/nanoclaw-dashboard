import { useState } from 'react'
import { Activity } from 'lucide-react'
import { DisplayHeader } from '@/components/display/DisplayHeader'
import { AttentionBanner } from '@/components/display/AttentionBanner'
import { RoutingFlow } from '@/components/display/RoutingFlow'
import { ActivityFeed } from '@/components/display/ActivityFeed'
import { ActiveWork } from '@/components/display/ActiveWork'
import { ActivityDialog } from '@/components/display/ActivityDialog'
import { AgentSheet } from '@/components/display/AgentSheet'
import { NeedsYouDialog } from '@/components/display/NeedsYouDialog'
import { OpsDialog } from '@/components/ops/OpsDialog'
import { Skeleton } from '@/components/ui/skeleton'
import { useAliases } from '@/hooks/useAliases'
import { useDismissedAlerts } from '@/hooks/useDismissedAlerts'
import { useDashboardStream } from '@/hooks/useDashboardStream'
import { useNow } from '@/hooks/useNow'
import { useTheme } from '@/hooks/useTheme'
import type { ActivityEvent } from '@/lib/types'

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
  const { aliases, setAlias, removeAlias } = useAliases()
  const { dismissed: dismissedAlerts, dismiss: dismissAlert, restore: restoreAlert } = useDismissedAlerts()
  const now = useNow(1000)
  const [opsOpen, setOpsOpen] = useState(false)
  const [opsTab, setOpsTab] = useState('overview')
  const [needsYouOpen, setNeedsYouOpen] = useState(false)
  const [selectedAgentId, setSelectedAgentId] = useState<string | null>(null)
  const [selectedActivity, setSelectedActivity] = useState<ActivityEvent | null>(null)

  if (!snapshot) return <LoadingScreen />

  const selectedAgent = selectedAgentId ? snapshot.agents.find((agent) => agent.id === selectedAgentId) ?? null : null
  const pending = snapshot.pending ?? []
  const visibleAlerts = snapshot.alerts.filter((alert) => !dismissedAlerts.includes(alert.id))
  const agentNames = Object.fromEntries(snapshot.agents.map((agent) => [agent.id, agent.label]))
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
        pendingCount={pending.length}
        onOpenPending={() => setNeedsYouOpen(true)}
        onToggleTheme={toggleTheme}
        onOpenOps={() => openOps()}
      />
      <AttentionBanner
        alerts={visibleAlerts}
        onOpen={() => openOps()}
        onOpenPending={() => setNeedsYouOpen(true)}
        onOpenAgent={(id) => setSelectedAgentId(id)}
        onOpenLogs={() => openOps('logs')}
        onDismiss={dismissAlert}
        agentIds={snapshot.agents.map((agent) => agent.id)}
      />
      <main className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <RoutingFlow
          snapshot={snapshot}
          activities={activities}
          selectedAgentId={selectedAgentId}
          onAgentSelect={(id) => setSelectedAgentId(id)}
        />
        <div className="grid min-h-0 grid-cols-1 gap-3 lg:grid-rows-[minmax(0,1fr)_auto]">
          <ActivityFeed activities={activities} aliases={aliases} onSelect={(event) => setSelectedActivity(event)} />
          <ActiveWork agents={snapshot.agents} onAgentSelect={(id) => setSelectedAgentId(id)} />
        </div>
      </main>

      <AgentSheet
        agent={selectedAgent}
        open={!!selectedAgent}
        onOpenChange={(open) => {
          if (!open) setSelectedAgentId(null)
        }}
      />
      <OpsDialog
        open={opsOpen}
        onOpenChange={setOpsOpen}
        snapshot={snapshot}
        tab={opsTab}
        onTabChange={setOpsTab}
        dismissedAlerts={dismissedAlerts}
        onRestoreAlert={restoreAlert}
      />
      <NeedsYouDialog
        open={needsYouOpen}
        onOpenChange={setNeedsYouOpen}
        pending={pending}
        agentNames={agentNames}
        onOpenAgent={(id) => {
          setNeedsYouOpen(false)
          setSelectedAgentId(id)
        }}
      />
      <ActivityDialog
        key={selectedActivity?.id ?? 'closed'}
        event={selectedActivity}
        aliases={aliases}
        onClose={() => setSelectedActivity(null)}
        onOpenAgent={(id) => {
          setSelectedActivity(null)
          setSelectedAgentId(id)
        }}
        onSetAlias={setAlias}
        onRemoveAlias={removeAlias}
      />
    </div>
  )
}
