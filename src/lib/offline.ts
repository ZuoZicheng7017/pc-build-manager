/** 离线写操作队列：断网时暂存安全的业务写请求，恢复联网后按顺序重放 */

export interface QueuedMutation {
  id: string
  method: string
  path: string
  body: string
  content_type: string
  created_at: string
}

const QUEUE_KEY = 'pcbm-offline-queue-v1'
const MAX_QUEUE = 100
const MUTATIONS = new Set(['POST', 'PUT', 'PATCH', 'DELETE'])
// 登录/会话/备份/导入导出等涉及凭证或大文件的请求不进入离线队列
const EXCLUDE = /^\/auth\/|^\/settings\/(backup|import|export)|^\/reports\/export/

export class OfflineQueuedError extends Error {
  constructor(message = '当前离线，操作已保存，联网后会自动同步') {
    super(message)
    this.name = 'OfflineQueuedError'
  }
}

export function offlineQueue(): QueuedMutation[] {
  try {
    const raw = localStorage.getItem(QUEUE_KEY)
    const parsed = raw ? JSON.parse(raw) : []
    return Array.isArray(parsed) ? parsed as QueuedMutation[] : []
  } catch {
    return []
  }
}

function saveQueue(items: QueuedMutation[]): void {
  try {
    localStorage.setItem(QUEUE_KEY, JSON.stringify(items))
  } catch { /* 存储不可用时静默降级 */ }
  window.dispatchEvent(new Event('offline-queue-change'))
}

export function isNetworkFailure(err: unknown): boolean {
  return typeof navigator !== 'undefined' && !navigator.onLine
    || err instanceof TypeError
    || (err instanceof Error && /Failed to fetch|NetworkError|网络错误/i.test(err.message))
}

export function canQueue(method: string, path: string, init?: RequestInit): boolean {
  if (!MUTATIONS.has(method.toUpperCase())) return false
  if (EXCLUDE.test(path)) return false
  if (init?.body instanceof Blob || init?.body instanceof FormData) return false
  return true
}

export function enqueueMutation(method: string, path: string, init?: RequestInit): void {
  const item: QueuedMutation = {
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 9)}`,
    method: method.toUpperCase(),
    path,
    body: typeof init?.body === 'string' ? init.body : '',
    content_type: init?.headers instanceof Headers
      ? (init.headers.get('Content-Type') || '')
      : String((init?.headers as Record<string, string> | undefined)?.['Content-Type'] ?? ''),
    created_at: new Date().toISOString(),
  }
  const items = [...offlineQueue(), item].slice(-MAX_QUEUE)
  saveQueue(items)
  window.dispatchEvent(new Event('offline-queued'))
}

/** 顺序重放队列；4xx 视为永久失败并丢弃，5xx 与网络错误保留待下次重试 */
export async function flushOfflineQueue(): Promise<{ synced: number; failed: number }> {
  const initial = offlineQueue()
  let synced = 0
  let failed = 0
  for (let i = 0; i < initial.length; i += 1) {
    const item = initial[i]
    let res: Response
    try {
      const headers: Record<string, string> = {}
      if (item.content_type) headers['Content-Type'] = item.content_type
      res = await fetch(`/api${item.path}`, {
        method: item.method,
        headers,
        body: item.body || undefined,
      })
    } catch {
      break // 网络仍未恢复，保留剩余队列
    }
    if (res.ok || res.status === 204) {
      synced += 1
      saveQueue(initial.slice(i + 1))
    } else if (res.status >= 400 && res.status < 500) {
      failed += 1
      saveQueue(initial.slice(i + 1))
    } else {
      break // 服务端错误，稍后重试
    }
  }
  if (synced || failed) window.dispatchEvent(new CustomEvent('offline-sync', { detail: { synced, failed } }))
  return { synced, failed }
}
