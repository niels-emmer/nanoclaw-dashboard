import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { NeedsYouDialog } from './NeedsYouDialog'
import { makePending } from '@/test/fixtures'

describe('NeedsYouDialog', () => {
  it('lists pending decisions with options and opens the agent', () => {
    const onOpenAgent = vi.fn()
    render(
      <NeedsYouDialog
        open
        onOpenChange={vi.fn()}
        pending={[
          makePending(),
          makePending({
            id: 'sender-1',
            kind: 'sender',
            title: 'New sender request',
            subject: '+31 6 12345678',
            agent_id: null,
            options: [],
          }),
        ]}
        agentNames={{ 'ag-marvin': 'Marvin' }}
        onOpenAgent={onOpenAgent}
      />,
    )
    expect(screen.getByText('Needs you (2)')).toBeInTheDocument()
    expect(screen.getByText('Retitle the release note?')).toBeInTheDocument()
    expect(screen.getByText('Keep it')).toBeInTheDocument()
    expect(screen.getByText('+31 6 12345678')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Marvin' }))
    expect(onOpenAgent).toHaveBeenCalledWith('ag-marvin')
  })

  it('shows an empty state', () => {
    render(
      <NeedsYouDialog open onOpenChange={vi.fn()} pending={[]} agentNames={{}} onOpenAgent={vi.fn()} />,
    )
    expect(screen.getByText('Nothing is waiting on you.')).toBeInTheDocument()
  })
})
