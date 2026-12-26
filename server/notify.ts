import { db, getSettingsMap, nowIso, writeSetting } from './db'
import { listAccounts, tenantFor } from './accounts'
import { runWithTenant } from './context'
import { logger } from './logger'

export type NotifyEvent = 'created' | 'appointment' | 'completed' | 'payment' | 'reminder' | 'test'

export interface NotifyConfig {
  enabled: boolean
  events: Record<'created' | 'appointment' | 'completed' | 'payment' | 'reminder', boolean>
  reminder_lead_minutes: number
  wecom_webhook: string
  custom_webhook: string
  mp_app_id: string
  mp_app_secret: string
  mp_template_id: string
  mp_openids: string
}

export function getNotifyConfig(): NotifyConfig {
  const m = getSettingsMap()
  return {
    enabled: m.notify_enabled === '1',
    events: {
      created: m.notify_event_created !== '0',
      appointment: m.notify_event_appointment !== '0',
      completed: m.notify_event_completed !== '0',
      payment: m.notify_event_payment !== '0',
      reminder: m.notify_event_reminder === '1',
    },
    reminder_lead_minutes: Math.min(1440, Math.max(5, Number(m.notify_reminder_lead_minutes) || 60)),
    wecom_webhook: m.notify_wecom_webhook || '',
    custom_webhook: m.notify_custom_webhook || '',
    mp_app_id: m.notify_mp_app_id || '',
    mp_app_secret: m.notify_mp_app_secret || '',
    mp_template_id: m.notify_mp_template_id || '',
    mp_openids: m.notify_mp_openids || '',
  }
}

export function saveNotifyConfig(input: Partial<Omit<NotifyConfig, 'events'>> & { events?: Partial<NotifyConfig['events']> }): NotifyConfig {
  if (input.enabled !== undefined) writeSetting('notify_enabled', input.enabled ? '1' : '0')
  if (input.events) {
    for (const [key, value] of Object.entries(input.events)) {
      writeSetting(`notify_event_${key}`, value ? '1' : '0')
    }
  }
  const strings: (keyof NotifyConfig)[] = [
    'wecom_webhook', 'custom_webhook', 'mp_app_id', 'mp_app_secret', 'mp_template_id', 'mp_openids',
  ]
  for (const key of strings) {
    const value = input[key]
    if (typeof value === 'string') writeSetting(`notify_${key}`, value.trim())
  }
  if (input.reminder_lead_minutes !== undefined) {
    const minutes = Math.min(1440, Math.max(5, Math.round(Number(input.reminder_lead_minutes) || 60)))
    writeSetting('notify_reminder_lead_minutes', String(minutes))
  }
  return getNotifyConfig()
}

export function listPushLogs(limit = 50): unknown[] {
  return db.prepare('SELECT * FROM push_logs ORDER BY id DESC LIMIT ?').all(Math.min(200, Math.max(1, limit)))
}

function logPush(channel: string, event: NotifyEvent, title: string, status: 'ok' | 'error', response: string): void {
  try {
    db.prepare('INSERT INTO push_logs (channel, event, title, status, response, created_at) VALUES (?, ?, ?, ?, ?, ?)')
      .run(channel, event, title, status, response.slice(0, 500), nowIso())
  } catch { /* 推送日志失败不应影响主流程 */ }
}

async function postJson(url: string, payload: unknown): Promise<string> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8000),
  })
  const text = (await res.text()).slice(0, 500)
  if (!res.ok) throw new Error(`HTTP ${res.status}: ${text}`)
  return text
}

const tokenCache = new Map<string, { token: string; expiresAt: number }>()

async function mpAccessToken(appId: string, secret: string): Promise<string> {
  const key = `${appId}:${secret}`
  const cached = tokenCache.get(key)
  if (cached && cached.expiresAt > Date.now()) return cached.token
  const url = `https://api.weixin.qq.com/cgi-bin/token?grant_type=client_credential&appid=${encodeURIComponent(appId)}&secret=${encodeURIComponent(secret)}`
  const res = await fetch(url, { signal: AbortSignal.timeout(8000) })
  const body = await res.json() as { access_token?: string; expires_in?: number; errmsg?: string }
  if (!body.access_token) throw new Error(body.errmsg || '获取公众号 access_token 失败')
  tokenCache.set(key, { token: body.access_token, expiresAt: Date.now() + ((body.expires_in || 7200) - 200) * 1000 })
  return body.access_token
}

