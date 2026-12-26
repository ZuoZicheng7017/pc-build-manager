import { z } from 'zod'
import { HttpError, queryInt, readJson, sendJson, validate, type Router } from '../http'
import { getNotifyConfig, listPushLogs, listUpcomingReminders, runAppointmentReminderSweep, saveNotifyConfig, sendTestNotify } from '../notify'

const configSchema = z.object({
  enabled: z.boolean().optional(),
  events: z.object({
    created: z.boolean().optional(),
    appointment: z.boolean().optional(),
    completed: z.boolean().optional(),
    payment: z.boolean().optional(),
    reminder: z.boolean().optional(),
  }).optional(),
  reminder_lead_minutes: z.coerce.number().int().min(5).max(1440).optional(),
  wecom_webhook: z.string().trim().max(500).optional(),
  custom_webhook: z.string().trim().max(500).optional(),
  mp_app_id: z.string().trim().max(100).optional(),
  mp_app_secret: z.string().trim().max(200).optional(),
  mp_template_id: z.string().trim().max(100).optional(),
  mp_openids: z.string().trim().max(1000).optional(),
})

function isHttpUrl(url: string): boolean {
  try {
    const u = new URL(url)
    return u.protocol === 'https:' || u.protocol === 'http:'
  } catch { return false }
}

export function registerNotifyRoutes(router: Router): void {
  router.get('/api/notify/config', (ctx) => {
    sendJson(ctx.res, getNotifyConfig())
  })
  router.put('/api/notify/config', async (ctx) => {
    const body = validate(configSchema, await readJson(ctx.req))
    for (const key of ['wecom_webhook', 'custom_webhook'] as const) {
      const url = body[key] ?? ''
      const localHttp = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(url)
      if (url && (!isHttpUrl(url) || (!url.startsWith('https://') && !localHttp))) {
        throw new HttpError(422, `${key === 'wecom_webhook' ? '企业微信机器人' : '自定义 Webhook'}地址格式不正确（需 https://，本地调试可用 http://127.0.0.1）`)
      }
    }
    sendJson(ctx.res, saveNotifyConfig(body))
  })
  router.get('/api/notify/logs', (ctx) => {
    sendJson(ctx.res, listPushLogs(queryInt(ctx.url, 'limit', 50, 1, 200)))
  })
  router.get('/api/notify/reminders', (ctx) => {
    sendJson(ctx.res, listUpcomingReminders())
  })
  router.post('/api/notify/reminders/run', (ctx) => {
    sendJson(ctx.res, runAppointmentReminderSweep())
  })
  router.post('/api/notify/test', async (ctx) => {
    sendJson(ctx.res, await sendTestNotify())
  })
}
