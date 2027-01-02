import { CheckCircle2, CircleHelp, CornerDownLeft, Info, MessageSquare, PackageCheck, ShieldAlert, TriangleAlert, Wrench } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import type { ActivityKind } from './types'

export const ACTIVITY_META: Record<ActivityKind, { label: string; icon: LucideIcon }> = {
  message: { label: 'Message', icon: MessageSquare },
  response: { label: 'Reply', icon: CornerDownLeft },
  tool: { label: 'Tool', icon: Wrench },
  delivery: { label: 'Delivery', icon: PackageCheck },
  approval: { label: 'Approval', icon: ShieldAlert },
  question: { label: 'Question', icon: CircleHelp },
  error: { label: 'Error', icon: TriangleAlert },
  system: { label: 'System', icon: Info },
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
