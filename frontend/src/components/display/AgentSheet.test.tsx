import { render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { AgentSheet } from './AgentSheet'
import { makeAgent } from '@/test/fixtures'

afterEach(() => {
  vi.unstubAllGlobals()
})

function stubFetch() {
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      const target = String(url)
      if (target.includes('/logs')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({ agent_id: 'ag-marvin', lines: [{ level: 'INFO', text: 'container started' }] }),
        })
      }
      if (target.includes('/tool-output')) {
        return Promise.resolve({
          ok: true,
          json: async () => ({
            agent_id: 'ag-marvin',
            name: 'tool_demo1',
            timestamp: '2026-12-31T09:55:00Z',
            excerpt: '$ ls -la',
          }),
        })
      }
      return Promise.resolve({ ok: true, json: async () => ({ agent_id: 'ag-marvin', messages: [] }) })
    }),
  )
}

describe('AgentSheet', () => {
  it('shows the task, tools, mounts, container log and latest tool output', async () => {
    stubFetch()
    render(<AgentSheet agent={makeAgent()} open onOpenChange={vi.fn()} />)
    expect(screen.getByText('Working on')).toBeInTheDocument()
    expect(screen.getByText('Can you check the weekly draft before publishing?')).toBeInTheDocument()
    expect(screen.getByText('Checking the weekly draft before publishing')).toBeInTheDocument()
    expect(screen.queryByText('Ship the AISI log update')).not.toBeInTheDocument()
    expect(screen.getByText('2 pending · 3 recurring')).toBeInTheDocument()
    expect(screen.getByText('atlas')).toBeInTheDocument()
    expect(screen.getByText('projects')).toBeInTheDocument()
    expect(await screen.findByText(/container started/)).toBeInTheDocument()
    expect(await screen.findByText('$ ls -la')).toBeInTheDocument()
  })
})
