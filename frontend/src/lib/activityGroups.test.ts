import { describe, expect, it } from 'vitest'
import { groupActivities, groupLabel } from './activityGroups'
import { makeActivity } from '@/test/fixtures'

describe('groupActivities', () => {
  it('keeps unique consecutive events as single rows', () => {
    const events = [
      makeActivity({ id: 'e1', summary: 'Check mail' }),
      makeActivity({ id: 'e2', summary: 'Reply sent' }),
    ]
    expect(groupActivities(events)).toEqual([
      { event: events[0], count: 1 },
      { event: events[1], count: 1 },
    ])
  })

  it('collapses consecutive identical events onto the newest one', () => {
    const events = [
      makeActivity({ id: 'e3', summary: 'Check mail', timestamp: '2026-12-31T10:00:09Z' }),
      makeActivity({ id: 'e2', summary: 'Check mail' }),
      makeActivity({ id: 'e1', summary: 'Check mail' }),
    ]
    const groups = groupActivities(events)
    expect(groups).toHaveLength(1)
    expect(groups[0].event.id).toBe('e3')
    expect(groups[0].count).toBe(3)
  })

  it('breaks the run on a different event and restarts the counter afterwards', () => {
    const events = [
      makeActivity({ id: 'e5', summary: 'Check mail' }),
      makeActivity({ id: 'e4', summary: 'Check mail' }),
      makeActivity({ id: 'e3', summary: 'Reply sent' }),
      makeActivity({ id: 'e2', summary: 'Check mail' }),
      makeActivity({ id: 'e1', summary: 'Check mail' }),
    ]
    expect(groupActivities(events).map((group) => [group.event.id, group.count])).toEqual([
      ['e5', 2],
      ['e3', 1],
      ['e2', 2],
    ])
  })

  it('does not collapse events that differ in a displayed field', () => {
    // Each event differs from its predecessor in exactly one displayed field.
    const events = [
      makeActivity({ id: 'e1', summary: 'Check mail', source: 'WhatsApp' }),
      makeActivity({ id: 'e2', summary: 'Check mail', source: 'Telegram' }),
      makeActivity({ id: 'e3', summary: 'Check mail', source: 'Telegram', kind: 'response' }),
      makeActivity({ id: 'e4', summary: 'Check mail', source: 'Telegram', kind: 'response', target: 'Other' }),
      makeActivity({
        id: 'e5',
        summary: 'Check mail',
        source: 'Telegram',
        kind: 'response',
        target: 'Other',
        tool: 'Bash',
      }),
    ]
    expect(groupActivities(events).map((group) => group.count)).toEqual([1, 1, 1, 1, 1])
  })

  it('does not collapse events whose summary is merely similar', () => {
    const events = [
      makeActivity({ id: 'e1', summary: 'Check mail' }),
      makeActivity({ id: 'e2', summary: 'Check mail ' }),
      makeActivity({ id: 'e3', summary: 'check mail' }),
    ]
    expect(groupActivities(events).map((group) => group.count)).toEqual([1, 1, 1])
  })
})

describe('groupLabel', () => {
  it('adds the counter only for repeats', () => {
    const event = makeActivity({ summary: 'Check mail' })
    expect(groupLabel({ event, count: 1 }, {})).toBe('Check mail')
    expect(groupLabel({ event, count: 12 }, {})).toBe('Check mail (12)')
  })

  it('combines the alias with the counter', () => {
    const event = makeActivity({ summary: 'Check mail' })
    const aliases = { 'Check mail': 'Mail check' }
    expect(groupLabel({ event, count: 1 }, aliases)).toBe('Mail check')
    expect(groupLabel({ event, count: 3 }, aliases)).toBe('Mail check (3)')
  })
})
