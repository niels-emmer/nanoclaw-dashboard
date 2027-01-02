import {
  Brain,
  CircleHelp,
  CornerDownLeft,
  FilePen,
  FileText,
  FolderSearch,
  Globe,
  ListChecks,
  Search,
  Terminal,
  Wrench,
  type LucideIcon,
} from 'lucide-react'
import type { AgentSnapshot } from './types'

export type WorkPhase = 'tool' | 'thinking' | 'responding'

export interface ActiveWorkItem {
  /** Stable card key — one card per working agent. */
  id: string
  agentId: string
  agentLabel: string
  phase: WorkPhase
  tool: string | null
  title: string | null
  request: string | null
  excerpt: string | null
  elapsedMs: number | null
}

const TOOL_ICONS: Record<string, LucideIcon> = {
  bash: Terminal,
  patch: FilePen,
  applypatch: FilePen,
  edit: FilePen,
  write: FilePen,
  read: FileText,
  glob: FolderSearch,
  grep: Search,
  webfetch: Globe,
  websearch: Globe,
  task: ListChecks,
  question: CircleHelp,
}

const TOOL_TONE = 'bg-violet-500/15 text-violet-600 dark:text-violet-400'
const THINKING_TONE = 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400'
const RESPONDING_TONE = 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'

export function toolIcon(tool: string | null): LucideIcon {
  return (tool && TOOL_ICONS[tool.toLowerCase()]) || Wrench
}

export function workMeta(item: ActiveWorkItem): { icon: LucideIcon; label: string; tone: string } {
  if (item.phase === 'tool') {
    return { icon: toolIcon(item.tool), label: item.tool ?? 'Tool', tone: TOOL_TONE }
  }
  if (item.phase === 'responding') {
    return { icon: CornerDownLeft, label: 'Responding', tone: RESPONDING_TONE }
  }
  return { icon: Brain, label: 'Thinking', tone: THINKING_TONE }
}

/** One active-work card per currently working agent, in snapshot order. */
export function deriveActiveWork(agents: AgentSnapshot[]): ActiveWorkItem[] {
  const items: ActiveWorkItem[] = []
  for (const agent of agents) {
    if (!agent.active) continue
    const phase: WorkPhase = agent.phase === 'tool' || agent.phase === 'responding' ? agent.phase : 'thinking'
    const tool = phase === 'tool' ? agent.current_tool ?? null : null
    const taskTitle = agent.task_title?.trim() || null
    const taskRequest = agent.task_request?.trim() || null
    const taskExcerpt = agent.task_excerpt?.trim() || null
    items.push({
      id: agent.id,
      agentId: agent.id,
      agentLabel: agent.label,
      phase,
      tool,
      title: taskTitle ?? taskExcerpt,
      request: taskRequest,
      excerpt: taskTitle && taskExcerpt && taskExcerpt !== taskTitle ? taskExcerpt : null,
      elapsedMs: phase === 'tool' ? agent.tool_elapsed_ms ?? null : null,
    })
  }
  return items
}
