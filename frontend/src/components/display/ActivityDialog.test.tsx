import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { ActivityDialog } from './ActivityDialog'
import { makeActivity } from '@/test/fixtures'

function setup(overrides: Partial<Parameters<typeof ActivityDialog>[0]> = {}) {
  const props: Parameters<typeof ActivityDialog>[0] = {
    event: makeActivity({ id: 'evt-1', kind: 'message', summary: 'Check ProtonMail inbox', agent_id: 'ag-marvin' }),
    aliases: {},
    onClose: vi.fn(),
    onOpenAgent: vi.fn(),
    onSetAlias: vi.fn(),
    onRemoveAlias: vi.fn(),
    ...overrides,
  }
  render(<ActivityDialog {...props} />)
  return props
}

describe('ActivityDialog', () => {
  it('offers Add alias next to Open agent and saves a new alias', () => {
    const props = setup()
    expect(screen.getByText('Check ProtonMail inbox')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Open agent' })).toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Add alias' }))
    const input = screen.getByLabelText('Alias for this message')
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()

    fireEvent.change(input, { target: { value: 'Mail check' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(props.onSetAlias).toHaveBeenCalledWith('Check ProtonMail inbox', 'Mail check')
    expect(screen.queryByLabelText('Alias for this message')).not.toBeInTheDocument()
  })

  it('shows the substituted message and edits its alias', () => {
    const props = setup({ aliases: { 'Check ProtonMail inbox': 'Mail check' } })
    expect(screen.getByText('Mail check')).toBeInTheDocument()
    expect(screen.queryByText('Check ProtonMail inbox')).not.toBeInTheDocument()

    fireEvent.click(screen.getByRole('button', { name: 'Edit / remove alias' }))
    const input = screen.getByLabelText('Alias for this message')
    expect(input).toHaveValue('Mail check')

    fireEvent.change(input, { target: { value: 'Email check' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save' }))
    expect(props.onSetAlias).toHaveBeenCalledWith('Check ProtonMail inbox', 'Email check')
  })

  it('removes an existing alias', () => {
    const props = setup({ aliases: { 'Check ProtonMail inbox': 'Mail check' } })
    fireEvent.click(screen.getByRole('button', { name: 'Edit / remove alias' }))
    fireEvent.click(screen.getByRole('button', { name: 'Remove alias' }))
    expect(props.onRemoveAlias).toHaveBeenCalledWith('Check ProtonMail inbox')
  })

  it('cancels the alias editor without saving', () => {
    const props = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Add alias' }))
    fireEvent.change(screen.getByLabelText('Alias for this message'), { target: { value: 'Mail check' } })
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByLabelText('Alias for this message')).not.toBeInTheDocument()
    expect(props.onSetAlias).not.toHaveBeenCalled()
  })

  it('keeps Add alias available when the event has no agent', () => {
    setup({ event: makeActivity({ id: 'evt-2', summary: 'Check ProtonMail inbox', agent_id: null }) })
    expect(screen.queryByRole('button', { name: 'Open agent' })).not.toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Add alias' })).toBeInTheDocument()
  })

  it('opens the agent from the dialog', () => {
    const props = setup()
    fireEvent.click(screen.getByRole('button', { name: 'Open agent' }))
    expect(props.onOpenAgent).toHaveBeenCalledWith('ag-marvin')
  })
})
