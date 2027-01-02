import { act, renderHook } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { ALIASES_STORAGE_KEY } from '@/lib/aliases'
import { useAliases } from './useAliases'

describe('useAliases', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('sets, updates and removes aliases and persists them', () => {
    const { result } = renderHook(() => useAliases())
    act(() => result.current.setAlias('Check email', '  Email check  '))
    expect(result.current.aliases).toEqual({ 'Check email': 'Email check' })
    expect(JSON.parse(localStorage.getItem(ALIASES_STORAGE_KEY)!)).toEqual({ 'Check email': 'Email check' })

    act(() => result.current.setAlias('Check email', 'Mail check'))
    expect(result.current.aliases).toEqual({ 'Check email': 'Mail check' })

    act(() => result.current.removeAlias('Check email'))
    expect(result.current.aliases).toEqual({})
    expect(localStorage.getItem(ALIASES_STORAGE_KEY)).toBeNull()
  })

  it('loads persisted aliases and ignores malformed storage', () => {
    localStorage.setItem(ALIASES_STORAGE_KEY, JSON.stringify({ A: 'B' }))
    const loaded = renderHook(() => useAliases())
    expect(loaded.result.current.aliases).toEqual({ A: 'B' })

    localStorage.setItem(ALIASES_STORAGE_KEY, '{broken')
    const broken = renderHook(() => useAliases())
    expect(broken.result.current.aliases).toEqual({})
  })

  it('treats an empty or unchanged alias as removal', () => {
    const { result } = renderHook(() => useAliases())
    act(() => result.current.setAlias('Check email', '   '))
    expect(result.current.aliases).toEqual({})
    act(() => result.current.setAlias('Check email', 'Email check'))
    act(() => result.current.setAlias('Check email', 'Check email'))
    expect(result.current.aliases).toEqual({})
  })
})
