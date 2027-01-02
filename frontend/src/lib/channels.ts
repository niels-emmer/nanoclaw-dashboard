import { Globe, Hash, Mail, MessageCircle, MessageSquare, Send, Smartphone, Terminal, Webhook } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'

const ICONS: Record<string, LucideIcon> = {
  whatsapp: MessageCircle,
  matrix: MessageSquare,
  mobile: Smartphone,
  cli: Terminal,
  tasker: Webhook,
  telegram: Send,
  discord: Hash,
  slack: Hash,
  signal: MessageSquare,
  email: Mail,
  imessage: MessageCircle,
  sms: MessageSquare,
}

export function channelIcon(id: string): LucideIcon {
  return ICONS[id.toLowerCase()] ?? Globe
}

const CHANNEL_TONES: Record<string, string> = {
  whatsapp: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  matrix: 'bg-teal-500/15 text-teal-600 dark:text-teal-400',
  mobile: 'bg-sky-500/15 text-sky-600 dark:text-sky-400',
  cli: 'bg-slate-500/15 text-slate-600 dark:text-slate-300',
  tasker: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  telegram: 'bg-blue-500/15 text-blue-600 dark:text-blue-400',
  discord: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400',
  slack: 'bg-fuchsia-500/15 text-fuchsia-600 dark:text-fuchsia-400',
  signal: 'bg-violet-500/15 text-violet-600 dark:text-violet-400',
  email: 'bg-orange-500/15 text-orange-600 dark:text-orange-400',
  imessage: 'bg-green-500/15 text-green-600 dark:text-green-400',
  sms: 'bg-cyan-500/15 text-cyan-600 dark:text-cyan-400',
}

/** Soft colour tile for a channel type's icon. */
export function channelTone(id: string): string {
  return CHANNEL_TONES[id.toLowerCase()] ?? 'bg-muted text-muted-foreground'
}
