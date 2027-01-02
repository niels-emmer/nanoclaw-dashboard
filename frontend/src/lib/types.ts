export const SCHEMA_VERSION = '1.8.0'

export type AgentState = 'running' | 'idle' | 'error' | 'spinning_up' | 'unknown'
export type Liveness = 'alive' | 'stale' | 'unknown'
export type ActivityKind = 'message' | 'response' | 'tool' | 'delivery' | 'approval' | 'question' | 'error' | 'system'
export type SourceMode = 'live' | 'mock' | 'unavailable'
export type PendingKind = 'approval' | 'question' | 'channel' | 'sender'

export interface TokenTotals {
  input: number
  output: number
  cache_read: number
  cache_write: number
  total: number
}

export interface AgentSnapshot {
  id: string
  label: string
  folder?: string | null
  provider?: string | null
  model?: string | null
  state: AgentState
  active: boolean
  phase?: 'tool' | 'thinking' | 'responding' | null
  liveness: Liveness
  container_status?: string | null
  heartbeat_age_ms?: number | null
  current_tool?: string | null
  tool_elapsed_ms?: number | null
  context_tokens?: number | null
  context_limit: number
  context_percent?: number | null
  tokens_today: TokenTotals
  cost_today_usd?: number | null
  activity_count: number
  last_active?: string | null
  session_id?: string | null
  skills: string[]
  primary: boolean
  effort?: string | null
  mcp_servers: string[]
  mounts: string[]
  remote_commands_today: number
  remote_denied_today: number
  last_remote_command?: string | null
  last_remote_command_at?: string | null
  task_title?: string | null
  task_request?: string | null
  task_excerpt?: string | null
  compacting: boolean
  memory_files: number
  memory_updated_at?: string | null
  scheduled_pending: number
  next_wake_at?: string | null
  recurring_tasks: number
  retries: number
  config_drift: boolean
}

export interface ChannelBucket {
  id: string
  label: string
  count: number
  agent_ids: string[]
  active_agents: number
  policy?: string | null
  open?: boolean
  is_group?: boolean
  instance?: string | null
}

export interface TopologyEdge {
  source: string
  target: string
}

export interface Topology {
  channels: ChannelBucket[]
  edges: TopologyEdge[]
}

export interface Alert {
  id: string
  kind: string
  severity: 'warning' | 'error'
  title: string
  detail: string
  agent_id?: string | null
}

export interface UnregisteredSender {
  channel: string
  subject?: string | null
  reason: string
  messages: number
  first_seen?: string | null
  last_seen?: string | null
}

export interface ExposureSummary {
  unregistered_total: number
  unregistered_recent_24h: number
  unregistered_messages: number
  unregistered: UnregisteredSender[]
  open_channels: string[]
  owners: number
  admins: number
  users: number
  dm_mappings: number
  memberships: number
}

export interface PendingDecision {
  id: string
  kind: PendingKind
  title: string
  detail: string
  agent_id?: string | null
  source?: string | null
  subject?: string | null
  created_at?: string | null
  expires_at?: string | null
  options: string[]
}

export interface DeliverySummary {
  delivered_today: number
  failed_today: number
  success_percent?: number | null
  avg_latency_ms?: number | null
  turns_today: number
  turn_p50_ms?: number | null
  turn_p95_ms?: number | null
  scheduled_pending: number
  recurring_tasks: number
  next_wake_at?: string | null
}

export interface SourceStatus {
  mode: SourceMode
  ok: boolean
  detail: string
}

export interface InstanceInfo {
  name: string
  version?: string | null
  hostname?: string | null
  platform?: string | null
  upgrade_version?: string | null
  upgrade_at?: string | null
  schema_version?: number | null
  onecli_versions: Record<string, string>
}

export interface SystemHealth {
  hostname?: string | null
  nanoclaw_version?: string | null
  cpu_percent?: number | null
  memory_used_mb?: number | null
  memory_total_mb?: number | null
  disk_used_gb?: number | null
  disk_total_gb?: number | null
  active_sessions: number
  total_sessions: number
  uptime_seconds?: number | null
  circuit_breaker_at?: string | null
  breaker_attempt?: number | null
  backup_at?: string | null
  backup_age_days?: number | null
  error_log_bytes: number
  error_log_recent: number
}

export interface ModelUsage {
  model: string
  tokens: TokenTotals
  cost_usd: number
}

export interface UsageSummary {
  tokens_today: TokenTotals
  cost_today_usd: number
  cost_complete: boolean
  peak_context_percent?: number | null
  unknown_models: string[]
  pricing_note: string
  by_model: ModelUsage[]
}

export interface DashboardSnapshot {
  schema_version: string
  generated_at: string
  source: SourceStatus
  instance: InstanceInfo
  agents: AgentSnapshot[]
  topology: Topology
  usage: UsageSummary
  system: SystemHealth
  alerts: Alert[]
  pending: PendingDecision[]
  exposure: ExposureSummary
  delivery: DeliverySummary
}

export interface ActivityEvent {
  id: string
  timestamp: string
  kind: ActivityKind
  source: string
  target: string
  summary: string
  direction: 'in' | 'out'
  status: string
  agent_id?: string | null
  source_node?: string | null
  target_node?: string | null
  tool?: string | null
  duration_ms?: number | null
  attachments: number
}

export interface AgentLogsResponse {
  agent_id: string
  lines: LogLine[]
}

export interface AgentToolOutput {
  agent_id: string
  name: string
  timestamp: string
  excerpt: string
}

export interface LogLine {
  timestamp?: string | null
  level: string
  text: string
}

export interface AgentMessage {
  id: string
  timestamp?: string | null
  direction: 'in' | 'out'
  source: string
  target: string
  content: string
  status?: string | null
}

export interface ConfigFileMeta {
  path: string
  name: string
}

export interface ConfigGroup {
  id: string
  label: string
  files: ConfigFileMeta[]
}

export interface ConfigFileContent {
  path: string
  name: string
  content: string
}

export interface SnapshotFrame {
  type: 'snapshot'
  schema_version: string
  data: DashboardSnapshot
}

export interface ActivityFrame {
  type: 'activity'
  schema_version: string
  event: ActivityEvent
}

export type DashboardFrame = SnapshotFrame | ActivityFrame
