import { useEffect, useState } from 'react'

// Below the lg breakpoint (1024px) the wallboard switches to a compact,
// scrollable single-column layout. Keep this query in sync with the
// `@media (max-width: 1023.98px)` rule in index.css.
export const COMPACT_QUERY = '(max-width: 1023.98px)'

export function useCompactViewport() {
  const [compact, setCompact] = useState(
    () => typeof window !== 'undefined' && window.matchMedia(COMPACT_QUERY).matches,
  )

  useEffect(() => {
    const media = window.matchMedia(COMPACT_QUERY)
    const update = () => setCompact(media.matches)
    update()
    media.addEventListener('change', update)
    return () => media.removeEventListener('change', update)
  }, [])

  return compact
}
