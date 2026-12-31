export const config = {
  schemaVersion: '1.2.0',
  maxActivity: 200,
  apiBase: '',
}

export function wsUrl(): string {
  const custom = import.meta.env.VITE_BACKEND_WS_URL as string | undefined
  if (custom) return custom
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:'
  return `${proto}//${window.location.host}/ws/events`
}

export function apiUrl(path: string): string {
  return `${config.apiBase}${path}`
}
