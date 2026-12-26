import fs from 'node:fs'
import path from 'node:path'
import { createReadStream } from 'node:fs'
import { z } from 'zod'
import { DATA_DIR, UPLOAD_DIR, db, getSettingsMap, nowIso, writeSetting } from '../db'
import { HttpError, readJson, sendJson, validate, type Ctx, type Router } from '../http'
import { currentTenant } from '../context'
import { BACKUP_DIR, createBackupZip, runAutoBackup } from '../backup'
import { exportShares, getAccount, importShares, storageAccountId } from '../accounts'
import { sniffMediaMime } from '../helpers'
import type { QuoteTemplate, Settings } from '../../shared/types'

const PROCESS_STARTED_AT = new Date(Date.now() - process.uptime() * 1000).toISOString()

const settingsSchema = z.object({
  shop_name: z.string().trim().max(100).optional(),
  shop_phone: z.string().trim().max(40).optional(),
  shop_address: z.string().trim().max(200).optional(),
  shop_logo: z.string().trim().max(300).optional(),
  default_travel_fee_cents: z.coerce.number().int().min(0).max(100_000_000).optional(),
  default_warranty_months: z.coerce.number().int().min(0).max(240).optional(),
  default_labor_fee_cents: z.coerce.number().int().min(0).max(100_000_000).optional(),
  auto_backup_enabled: z.boolean().optional(),
  auto_backup_retention: z.coerce.number().int().min(1).max(60).optional(),
  ui_mode: z.enum(['full', 'service']).optional(),
  desktop_notify_enabled: z.boolean().optional(),
  quote_template: z.enum(['classic', 'minimal', 'detailed']).optional(),
  quote_note: z.string().trim().max(2000).optional(),
  map_provider: z.enum(['tencent', 'amap', 'baidu', 'tianditu']).optional(),
  map_key: z.string().trim().max(200).optional(),
  invoice_verify_url: z.string().trim().max(500).optional(),
  invoice_verify_token: z.string().trim().max(300).optional(),
})

const EXPORT_TABLES = [
  'staff', 'customers', 'customer_addresses', 'parts', 'part_prices', 'stock_movements',
  'templates', 'template_items', 'service_items', 'orders', 'order_items', 'order_services',
  'order_payments', 'order_media', 'order_logs', 'purchase_orders', 'purchase_order_items',
  'purchase_payments', 'purchase_returns', 'purchase_return_items', 'purchase_invoices', 'push_logs', 'settings',
]

const LOGO_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
}

function currentSettings(): Settings {
  const m = getSettingsMap()
  const template: QuoteTemplate = m.quote_template === 'minimal' || m.quote_template === 'detailed' ? m.quote_template : 'classic'
  return {
    shop_name: m.shop_name,
    shop_phone: m.shop_phone,
    shop_address: m.shop_address,
    shop_logo: m.shop_logo || '',
    default_travel_fee_cents: Number(m.default_travel_fee_cents),
    default_warranty_months: Number(m.default_warranty_months),
    default_labor_fee_cents: Number(m.default_labor_fee_cents),
    auto_backup_enabled: m.auto_backup_enabled !== '0',
    auto_backup_retention: Number(m.auto_backup_retention || 7),
    last_auto_backup_at: m.last_auto_backup_at || '',
    ui_mode: m.ui_mode === 'service' ? 'service' : 'full',
    desktop_notify_enabled: m.desktop_notify_enabled === '1',
    quote_template: template,
    quote_note: m.quote_note || '',
    map_provider: m.map_provider === 'amap' || m.map_provider === 'baidu' || m.map_provider === 'tianditu' ? m.map_provider : 'tencent',
    map_key: m.map_key || '',
    invoice_verify_url: m.invoice_verify_url || '',
    invoice_verify_token: m.invoice_verify_token || '',
  }
}

function getSettings(ctx: Ctx): void {
  const data = currentSettings()
  if (currentTenant()?.staffScope) {
    // 员工账号只需界面展示与开单默认值，不暴露自动备份等系统级配置
    sendJson(ctx.res, {
      shop_name: data.shop_name,
      shop_phone: data.shop_phone,
      shop_address: data.shop_address,
      shop_logo: data.shop_logo,
      default_travel_fee_cents: data.default_travel_fee_cents,
      default_warranty_months: data.default_warranty_months,
      default_labor_fee_cents: data.default_labor_fee_cents,
      ui_mode: data.ui_mode,
      desktop_notify_enabled: data.desktop_notify_enabled,
      quote_template: data.quote_template,
      quote_note: data.quote_note,
    })
    return
  }
  sendJson(ctx.res, data)
}