async function sendWecom(cfg: NotifyConfig, event: NotifyEvent, title: string, content: string): Promise<void> {
  const text = `【装机管家】${title}\n${content}`
  const res = await postJson(cfg.wecom_webhook, { msgtype: 'text', text: { content: text } })
  let parsed = ''
  try { parsed = (JSON.parse(res) as { errmsg?: string }).errmsg || '' } catch { parsed = res }
  if (parsed && parsed !== 'ok') throw new Error(parsed)
  logPush('企业微信机器人', event, title, 'ok', parsed || 'sent')
}

async function sendCustom(cfg: NotifyConfig, event: NotifyEvent, title: string, content: string): Promise<void> {
  const res = await postJson(cfg.custom_webhook, { title: `装机管家 · ${title}`, content, event })
  logPush('自定义 Webhook', event, title, 'ok', res || 'sent')
}

async function sendWechatMp(cfg: NotifyConfig, event: NotifyEvent, title: string, content: string, extraOpenid?: string): Promise<void> {
  const openids = Array.from(new Set([
    ...cfg.mp_openids.split(/[,，\s]+/).map((s) => s.trim()).filter(Boolean),
    ...(extraOpenid ? [extraOpenid] : []),
  ]))
  if (!openids.length) return
  const token = await mpAccessToken(cfg.mp_app_id, cfg.mp_app_secret)
  const url = `https://api.weixin.qq.com/cgi-bin/message/template/send?access_token=${encodeURIComponent(token)}`
  const lines = content.split('\n').filter(Boolean)
  const data = {
    first: { value: `【装机管家】${title}` },
    keyword1: { value: lines[0] || title },
    keyword2: { value: lines[1] || '' },
    keyword3: { value: lines.slice(2).join(' / ') || '' },
    remark: { value: '详情请登录装机管家查看' },
  }
  for (const openid of openids) {
    const res = await postJson(url, { touser: openid, template_id: cfg.mp_template_id, data })
    let parsed = ''
    try {
      const j = JSON.parse(res) as { errcode?: number; errmsg?: string }
      parsed = `errcode=${j.errcode ?? 0} ${j.errmsg || ''}`
      if (j.errcode && j.errcode !== 0) throw new Error(parsed)
    } catch (err) {
      if (err instanceof Error && err.message.startsWith('errcode=')) throw err
      parsed = res
    }
    logPush('微信公众号模板消息', event, title, 'ok', parsed)
  }
}

/** 非阻塞推送：任一渠道失败只写日志，不影响工单/收款主流程 */
export function notifyOrderEvent(event: Exclude<NotifyEvent, 'test'>, payload: {
  orderNo: string
  customer: string
  detail: string
  openid?: string
}): void {
  const cfg = getNotifyConfig()
  if (!cfg.enabled || !cfg.events[event]) return
  const titles: Record<Exclude<NotifyEvent, 'test'>, string> = {
    created: '新工单已创建',
    appointment: '上门预约提醒',
    completed: '工单已验收完成',
    payment: '收款已登记',
    reminder: '上门预约即将开始',
  }
  const title = titles[event]
  const content = `工单：${payload.orderNo}\n客户：${payload.customer}\n${payload.detail}`
  const jobs: Promise<void>[] = []
  if (cfg.wecom_webhook) jobs.push(sendWecom(cfg, event, title, content))
  if (cfg.custom_webhook) jobs.push(sendCustom(cfg, event, title, content))
  if (cfg.mp_app_id && cfg.mp_app_secret && cfg.mp_template_id && (cfg.mp_openids || payload.openid)) {
    jobs.push(sendWechatMp(cfg, event, title, content, payload.openid))
  }
  for (const job of jobs) {
    void job.catch((err) => {
      logPush('推送失败', event, title, 'error', err instanceof Error ? err.message : String(err))
    })
  }
}

