export type AliasMap = Record<string, string>

export const ALIASES_STORAGE_KEY = 'nanoclaw-aliases'

/** Keep only valid string→string pairs; malformed entries are dropped. */
export function sanitizeAliases(parsed: unknown): AliasMap {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
  const entries: Array<[string, string]> = []
  for (const [target, alias] of Object.entries(parsed as Record<string, unknown>)) {
    if (target && typeof alias === 'string' && alias) entries.push([target, alias])
  }
  return Object.fromEntries(entries)
}

/** Parse stored aliases defensively; malformed or non-string entries are dropped. */
export function parseAliases(raw: string | null): AliasMap {
  if (!raw) return {}
  try {
    return sanitizeAliases(JSON.parse(raw))
  } catch {
    return {}
  }
}

/** Own-property lookup so summary text such as "constructor" is not mistaken for an alias. */
export function getAlias(aliases: AliasMap, summary: string): string | undefined {
  return Object.hasOwn(aliases, summary) ? aliases[summary] : undefined
}

/** Exact-match replacement of an activity summary with its alias. */
export function resolveAlias(aliases: AliasMap, summary: string): string {
  return getAlias(aliases, summary) ?? summary
}
