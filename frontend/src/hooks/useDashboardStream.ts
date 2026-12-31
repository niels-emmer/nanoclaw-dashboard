import { useEffect, useRef, useState } from 'react'
import { apiUrl, config, wsUrl } from '@/lib/config'
import type { ActivityEvent, DashboardFrame, DashboardSnapshot } from '@/lib/types'

export type ConnectionState = 'connecting' | 'connected' | 'reconnecting'

export function useDashboardStream() {
  const [snapshot, setSnapshot] = useState<DashboardSnapshot | null>(null)
  const [activities, setActivities] = useState<ActivityEvent[]>([])
  const [connection, setConnection] = useState<ConnectionState>('connecting')
  const retryRef = useRef(0)

  useEffect(() => {
    let disposed = false
    let ws: WebSocket | null = null
    let timer: ReturnType<typeof setTimeout> | null = null

    fetch(apiUrl('/api/state'))
      .then((res) => (res.ok ? res.json() : null))
      .then((data: DashboardSnapshot | null) => {
        if (!disposed && data && data.schema_version) setSnapshot(data)
      })
      .catch(() => {})

    const connect = () => {
      if (disposed) return
      try {
        ws = new WebSocket(wsUrl())
      } catch {
        scheduleReconnect()
        return
      }
      ws.onopen = () => {
        retryRef.current = 0
        setConnection('connected')
      }
      ws.onmessage = (event) => {
        try {
          const frame = JSON.parse(event.data) as DashboardFrame
          if (frame.type === 'snapshot') {
            setSnapshot(frame.data)
          } else if (frame.type === 'activity') {
            setActivities((prev) => {
              if (prev.some((item) => item.id === frame.event.id)) return prev
              return [frame.event, ...prev].slice(0, config.maxActivity)
            })
          }
        } catch {
          // ignore malformed frame
        }
      }
      ws.onclose = () => {
        if (disposed) return
        setConnection('reconnecting')
        scheduleReconnect()
      }
      ws.onerror = () => {
        ws?.close()
      }
    }

    const scheduleReconnect = () => {
      if (disposed) return
      const delay = Math.min(5000, 800 * 2 ** retryRef.current)
      retryRef.current += 1
      timer = setTimeout(connect, delay)
    }

    connect()
    return () => {
      disposed = true
      if (timer) clearTimeout(timer)
      if (ws) {
        ws.onclose = null
        ws.onmessage = null
        ws.onerror = null
        ws.close()
      }
    }
  }, [])

  return { snapshot, activities, connection }
}