function updateSettings(ctx: Ctx): Promise<void> | void {
  return (async () => {
    const b = validate(settingsSchema, await readJson(ctx.req))
    if (b.invoice_verify_url) {
      const local = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(b.invoice_verify_url)
      if (!b.invoice_verify_url.startsWith('https://') && !local) {
        throw new HttpError(422, '发票查验服务地址需使用 https://（本地调试可用 http://127.0.0.1）')
      }
    }
    for (const [k, v] of Object.entries(b)) {
      if (v === undefined) continue
      if (typeof v === 'boolean') writeSetting(k, v ? '1' : '0')
      else writeSetting(k, String(v))
    }
    sendJson(ctx.res, currentSettings())
  })()
}

/** 上传店铺 Logo（用于报价单/验收单 PDF） */
async function uploadLogo(ctx: Ctx): Promise<void> {
  const tenant = currentTenant()
  if (!tenant) throw new HttpError(401, '请先登录')
  const mime = String(ctx.req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
  if (!LOGO_EXT[mime]) throw new HttpError(415, '仅支持 JPG / PNG / WebP 图片')
  const limit = 2 * 1024 * 1024
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of ctx.req) {
    const buf = chunk as Buffer
    size += buf.length
    if (size > limit) throw new HttpError(413, 'Logo 图片不能超过 2MB')
    chunks.push(buf)
  }
  if (size === 0) throw new HttpError(400, '没有收到图片内容')
  const buffer = Buffer.concat(chunks)
  const actual = sniffMediaMime(buffer)
  if (!actual || !LOGO_EXT[actual]) throw new HttpError(415, '图片内容与声明的格式不符')
  const isAccountDir = path.resolve(tenant.uploadDir) !== path.resolve(UPLOAD_DIR)
  const prefix = isAccountDir ? `accounts/${tenant.accountId}/` : ''
  const rel = `${prefix}logo/logo-${Date.now()}.${LOGO_EXT[actual]}`
  const abs = path.join(UPLOAD_DIR, rel)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(abs, buffer)
  const old = getSettingsMap().shop_logo
  writeSetting('shop_logo', rel)
  if (old && old !== rel && old.startsWith(`${prefix}logo/`)) {
    try { fs.unlinkSync(path.join(UPLOAD_DIR, old)) } catch { /* ignore */ }
  }
  sendJson(ctx.res, { shop_logo: rel, url: `/uploads/${rel}` })
}

function exportData(ctx: Ctx): void {
  const data: Record<string, unknown> = {
    app: '装机管家',
    version: 2,
    exported_at: nowIso(),
  }
  for (const table of EXPORT_TABLES) {
    data[table] = db.prepare(`SELECT * FROM ${table}`).all()
  }
  const tenant = currentTenant()
  if (tenant) {
    const account = getAccount(tenant.accountId)
    if (account) data.shares = exportShares(storageAccountId(account))
  }
  ctx.res.writeHead(200, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Disposition': `attachment; filename="pc-build-export-${nowIso().slice(0, 10)}.json"`,
    'Cache-Control': 'no-store',
  })
  ctx.res.end(JSON.stringify(data, null, 2))
}

function insertRows(table: string, rows: unknown[]): number {
  if (!Array.isArray(rows) || rows.length === 0) return 0
  const columns = (db.prepare(`PRAGMA table_info(${table})`).all() as { name: string }[]).map((c) => c.name)
  const columnSet = new Set(columns)
  let count = 0
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue
    const record = raw as Record<string, unknown>
    const keys = Object.keys(record).filter((key) => columnSet.has(key))
    if (keys.length === 0) continue
    const placeholders = keys.map(() => '?').join(', ')
    const values = keys.map((key) => {
      const value = record[key]
      if (value === null || value === undefined) return null
      if (typeof value === 'boolean') return value ? 1 : 0
      if (typeof value === 'number' || typeof value === 'string') return value
      return JSON.stringify(value)
    })
    db.prepare(`INSERT INTO ${table} (${keys.map((key) => `"${key}"`).join(', ')}) VALUES (${placeholders})`)
      .run(...(values as (string | number | null)[]))
    count += 1
  }
  return count
}

