import { CheckCircle2, CircleHelp, CornerDownLeft, Info, MessageSquare, PackageCheck, ShieldAlert, TriangleAlert, Wrench } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ActivityKind } from './types'

export const ACTIVITY_META: Record<ActivityKind, { label: string; icon: LucideIcon; tone: string }> = {
  message: { label: 'Message', icon: MessageSquare, tone: 'bg-blue-500/15 text-blue-600 dark:text-blue-400' },
  response: { label: 'Reply', icon: CornerDownLeft, tone: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' },
  tool: { label: 'Tool', icon: Wrench, tone: 'bg-violet-500/15 text-violet-600 dark:text-violet-400' },
  delivery: { label: 'Delivery', icon: PackageCheck, tone: 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-400' },
  approval: { label: 'Approval', icon: ShieldAlert, tone: 'bg-amber-500/15 text-amber-600 dark:text-amber-400' },
  question: { label: 'Question', icon: CircleHelp, tone: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400' },
  error: { label: 'Error', icon: TriangleAlert, tone: 'bg-red-500/15 text-red-600 dark:text-red-400' },
  system: { label: 'System', icon: Info, tone: 'bg-slate-500/15 text-slate-600 dark:text-slate-300' },
}

export type FeedFilter = 'all' | 'messages' | 'tools' | 'alerts'

export function matchesFilter(kind: ActivityKind, filter: FeedFilter): boolean {
  if (filter === 'all') return true
  if (filter === 'messages') return kind === 'message' || kind === 'response'
  if (filter === 'tools') return kind === 'tool'
  return kind === 'error' || kind === 'approval' || kind === 'question' || kind === 'delivery'
}

export function statusIcon(kind: ActivityKind): LucideIcon {
  return kind === 'response' ? CheckCircle2 : ACTIVITY_META[kind].icon
}
