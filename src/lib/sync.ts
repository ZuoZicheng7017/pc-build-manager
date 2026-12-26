export interface SyncChange {
  scope: string
  origin: string
  at: number
  online: number
}

const CLIENT_ID = (() => {
  try {
    return crypto.randomUUID()
  } catch {
    return `c-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
  }
})()

let source: EventSource | null = null
let reloadTimer: number | null = null
let reconnect: (() => void) | null = null

export function syncClientId(): string {
  return CLIENT_ID
}

export function onlineClients(): number {
  return Number(localStorage.getItem('pcbm:online-clients') || 1)
}

function scheduleReload(): void {
  if (reloadTimer !== null) window.clearTimeout(reloadTimer)
  reloadTimer = window.setTimeout(() => {
    reloadTimer = null
    window.dispatchEvent(new Event('api-reload'))
  }, 120)
}

/** 建立到服务端的 SSE 长连接，其他设备/标签页写入数据时自动触发界面刷新 */
export function startSync(): void {
  if (source || typeof EventSource === 'undefined') return
  const connect = () => {
    source?.close()
    source = new EventSource(`/api/events?clientId=${encodeURIComponent(CLIENT_ID)}`)
    const onPresence = (e: Event) => {
      try {
        const data = JSON.parse((e as MessageEvent).data) as { online?: number }
        if (typeof data.online === 'number') {
          localStorage.setItem('pcbm:online-clients', String(data.online))
          window.dispatchEvent(new CustomEvent('sync-online', { detail: { online: data.online } }))
        }
      } catch { /* ignore */ }
    }
    source.addEventListener('hello', onPresence)
    source.addEventListener('presence', onPresence)
    source.addEventListener('change', (e) => {
      try {
        const data = JSON.parse((e as MessageEvent).data) as SyncChange
        if (typeof data.online === 'number') {
          localStorage.setItem('pcbm:online-clients', String(data.online))
          window.dispatchEvent(new CustomEvent('sync-online', { detail: { online: data.online } }))
        }
        if (data.origin && data.origin === CLIENT_ID) return
        window.dispatchEvent(new CustomEvent('data-changed', { detail: data }))
        scheduleReload()
      } catch { /* ignore */ }
    })
  }
  connect()
  reconnect = connect
  window.addEventListener('online', connect)
}

export function stopSync(): void {
  source?.close()
  source = null
  if (reconnect) window.removeEventListener('online', reconnect)
  reconnect = null
}