export async function sendTestNotify(): Promise<{ channels: number; errors: string[] }> {
  const cfg = getNotifyConfig()
  const title = '推送测试'
  const content = '这是一条来自装机管家的测试消息，说明推送通道已配置成功。'
  const jobs: { name: string; run: () => Promise<void> }[] = []
  if (cfg.wecom_webhook) jobs.push({ name: '企业微信机器人', run: () => sendWecom(cfg, 'test', title, content) })
  if (cfg.custom_webhook) jobs.push({ name: '自定义 Webhook', run: () => sendCustom(cfg, 'test', title, content) })
  if (cfg.mp_app_id && cfg.mp_app_secret && cfg.mp_template_id && cfg.mp_openids) {
    jobs.push({ name: '微信公众号模板消息', run: () => sendWechatMp(cfg, 'test', title, content) })
  }
  const errors: string[] = []
  await Promise.allSettled(jobs.map(async (job) => {
    try { await job.run() } catch (err) {
      const msg = err instanceof Error ? err.message : String(err)
      errors.push(`${job.name}：${msg}`)
      logPush(job.name, 'test', title, 'error', msg)
    }
  }))
  if (!jobs.length) return { channels: 0, errors: ['尚未配置任何推送通道'] }
  return { channels: jobs.length, errors }
}

function parseAppointment(value: string): number {
  let s = value.trim().replace('T', ' ')
  if (/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(s)) s += ':00'
  else if (/^\d{4}-\d{2}-\d{2}$/.test(s)) s += ' 00:00:00'
  return Date.parse(s.replace(' ', 'T'))
}

interface UpcomingAppointment {
  id: number
  order_no: string
  appointment_at: string
  customer_name: string
  address: string
  reminder_sent: boolean
}

function upcomingAppointments(leadMinutes: number): UpcomingAppointment[] {
  const rows = db.prepare(`
    SELECT o.id, o.order_no, o.appointment_at, o.address, c.name AS customer_name
    FROM orders o JOIN customers c ON c.id = o.customer_id
    WHERE o.deleted_at = '' AND o.appointment_at <> '' AND o.status NOT IN ('cancelled', 'completed')
    ORDER BY o.appointment_at
  `).all() as Omit<UpcomingAppointment, 'reminder_sent'>[]
  const now = Date.now()
  const window = leadMinutes * 60_000
  const sentRows = db.prepare('SELECT order_id, appointment_at FROM appointment_reminders').all() as
    { order_id: number; appointment_at: string }[]
  const sentMap = new Map(sentRows.map((r) => [r.order_id, r.appointment_at]))
  return rows.filter((row) => {
    const at = parseAppointment(row.appointment_at)
    return !Number.isNaN(at) && at > now && at <= now + window
  }).map((row) => ({ ...row, reminder_sent: sentMap.get(row.id) === row.appointment_at }))
}

/** 扫描当前账户即将开始的预约，按「工单 + 预约时间」去重发送定时提醒 */
export function runAppointmentReminderSweep(): { scanned: number; sent: number } {
  const cfg = getNotifyConfig()
  if (!cfg.enabled || !cfg.events.reminder) return { scanned: 0, sent: 0 }
  const upcoming = upcomingAppointments(cfg.reminder_lead_minutes)
  let sent = 0
  for (const row of upcoming) {
    if (row.reminder_sent) continue
    notifyOrderEvent('reminder', {
      orderNo: row.order_no,
      customer: row.customer_name,
      detail: `预约时间：${row.appointment_at}${row.address ? `\n上门地址：${row.address}` : ''}`,
    })
    db.prepare(`
      INSERT INTO appointment_reminders (order_id, appointment_at, sent_at) VALUES (?, ?, ?)
      ON CONFLICT(order_id) DO UPDATE SET appointment_at = excluded.appointment_at, sent_at = excluded.sent_at
    `).run(row.id, row.appointment_at, nowIso())
    sent++
  }
  return { scanned: upcoming.length, sent }
}

export function listUpcomingReminders(): { lead_minutes: number; enabled: boolean; items: UpcomingAppointment[] } {
  const cfg = getNotifyConfig()
  return {
    lead_minutes: cfg.reminder_lead_minutes,
    enabled: cfg.enabled && cfg.events.reminder,
    items: upcomingAppointments(cfg.reminder_lead_minutes),
  }
}

/** 每 5 分钟扫描一次所有活跃账户，避免页面未打开时漏发预约提醒 */
export function startReminderLoop(): void {
  const tick = () => {
    for (const account of listAccounts()) {
      if (account.status !== 'active' || account.role === 'engineer') continue
      try {
        runWithTenant(tenantFor(account), () => runAppointmentReminderSweep())
      } catch (err) {
        logger.error('[notify] 预约提醒扫描失败', { account: account.username, error: err instanceof Error ? err.message : String(err) })
      }
    }
  }
  setTimeout(tick, 20_000).unref()
  setInterval(tick, 5 * 60 * 1000).unref()
}
