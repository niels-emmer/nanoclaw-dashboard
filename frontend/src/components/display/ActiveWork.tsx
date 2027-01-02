import { useEffect, useMemo, useRef, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Card, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { agentInitials, agentTone } from '@/lib/agentColors'
import { deriveActiveWork, workMeta, type ActiveWorkItem } from '@/lib/activeWork'
import { formatDuration } from '@/lib/format'
import { cn } from '@/lib/utils'
import type { AgentSnapshot } from '@/lib/types'

/** Fade-out runs slower than the CSS fade-in so departures read calmly. */
const EXIT_FADE_MS = 420

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  )
}

/** Frozen card rectangle (relative to the grid) while it fades out of flow. */
interface Ghost {
  left: number
  top: number
  width: number
  height: number
}

interface Entry {
  item: ActiveWorkItem
  exiting: boolean
  ghost?: Ghost
}

function sameItem(a: ActiveWorkItem, b: ActiveWorkItem): boolean {
  return (
    a.id === b.id &&
    a.agentId === b.agentId &&
    a.agentLabel === b.agentLabel &&
    a.phase === b.phase &&
    a.tool === b.tool &&
    a.title === b.title &&
    a.request === b.request &&
    a.excerpt === b.excerpt &&
    a.elapsedMs === b.elapsedMs
  )
}

function sameGhost(a?: Ghost, b?: Ghost): boolean {
  if (!a || !b) return a === b
  return a.left === b.left && a.top === b.top && a.width === b.width && a.height === b.height
}

function sameEntries(a: Entry[], b: Entry[]): boolean {
  return (
    a.length === b.length &&
    a.every(
      (entry, index) =>
        entry.exiting === b[index].exiting &&
        sameGhost(entry.ghost, b[index].ghost) &&
        sameItem(entry.item, b[index].item),
    )
  )
}

interface Props {
  agents: AgentSnapshot[]
  onAgentSelect: (agentId: string) => void
}

function WorkCard({
  entry,
  onSelect,
  buttonRef,
}: {
  entry: Entry
  onSelect: (agentId: string) => void
  buttonRef?: (element: HTMLButtonElement | null) => void
}) {
  const { item, exiting, ghost } = entry
  const meta = workMeta(item)
  const Icon = meta.icon
  return (
    <button
      ref={buttonRef}
      type="button"
      data-state={exiting ? 'exiting' : 'active'}
      aria-label={`${item.agentLabel}: ${meta.label}${item.title ? ` — ${item.title}` : ''}`}
      onClick={() => onSelect(item.agentId)}
      style={exiting && ghost ? { left: ghost.left, top: ghost.top, width: ghost.width, height: ghost.height } : undefined}
      className={cn(
        'bg-card focus-visible:ring-ring flex min-w-0 flex-col gap-1.5 rounded-lg border border-success/50 p-2.5 text-left transition-colors hover:border-foreground/30 focus-visible:ring-2 focus-visible:outline-none',
        exiting ? 'work-card-out pointer-events-none absolute z-10' : 'work-card-in relative',
      )}
    >
      <span className="flex items-center gap-1.5">
        <span
          className={cn('grid size-5 shrink-0 place-items-center rounded-md text-[10px] font-semibold', agentTone(item.agentId))}
          aria-hidden
        >
          {agentInitials(item.agentLabel)}
        </span>
        <span className="truncate text-sm font-semibold">{item.agentLabel}</span>
        {item.elapsedMs != null && (
          <span className="text-muted-foreground ml-auto shrink-0 font-mono text-[11px] tabular-nums">
            {formatDuration(item.elapsedMs)}
          </span>
        )}
      </span>
      <span className="flex min-w-0 items-center gap-1.5">
        <span className={cn('grid size-5 shrink-0 place-items-center rounded-md', meta.tone)} aria-hidden>
          <Icon className="size-3" />
        </span>
        <span className="truncate font-mono text-xs font-medium">{meta.label}</span>
        {item.phase === 'tool' && (
          <RefreshCw className="text-success size-3 shrink-0 motion-safe:animate-spin" aria-hidden />
        )}
      </span>
      {item.title || item.excerpt || item.request ? (
        <span className="min-w-0">
          <span className="block truncate text-xs font-medium">{item.excerpt ?? item.title ?? item.request}</span>
          {(item.request ?? (item.excerpt && item.title ? item.title : null)) && (
            <span className="text-muted-foreground block truncate text-[11px]">
              {item.request ?? item.title}
            </span>
          )}
        </span>
      ) : null}
    </button>
  )
}

