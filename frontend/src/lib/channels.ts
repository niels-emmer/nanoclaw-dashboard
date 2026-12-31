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
