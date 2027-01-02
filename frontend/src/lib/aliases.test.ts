import { describe, expect, it } from 'vitest'
import { getAlias, parseAliases, resolveAlias } from './aliases'

describe('aliases', () => {
  it('parses valid maps and drops malformed entries', () => {
    expect(parseAliases(null)).toEqual({})
    expect(parseAliases('not json')).toEqual({})
    expect(parseAliases('["a"]')).toEqual({})
    expect(parseAliases('{"A":"B","bad":2,"":"x"}')).toEqual({ A: 'B' })
  })

  it('replaces only exact summary matches', () => {
    const aliases = { 'Check email': 'Email check' }
    expect(resolveAlias(aliases, 'Check email')).toBe('Email check')
    expect(resolveAlias(aliases, 'Check email (2)')).toBe('Check email (2)')
    expect(resolveAlias({}, 'Check email')).toBe('Check email')
  })

  it('does not treat prototype keys as aliases', () => {
    const aliases = parseAliases('{"__proto__":"x","constructor":"y"}')
    expect(Object.getPrototypeOf(aliases)).toBe(Object.prototype)
    expect(getAlias(aliases, '__proto__')).toBe('x')
    expect(getAlias(aliases, 'constructor')).toBe('y')
    expect(resolveAlias({}, 'constructor')).toBe('constructor')
    expect(resolveAlias({}, 'toString')).toBe('toString')
    expect(resolveAlias({}, '__proto__')).toBe('__proto__')
  })
})
