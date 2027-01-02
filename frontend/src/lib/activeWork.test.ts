import { describe, expect, it } from 'vitest'
import { deriveActiveWork, toolIcon, workMeta } from './activeWork'
import { makeAgent } from '@/test/fixtures'
import { Brain, Terminal, Wrench } from 'lucide-react'

describe('deriveActiveWork', () => {
  it('keeps only working agents with their phase, tool and task', () => {
    const items = deriveActiveWork([
      makeAgent({
        id: 'ag-marvin',
        label: 'Marvin',
        active: true,
        phase: 'tool',
        current_tool: 'Bash',
        tool_elapsed_ms: 4000,
        task_title: 'Ship the release',
        task_request: 'Can you ship the release?',
        task_excerpt: 'Writing the changelog',
      }),
      makeAgent({
        id: 'ag-idle',
        label: 'Idle',
        active: false,
        state: 'idle',
        phase: null,
        current_tool: null,
      }),
    ])
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({
      id: 'ag-marvin',
      agentLabel: 'Marvin',
      phase: 'tool',
      tool: 'Bash',
      title: 'Ship the release',
      request: 'Can you ship the release?',
      excerpt: 'Writing the changelog',
      elapsedMs: 4000,
    })
  })

  it('falls back to thinking and drops tool data outside the tool phase', () => {
    const [item] = deriveActiveWork([
      makeAgent({
        active: true,
        phase: 'responding',
        current_tool: 'Bash',
        tool_elapsed_ms: 900,
        task_title: null,
        task_excerpt: 'Answering the question',
      }),
    ])
    expect(item.phase).toBe('responding')
    expect(item.tool).toBeNull()
    expect(item.elapsedMs).toBeNull()
    // No task title: the excerpt becomes the single task line (not repeated).
    expect(item.title).toBe('Answering the question')
    expect(item.excerpt).toBeNull()
  })

  it('maps phases to labels and tool icons', () => {
    const [tool] = deriveActiveWork([makeAgent({ active: true, phase: 'tool', current_tool: 'bash' })])
    expect(workMeta(tool)).toMatchObject({ label: 'bash', icon: Terminal })
    expect(toolIcon('Unknown Tool')).toBe(Wrench)
    expect(toolIcon(null)).toBe(Wrench)
    const [thinking] = deriveActiveWork([makeAgent({ active: true, phase: null })])
    expect(workMeta(thinking)).toMatchObject({ label: 'Thinking', icon: Brain })
  })
})