/** 从 JSON 全量恢复当前账户业务数据（先清空再导入，事务内执行） */
async function importData(ctx: Ctx): Promise<void> {
  const body = await readJson<Record<string, unknown>>(ctx.req, 50 * 1024 * 1024)
  if (!body || typeof body !== 'object' || body.app !== '装机管家') {
    throw new HttpError(422, '不是装机管家导出的 JSON 文件')
  }
  if (!Array.isArray(body.orders) && !Array.isArray(body.customers) && !Array.isArray(body.parts)) {
    throw new HttpError(422, '导入文件缺少业务数据表')
  }
  const counts: Record<string, number> = {}
  db.exec('PRAGMA foreign_keys = OFF')
  try {
    db.exec('BEGIN')
    try {
      for (const table of [...EXPORT_TABLES].reverse()) {
        db.prepare(`DELETE FROM ${table}`).run()
      }
      db.exec("DELETE FROM sqlite_sequence")
      for (const table of EXPORT_TABLES) {
        const rows = body[table]
        counts[table] = insertRows(table, Array.isArray(rows) ? rows : [])
      }
      db.exec('COMMIT')
    } catch (err) {
      db.exec('ROLLBACK')
      throw err
    }
  } finally {
    db.exec('PRAGMA foreign_keys = ON')
  }
  let sharesImported = 0
  const tenant = currentTenant()
  if (tenant && Array.isArray(body.shares)) {
    const account = getAccount(tenant.accountId)
    if (account) sharesImported = importShares(storageAccountId(account), body.shares as never[])
  }
  sendJson(ctx.res, { ok: true, counts, shares: sharesImported })
}

async function backupDatabase(ctx: Ctx): Promise<void> {
  const result = await createBackupZip()
  ctx.res.writeHead(200, {
    'Content-Type': 'application/zip',
    'Content-Length': result.size,
    'Content-Disposition': `attachment; filename="${result.name}"`,
    'Cache-Control': 'no-store',
  })
  const stream = createReadStream(result.path)
  stream.pipe(ctx.res)
  stream.on('close', () => {
    try { fs.unlinkSync(result.path) } catch { /* ignore */ }
  })
}

async function backupNow(ctx: Ctx): Promise<void> {
  const result = await runAutoBackup('手动备份')
  if (!result) {
    // 自动备份关闭时，手动备份仍然执行；按当前租户隔离备份目录
    const root = currentTenant()?.backupDir ?? BACKUP_DIR
    fs.mkdirSync(path.join(root, 'auto'), { recursive: true })
    const manual = await createBackupZip({ dir: path.join(root, 'auto'), prefix: 'manual-backup' })
    writeSetting('last_auto_backup_at', manual.created_at)
    sendJson(ctx.res, manual)
    return
  }
  sendJson(ctx.res, result)
}

function dirSize(dir: string): number {
  let total = 0
  try {
    for (const entry of fs.readdirSync(dir, { recursive: true, withFileTypes: true })) {
      if (entry.isFile()) {
        try { total += fs.statSync(path.join(entry.parentPath, entry.name)).size } catch { /* ignore */ }
      }
    }
  } catch { /* ignore */ }
  return total
}

function systemInfo(ctx: Ctx): void {
  const count = (sql: string) => (db.prepare(sql).get() as { c: number }).c
  const tenant = currentTenant()
  const dataDir = tenant?.dataDir ?? DATA_DIR
  const dbFile = path.join(dataDir, 'app.db')
  sendJson(ctx.res, {
    version: '1.3.0',
    node: process.version,
    platform: process.platform,
    data_dir: dataDir,
    backup_dir: tenant?.backupDir ?? BACKUP_DIR,
    last_auto_backup_at: getSettingsMap().last_auto_backup_at || '',
    db_size: fs.existsSync(dbFile)
      ? fs.statSync(dbFile).size + (fs.existsSync(`${dbFile}-wal`) ? fs.statSync(`${dbFile}-wal`).size : 0)
      : 0,
    uploads_size: dirSize(tenant?.uploadDir ?? UPLOAD_DIR),
    counts: {
      customers: count('SELECT COUNT(*) AS c FROM active_customers'),
      orders: count('SELECT COUNT(*) AS c FROM active_orders'),
      parts: count('SELECT COUNT(*) AS c FROM active_parts'),
      staff: count('SELECT COUNT(*) AS c FROM staff'),
      templates: count('SELECT COUNT(*) AS c FROM templates'),
      services: count('SELECT COUNT(*) AS c FROM service_items'),
      media: count('SELECT COUNT(*) AS c FROM order_media'),
    },
    started_at: PROCESS_STARTED_AT,
  })
}

export function registerSettingsRoutes(router: Router): void {
  router.get('/api/settings', getSettings)
  router.put('/api/settings', updateSettings)
  router.post('/api/settings/logo', uploadLogo)
  router.get('/api/export', exportData)
  router.post('/api/import', importData)
  router.get('/api/backup', backupDatabase)
  router.post('/api/backup/run', backupNow)
  router.get('/api/system/info', systemInfo)
}
