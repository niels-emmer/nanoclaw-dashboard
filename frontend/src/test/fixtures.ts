import type { ActivityEvent, AgentSnapshot, DashboardSnapshot, PendingDecision } from '@/lib/types'

export function makePending(overrides: Partial<PendingDecision> = {}): PendingDecision {
  return {
    id: 'question-1',
    kind: 'question',
    title: 'Retitle the release note?',
    detail: '2 choices',
    agent_id: 'ag-marvin',
    source: 'WhatsApp',
    subject: null,
    created_at: '2026-12-31T09:00:00Z',
    expires_at: null,
    options: ['Keep it', 'Shorter headline'],
    ...overrides,
  }
}

export function makeAgent(overrides: Partial<AgentSnapshot> = {}): AgentSnapshot {
  return {
    id: 'ag-marvin',
    label: 'Marvin',
    folder: 'main',
    provider: 'claude',
    model: 'claude-sonnet-4-5',
    state: 'running',
    active: true,
    phase: 'tool',
    liveness: 'alive',
    container_status: 'running',
    heartbeat_age_ms: 2000,
    current_tool: 'Bash',
    tool_elapsed_ms: 4000,
    context_tokens: 48000,
    context_limit: 200000,
    context_percent: 24,
    tokens_today: { input: 12000, output: 3000, cache_read: 40000, cache_write: 0, total: 55000 },
    cost_today_usd: 0.42,
    activity_count: 5,
    last_active: '2026-12-31T10:00:00Z',
    session_id: 'sess-1',
    skills: ['all'],
    primary: true,
    effort: 'high',
    mcp_servers: ['atlas', 'claimd'],
    mounts: ['projects'],
    remote_commands_today: 2,
    remote_denied_today: 0,
    last_remote_command: 'docker logs --tail 60 mcp-todolist',
    last_remote_command_at: '2026-12-31T09:55:00Z',
    task_title: 'Ship the AISI log update',
    task_excerpt: 'Checking the weekly draft before publishing',
    compacting: false,
    memory_files: 12,
    memory_updated_at: '2026-12-31T09:50:00Z',
    ...overrides,
  }
}

export function makeSnapshot(overrides: Partial<DashboardSnapshot> = {}): DashboardSnapshot {
  const agents = overrides.agents ?? [
    makeAgent(),
    makeAgent({
      id: 'ag-researcher',
      label: 'Researcher',
      primary: false,
      state: 'idle',
      active: false,
      phase: null,
      current_tool: null,
      tool_elapsed_ms: null,
      context_percent: 12,
      context_tokens: 24000,
      activity_count: 2,
    }),
  ]
  return {
    schema_version: '1.5.0',
    generated_at: '2026-12-31T10:00:05Z',
    source: overrides.source ?? { mode: 'live', ok: true, detail: 'reading nanoclaw' },
    instance: overrides.instance ?? { name: 'NanoClaw', version: '2.1.25', hostname: 'office-pc', platform: 'linux' },
    agents,
    topology: overrides.topology ?? {
      channels: [
        {
          id: 'whatsapp',
          label: 'WhatsApp',
          count: 31,
          agent_ids: ['ag-marvin'],
          active_agents: 1,
          policy: 'request_approval',
          open: false,
          is_group: true,
          instance: 'whatsapp',
        },
        { id: 'telegram', label: 'Telegram', count: 1, agent_ids: [], active_agents: 0, policy: 'public', open: true, is_group: false, instance: 'telegram' },
      ],
      edges: [{ source: 'ag-marvin', target: 'ag-researcher' }],
    },
    usage: overrides.usage ?? {
      tokens_today: { input: 24000, output: 6000, cache_read: 80000, cache_write: 0, total: 110000 },
      cost_today_usd: 0.84,
      cost_complete: true,
      peak_context_percent: 24,
      unknown_models: [],
      pricing_note: 'Estimated from public model rates; not a bill.',
      by_model: [],
    },
    system: overrides.system ?? {
      hostname: 'office-pc',
      nanoclaw_version: '2.1.25',
      cpu_percent: 22,
      memory_used_mb: 4096,
      memory_total_mb: 16384,
      disk_used_gb: 100,
      disk_total_gb: 500,
      active_sessions: 1,
      total_sessions: 2,
      uptime_seconds: 3600,
    },
    alerts: overrides.alerts ?? [],
    pending: overrides.pending ?? [],
    exposure: overrides.exposure ?? {
      unregistered_total: 0,
      unregistered_recent_24h: 0,
      unregistered_messages: 0,
      unregistered: [],
      open_channels: [],
      owners: 0,
      admins: 0,
      users: 0,
      dm_mappings: 0,
      memberships: 0,
    },
  }
}

export function makeActivity(overrides: Partial<ActivityEvent> = {}): ActivityEvent {
  return {
    id: 'evt-1',
    timestamp: '2026-12-31T10:00:04Z',
    kind: 'message',
    source: 'WhatsApp',
    target: 'Marvin',
    summary: 'Summarize the release notes',
    direction: 'in',
    status: 'info',
    agent_id: 'ag-marvin',
    ...overrides,
  }
}