export function ActiveWork({ agents, onAgentSelect }: Props) {
  const items = useMemo(() => deriveActiveWork(agents), [agents])
  const [entries, setEntries] = useState<Entry[]>([])
  const entriesRef = useRef<Entry[]>([])
  const timers = useRef(new Map<string, number>())
  const gridRef = useRef<HTMLDivElement>(null)
  const cardRefs = useRef(new Map<string, HTMLButtonElement>())

  useEffect(() => {
    const exitTimers = timers.current
    const nextById = new Map(items.map((item) => [item.id, item]))
    const prevIds = new Set(entriesRef.current.map((entry) => entry.item.id))
    const updated: Entry[] = []
    for (const entry of entriesRef.current) {
      const fresh = nextById.get(entry.item.id)
      if (fresh) {
        const timer = exitTimers.get(entry.item.id)
        if (timer !== undefined) {
          window.clearTimeout(timer)
          exitTimers.delete(entry.item.id)
        }
        updated.push({ item: fresh, exiting: false })
        continue
      }
      // Re-arm the exit timer whenever a fading card has none, so an entry can
      // never stay in state after its timer was cleared or lost.
      if (!exitTimers.has(entry.item.id)) {
        const delay = prefersReducedMotion() ? 0 : EXIT_FADE_MS
        exitTimers.set(entry.item.id, window.setTimeout(() => {
          exitTimers.delete(entry.item.id)
          const remaining = entriesRef.current.filter((kept) => kept.item.id !== entry.item.id)
          entriesRef.current = remaining
          setEntries(remaining)
        }, delay))
      }
      if (entry.exiting) {
        updated.push(entry)
        continue
      }
      // Lift the fading card out of the grid so the remaining cards reflow at
      // once and the panel height follows the live rows only.
      const element = cardRefs.current.get(entry.item.id)
      const grid = gridRef.current
      let ghost: Ghost | undefined
      if (element && grid) {
        const rect = element.getBoundingClientRect()
        const base = grid.getBoundingClientRect()
        ghost = {
          left: rect.left - base.left,
          top: rect.top - base.top,
          width: rect.width,
          height: rect.height,
        }
      }
      updated.push({ item: entry.item, exiting: true, ghost })
    }
    for (const item of items) {
      if (!prevIds.has(item.id)) updated.push({ item, exiting: false })
    }
    // Snapshots arrive every second; skip the state update when nothing changed.
    if (sameEntries(entriesRef.current, updated)) return
    entriesRef.current = updated
    setEntries(updated)
  }, [items])

  useEffect(() => {
    const exitTimers = timers.current
    return () => {
      for (const timer of exitTimers.values()) window.clearTimeout(timer)
      exitTimers.clear()
    }
  }, [])

  return (
    <Card className="flex min-h-0 max-lg:h-80 flex-col gap-0 overflow-hidden py-0 lg:max-h-[min(45vh,27rem)]">
      <CardHeader className="flex-row items-center justify-between gap-3 space-y-0 border-b px-4 py-3">
        <div className="min-w-0">
          <CardTitle className="flex items-center gap-2 text-sm font-semibold">
            <span className="bg-success size-2 shrink-0 rounded-full" aria-hidden />
            Active work
          </CardTitle>
          <CardDescription className="truncate text-xs">What each working agent is doing right now</CardDescription>
        </div>
        <span className="text-muted-foreground shrink-0 text-xs tabular-nums">{items.length} active</span>
      </CardHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div
          ref={gridRef}
          aria-label="Active work cards"
          className="relative grid min-h-[7.75rem] grid-cols-[repeat(auto-fill,minmax(220px,1fr))] gap-2 p-2"
        >
          {entries.every((entry) => entry.exiting) && (
            <p className="text-muted-foreground col-span-full grid min-h-14 place-items-center px-2 text-center text-sm">
              No active tasks — agents are idle.
            </p>
          )}
          {entries.map((entry) => (
            <WorkCard
              key={entry.item.id}
              entry={entry}
              onSelect={onAgentSelect}
              buttonRef={
                entry.exiting
                  ? undefined
                  : (element) => {
                      if (element) cardRefs.current.set(entry.item.id, element)
                      else cardRefs.current.delete(entry.item.id)
                    }
              }
            />
          ))}
        </div>
      </div>
    </Card>
  )
}
