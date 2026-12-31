import { useCallback, useEffect, useState } from 'react'
import { apiUrl } from '@/lib/config'

export function useFetchJson<T>(path: string | null, refreshMs?: number) {
  const [data, setData] = useState<T | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [reloadKey, setReloadKey] = useState(0)

  const reload = useCallback(() => setReloadKey((k) => k + 1), [])

  useEffect(() => {
    if (!path) {
      setData(null)
      setError(null)
      return
    }
    const controller = new AbortController()
    let disposed = false
    const load = () => {
      setLoading(true)
      fetch(apiUrl(path), { signal: controller.signal })
        .then(async (res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`)
          return (await res.json()) as T
        })
        .then((json) => {
          if (disposed) return
          setData(json)
          setError(null)
        })
        .catch((err: unknown) => {
          if (disposed || (err instanceof DOMException && err.name === 'AbortError')) return
          setError(err instanceof Error ? err.message : 'Request failed')
        })
        .finally(() => {
          if (!disposed) setLoading(false)
        })
    }
    load()
    let timer: ReturnType<typeof setInterval> | null = null
    if (refreshMs) timer = setInterval(load, refreshMs)
    return () => {
      disposed = true
      controller.abort()
      if (timer) clearInterval(timer)
    }
  }, [path, refreshMs, reloadKey])

  return { data, loading, error, reload }
}
