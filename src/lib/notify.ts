import type { Settings } from '../../shared/types'
import { api } from './api'

const SEEN_KEY = 'pcbm-notified-reminders'
const MAX_SEEN = 300

type SeenMap = Record<string, number>

function todayKey(): string {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function loadSeen(): SeenMap {
  try {
    const raw = window.localStorage.getItem(SEEN_KEY)
    const parsed = raw ? JSON.parse(raw) as SeenMap : {}
    return parsed && typeof parsed === 'object' ? parsed : {}
  } catch {
    return {}
  }
}

function saveSeen(seen: SeenMap): void {
  const entries = Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, MAX_SEEN)
  try {
    window.localStorage.setItem(SEEN_KEY, JSON.stringify(Object.fromEntries(entries)))
  } catch { /* ignore quota errors */ }
}

export function notificationSupported(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window
}

/**
 * 拉取工作台提醒，对尚未提醒过的条目弹出系统通知。
 * 同一条提醒（按日期 + 提醒 id）当天只弹一次，避免轮询重复打扰。
 */
export async function checkReminders(settings: Settings | null | undefined): Promise<void> {
  if (!settings?.desktop_notify_enabled) return
  if (!notificationSupported() || Notification.permission !== 'granted') return
  if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return
  try {
    const data = await api.dashboard()
    const day = todayKey()
    const seen = loadSeen()
    let changed = false
    for (const reminder of data.reminders.slice(0, 5)) {
      const key = `${day}:${reminder.id}`
      if (seen[key]) continue
      seen[key] = Date.now()
      changed = true
      const notification = new Notification(reminder.title, {
        body: reminder.detail,
        tag: key,
        icon: '/icon-260.png',
      })
      notification.onclick = () => {
        window.focus()
        window.location.assign(`/orders/${reminder.order_id}`)
        notification.close()
      }
    }
    if (changed) saveSeen(seen)
  } catch {
    /* 网络或权限异常时静默跳过，下次轮询再试 */
  }
}
