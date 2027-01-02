import { act, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ActiveWork } from './ActiveWork'
import { makeAgent } from '@/test/fixtures'

describe('ActiveWork', () => {
  afterEach(() => {
    vi.useRealTimers()
  })

  it('shows a card per working agent with its tool and task and opens the agent', () => {
    const onAgentSelect = vi.fn()
    render(
      <ActiveWork
        agents={[
          makeAgent({ id: 'ag-marvin', label: 'Marvin' }),
          makeAgent({ id: 'ag-idle', label: 'Sleepy', active: false, state: 'idle', phase: null, current_tool: null }),
        ]}
        onAgentSelect={onAgentSelect}
      />,
    )
    expect(screen.getByText('Active work')).toBeInTheDocument()
    expect(screen.getByText('1 active')).toBeInTheDocument()
    expect(screen.getByText('Marvin')).toBeInTheDocument()
    expect(screen.getByText('Bash')).toBeInTheDocument()
    // The live excerpt (when present) is the main line; the latest request sits beneath.
    expect(screen.getByText('Checking the weekly draft before publishing')).toBeInTheDocument()
    expect(screen.getByText('Can you check the weekly draft before publishing?')).toBeInTheDocument()
    expect(screen.queryByText('Ship the AISI log update')).not.toBeInTheDocument()
    expect(screen.queryByText('Sleepy')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: /Marvin: Bash/ }))
    expect(onAgentSelect).toHaveBeenCalledWith('ag-marvin')
  })

  it('labels thinking and responding phases', () => {
    render(
      <ActiveWork
        agents={[
          makeAgent({
            id: 'ag-a',
            label: 'Alpha',
            active: true,
            phase: 'thinking',
            current_tool: null,
            task_title: null,
            task_request: null,
            task_excerpt: null,
          }),
          makeAgent({
            id: 'ag-b',
            label: 'Beta',
            active: true,
            phase: 'responding',
            current_tool: null,
            task_title: null,
            task_request: null,
            task_excerpt: null,
          }),
        ]}
        onAgentSelect={vi.fn()}
      />,
    )
    expect(screen.getByText('Thinking')).toBeInTheDocument()
    expect(screen.getByText('Responding')).toBeInTheDocument()
  })

  it('shows the empty state when no agent is working', () => {
    render(
      <ActiveWork
        agents={[makeAgent({ active: false, state: 'idle', phase: null, current_tool: null })]}
        onAgentSelect={vi.fn()}
      />,
    )
    expect(screen.getByText('No active tasks — agents are idle.')).toBeInTheDocument()
  })

  it('fades a finished task out before removing its card', () => {
    vi.useFakeTimers()
    const { rerender } = render(
      <ActiveWork
        agents={[
          makeAgent({ id: 'ag-a', label: 'Alpha' }),
          makeAgent({ id: 'ag-b', label: 'Beta' }),
        ]}
        onAgentSelect={vi.fn()}
      />,
    )
    expect(screen.getAllByRole('button')).toHaveLength(2)

    rerender(<ActiveWork agents={[makeAgent({ id: 'ag-a', label: 'Alpha' })]} onAgentSelect={vi.fn()} />)
    const fading = screen.getByRole('button', { name: /Beta/ })
    expect(fading).toHaveAttribute('data-state', 'exiting')
    // The fading card floats out of the grid so the live cards reflow at once.
    expect(fading).toHaveClass('absolute')
    expect(screen.getAllByRole('button')).toHaveLength(2)

    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(screen.queryByRole('button', { name: /Beta/ })).not.toBeInTheDocument()
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })

  it('revives a card that returns before its fade-out finishes', () => {
    vi.useFakeTimers()
    const alpha = [makeAgent({ id: 'ag-a', label: 'Alpha' })]
    const { rerender } = render(<ActiveWork agents={alpha} onAgentSelect={vi.fn()} />)
    rerender(<ActiveWork agents={[]} onAgentSelect={vi.fn()} />)
    expect(screen.getByRole('button', { name: /Alpha/ })).toHaveAttribute('data-state', 'exiting')
    rerender(<ActiveWork agents={alpha} onAgentSelect={vi.fn()} />)
    expect(screen.getByRole('button', { name: /Alpha/ })).toHaveAttribute('data-state', 'active')
    act(() => {
      vi.advanceTimersByTime(500)
    })
    expect(screen.getAllByRole('button')).toHaveLength(1)
  })
})
