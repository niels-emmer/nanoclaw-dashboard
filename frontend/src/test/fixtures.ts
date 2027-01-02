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
    schema_version: '1.3.0',
    generated_at: '2026-12-31T10:00:05Z',
    source: overrides.source ?? { mode: 'live', ok: true, detail: 'reading nanoclaw' },
    instance: overrides.instance ?? { name: 'NanoClaw', version: '2.1.25', hostname: 'office-pc', platform: 'linux' },
    agents,
    topology: overrides.topology ?? {
      channels: [{ id: 'whatsapp', label: 'WhatsApp', count: 31, agent_ids: ['ag-marvin'], active_agents: 1 }],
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
