import { resolveAlias, type AliasMap } from './aliases'
import type { ActivityEvent } from './types'

export interface ActivityGroup {
  /** Newest event of the run — the row shows and opens this event. */
  event: ActivityEvent
  /** Number of consecutive identical events collapsed into this row. */
  count: number
}

/** Two events render identically when every displayed field matches. */
function isSameActivity(a: ActivityEvent, b: ActivityEvent): boolean {
  return (
    a.kind === b.kind &&
    a.source === b.source &&
    a.target === b.target &&
    a.summary === b.summary &&
    (a.tool ?? null) === (b.tool ?? null)
  )
}

/**
 * Collapse consecutive identical events into one row with a repeat count.
 * Input is newest-first (as streamed by `useDashboardStream`); a different
 * event between two identical ones starts a new run, so its counter restarts.
 */
export function groupActivities(events: ActivityEvent[]): ActivityGroup[] {
  const groups: ActivityGroup[] = []
  for (const event of events) {
    const last = groups[groups.length - 1]
    if (last && isSameActivity(last.event, event)) {
      last.count += 1
    } else {
      groups.push({ event, count: 1 })
    }
  }
  return groups
}

/** Row text: the alias for the summary, suffixed with "(nn)" for repeats. */
export function groupLabel(group: ActivityGroup, aliases: AliasMap): string {
  const label = resolveAlias(aliases, group.event.summary)
  return group.count > 1 ? `${label} (${group.count})` : label
}
