import { fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { AttentionBanner } from './AttentionBanner'

describe('AttentionBanner', () => {
  it('renders nothing without alerts', () => {
    const { container } = render(<AttentionBanner alerts={[]} onOpen={vi.fn()} />)
    expect(container).toBeEmptyDOMElement()
  })

  it('shows the primary alert and extra count and opens details', () => {
    const onOpen = vi.fn()
    render(
      <AttentionBanner
        alerts={[
          { id: 'a', kind: 'approval', severity: 'warning', title: 'Add calendar MCP', detail: 'add_mcp_server' },
          { id: 'b', kind: 'error', severity: 'error', title: 'Delivery failed', detail: '' },
        ]}
        onOpen={onOpen}
      />,
    )
    expect(screen.getByRole('alert')).toHaveTextContent('Delivery failed')
    expect(screen.getByText('(+1 more alert)')).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    expect(onOpen).toHaveBeenCalled()
  })
})
