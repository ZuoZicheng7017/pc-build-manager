import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { z } from 'zod'
import { db, getSettingsMap, nowIso } from '../db'
import { HttpError, queryStr, readJson, sendJson, sendNoContent, validate, type Ctx, type Router } from '../http'
import { ensureMonthDir, removeUpload, resolveUpload, sniffMediaMime } from '../helpers'
import type { PurchaseInvoice } from '../../shared/types'

const invoiceSchema = z.object({
  invoice_no: z.string().trim().min(1, '请填写发票号码').max(64),
  purchase_id: z.coerce.number().int().positive('请选择关联采购单'),
  invoice_type: z.enum(['vat_normal', 'vat_special', 'receipt']).default('vat_normal'),
  amount_cents: z.coerce.number().int().min(1, '发票金额需大于 0'),
  tax_cents: z.coerce.number().int().min(0).default(0),
  issued_at: z.string().trim().max(32).default(''),
  note: z.string().trim().max(500).default(''),
})

const INVOICE_ATTACHMENT_MAX = 5 * 1024 * 1024
const INVOICE_EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif', 'application/pdf': 'pdf',
}
const INVOICE_MIME: Record<string, string> = {
  jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp', gif: 'image/gif', pdf: 'application/pdf',
}

function getInvoice(id: number): PurchaseInvoice {
  const row = db.prepare(`
    SELECT i.*, p.po_no FROM purchase_invoices i
    LEFT JOIN purchase_orders p ON p.id = i.purchase_id WHERE i.id = ?
  `).get(id) as PurchaseInvoice | undefined
  if (!row) throw new HttpError(404, '发票不存在')
  return row
}

function listInvoices(ctx: Ctx): void {
  const q = queryStr(ctx.url, 'q')
  const purchaseId = Number(ctx.url.searchParams.get('purchase_id') ?? 0)
  const conditions: string[] = []
  const params: string[] = []
  if (q) {
    conditions.push('(i.invoice_no LIKE ? OR i.supplier LIKE ? OR p.po_no LIKE ?)')
    const like = `%${q}%`
    params.push(like, like, like)
  }
  if (purchaseId > 0) {
    conditions.push('i.purchase_id = ?')
    params.push(String(purchaseId))
  }
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : ''
  const rows = db.prepare(`
    SELECT i.*, p.po_no FROM purchase_invoices i
    LEFT JOIN purchase_orders p ON p.id = i.purchase_id
    ${where}
    ORDER BY i.issued_at DESC, i.id DESC
  `).all(...params)
  sendJson(ctx.res, rows)
}

function normalizeBody(raw: z.input<typeof invoiceSchema>) {
  return {
    invoice_no: String(raw.invoice_no ?? ''),
    purchase_id: Number(raw.purchase_id),
    invoice_type: String(raw.invoice_type ?? 'vat_normal') as 'vat_normal' | 'vat_special' | 'receipt',
    amount_cents: Number(raw.amount_cents ?? 0),
    tax_cents: Number(raw.tax_cents ?? 0),
    issued_at: String(raw.issued_at ?? ''),
    note: String(raw.note ?? ''),
  }
}

async function createInvoice(ctx: Ctx): Promise<void> {
  const body = normalizeBody(validate(invoiceSchema, await readJson(ctx.req)))
  const purchase = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(body.purchase_id) as
    | { id: number; supplier: string; total_cents: number; status: string } | undefined
  if (!purchase) throw new HttpError(404, '关联采购单不存在')
  if (purchase.status === 'cancelled') throw new HttpError(409, '已取消的采购单不能登记发票')
  const dup = db.prepare('SELECT id FROM purchase_invoices WHERE invoice_no = ?').get(body.invoice_no)
  if (dup) throw new HttpError(409, '该发票号码已登记，请勿重复录入')
  const invoiced = (db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS s FROM purchase_invoices WHERE purchase_id = ?')
    .get(body.purchase_id) as { s: number }).s
  if (invoiced + body.amount_cents > purchase.total_cents) {
    throw new HttpError(422, `累计开票金额不能超过采购单总额（当前剩余可开 ${((purchase.total_cents - invoiced) / 100).toFixed(2)} 元）`)
  }
  if (body.tax_cents > body.amount_cents) throw new HttpError(422, '税额不能大于发票金额')
  const at = nowIso()
  const info = db.prepare(`
    INSERT INTO purchase_invoices
      (invoice_no, purchase_id, supplier, invoice_type, amount_cents, tax_cents, issued_at, note, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(body.invoice_no, body.purchase_id, purchase.supplier, body.invoice_type,
    body.amount_cents, body.tax_cents, body.issued_at || at.slice(0, 10), body.note, at)
  sendJson(ctx.res, getInvoice(Number(info.lastInsertRowid)), 201)
}

async function updateInvoice(ctx: Ctx): Promise<void> {
  const id = Number(ctx.params.id)
  const current = getInvoice(id)
  const body = normalizeBody(validate(invoiceSchema, await readJson(ctx.req)))
  const purchase = db.prepare('SELECT * FROM purchase_orders WHERE id = ?').get(body.purchase_id) as
    | { id: number; supplier: string; total_cents: number; status: string } | undefined
  if (!purchase) throw new HttpError(404, '关联采购单不存在')
  const dup = db.prepare('SELECT id FROM purchase_invoices WHERE invoice_no = ? AND id <> ?').get(body.invoice_no, id)
  if (dup) throw new HttpError(409, '该发票号码已登记，请勿重复录入')
  const invoiced = (db.prepare('SELECT COALESCE(SUM(amount_cents), 0) AS s FROM purchase_invoices WHERE purchase_id = ? AND id <> ?')
    .get(body.purchase_id, id) as { s: number }).s
  if (invoiced + body.amount_cents > purchase.total_cents) {
    throw new HttpError(422, `累计开票金额不能超过采购单总额（当前剩余可开 ${((purchase.total_cents - invoiced) / 100).toFixed(2)} 元）`)
  }
  if (body.tax_cents > body.amount_cents) throw new HttpError(422, '税额不能大于发票金额')
  db.prepare(`
    UPDATE purchase_invoices SET invoice_no = ?, purchase_id = ?, supplier = ?, invoice_type = ?,
      amount_cents = ?, tax_cents = ?, issued_at = ?, note = ?,
      verify_status = 'unverified', verify_message = '', verified_at = ''
    WHERE id = ?
  `).run(body.invoice_no, body.purchase_id, purchase.supplier, body.invoice_type,
    body.amount_cents, body.tax_cents, body.issued_at || current.issued_at, body.note, id)
  sendJson(ctx.res, getInvoice(id))
}

function localInvoiceCheck(row: PurchaseInvoice): string {
  if (!/^[A-Za-z0-9]{8,20}$/.test(row.invoice_no.replace(/[\s-]+/g, ''))) {
    return '发票号码格式不正确（应为 8–20 位数字或字母）'
  }
  if (row.amount_cents <= 0) return '发票金额需大于 0'
  if (row.tax_cents > row.amount_cents) return '税额不能大于价税合计金额'
  if (row.invoice_type !== 'receipt' && row.tax_cents >= row.amount_cents) return '增值税发票税额需小于价税合计金额'
  return ''
}

function parseVerifyResponse(text: string): { status: 'valid' | 'invalid' | 'error'; message: string } {
  let body: Record<string, unknown> = {}
  try { body = JSON.parse(text) as Record<string, unknown> } catch { body = { message: text } }
  const msg = String(body.message ?? body.msg ?? body.verify_message ?? body.errmsg ?? '').trim()
  if (body.valid === false || body.success === false || body.is_valid === false || body.verified === false) {
    return { status: 'invalid', message: msg || '查验服务判定发票信息不一致' }
  }
  const code = body.code ?? body.errcode
  if (code !== undefined && Number(code) !== 0) {
    return { status: 'invalid', message: msg || `查验服务返回错误码 ${code}` }
  }
  if (body.valid === true || body.success === true || body.is_valid === true || body.verified === true) {
    return { status: 'valid', message: msg || '查验一致' }
  }
  if (/一致|通过|真票|valid/i.test(msg)) return { status: 'valid', message: msg }
  return { status: 'error', message: msg || '无法识别查验服务返回结果' }
}

async function verifyInvoice(id: number): Promise<PurchaseInvoice> {
  const row = getInvoice(id)
  const localError = localInvoiceCheck(row)
  if (localError) {
    db.prepare('UPDATE purchase_invoices SET verify_status = ?, verify_message = ?, verified_at = ? WHERE id = ?')
      .run('invalid', localError, nowIso(), id)
    return getInvoice(id)
  }
  const m = getSettingsMap()
  const url = m.invoice_verify_url || ''
  if (!url) {
    db.prepare("UPDATE purchase_invoices SET verify_status = 'unverified', verify_message = ?, verified_at = '' WHERE id = ?")
      .run('本地校验通过；配置发票查验服务后可联网验真', id)
    return getInvoice(id)
  }
  let status: 'valid' | 'invalid' | 'error' = 'error'
  let message = ''
  try {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' }
    if (m.invoice_verify_token) headers.Authorization = `Bearer ${m.invoice_verify_token}`
    const res = await fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        invoice_no: row.invoice_no,
        amount_cents: row.amount_cents,
        tax_cents: row.tax_cents,
        issued_at: row.issued_at,
        supplier: row.supplier,
        invoice_type: row.invoice_type,
      }),
      signal: AbortSignal.timeout(8000),
    })
    const text = (await res.text()).slice(0, 1000)
    if (!res.ok) {
      status = 'error'
      message = `查验服务返回 HTTP ${res.status}：${text.slice(0, 200)}`
    } else {
      const parsed = parseVerifyResponse(text)
      status = parsed.status
      message = parsed.message
    }
  } catch (err) {
    status = 'error'
    message = `查验服务连接失败：${err instanceof Error ? err.message : String(err)}`
  }
  db.prepare('UPDATE purchase_invoices SET verify_status = ?, verify_message = ?, verified_at = ? WHERE id = ?')
    .run(status, message.slice(0, 500), nowIso(), id)
  return getInvoice(id)
}

async function verifyAllInvoices(ctx: Ctx): Promise<void> {
  const rows = db.prepare("SELECT id FROM purchase_invoices WHERE verify_status <> 'valid' ORDER BY id LIMIT 50")
    .all() as { id: number }[]
  const result = { checked: rows.length, valid: 0, invalid: 0, error: 0 }
  for (const row of rows) {
    const verified = await verifyInvoice(row.id)
    result[verified.verify_status === 'unverified' ? 'error' : verified.verify_status]++
  }
  sendJson(ctx.res, result)
}

function deleteInvoice(ctx: Ctx): void {
  const id = Number(ctx.params.id)
  const row = getInvoice(id)
  if (row.attachment) removeUpload(row.attachment)
  db.prepare('DELETE FROM purchase_invoices WHERE id = ?').run(id)
  sendNoContent(ctx.res)
}

async function uploadAttachment(ctx: Ctx): Promise<void> {
  const id = Number(ctx.params.id)
  const row = getInvoice(id)
  const mime = String(ctx.req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
  if (!INVOICE_EXT[mime] && mime !== 'application/octet-stream') {
    throw new HttpError(415, '仅支持 JPG / PNG / WebP / GIF 图片或 PDF 文件')
  }
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of ctx.req) {
    const buf = chunk as Buffer
    size += buf.length
    if (size > INVOICE_ATTACHMENT_MAX) throw new HttpError(413, '发票附件不能超过 5MB')
    chunks.push(buf)
  }
  if (!size) throw new HttpError(400, '没有收到附件内容')
  const buffer = Buffer.concat(chunks)
  const sniffed = sniffMediaMime(buffer)
  let ext = sniffed ? INVOICE_EXT[sniffed] : ''
  if (!ext && buffer.subarray(0, 5).toString('latin1') === '%PDF-') ext = 'pdf'
  if (!ext) throw new HttpError(415, '附件内容与声明的格式不符')
  const { month, dir } = ensureMonthDir()
  const name = `invoice-${id}-${crypto.randomBytes(3).toString('hex')}.${ext}`
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, name), buffer)
  const stored = `${month}/${name}`
  if (row.attachment) removeUpload(row.attachment)
  db.prepare('UPDATE purchase_invoices SET attachment = ? WHERE id = ?').run(stored, id)
  sendJson(ctx.res, { ok: true, attachment: stored })
}

function serveAttachment(ctx: Ctx): void {
  const row = getInvoice(Number(ctx.params.id))
  if (!row.attachment) throw new HttpError(404, '该发票未上传附件')
  let file: string
  try { file = resolveUpload(row.attachment) } catch { throw new HttpError(400, '非法的文件路径') }
  const ext = path.extname(file).slice(1).toLowerCase()
  const mime = INVOICE_MIME[ext] || 'application/octet-stream'
  ctx.res.setHeader('Content-Type', mime)
  ctx.res.setHeader('Cache-Control', 'private, max-age=3600')
  ctx.res.setHeader('Vary', 'Cookie')
  ctx.res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(row.invoice_no)}.${ext}"`)
  fs.createReadStream(file).pipe(ctx.res)
}

export function registerInvoiceRoutes(router: Router): void {
  router.get('/api/purchase-invoices', listInvoices)
  router.post('/api/purchase-invoices', createInvoice)
  router.get('/api/purchase-invoices/:id/attachment', serveAttachment)
  router.post('/api/purchase-invoices/:id/attachment', uploadAttachment)
  router.post('/api/purchase-invoices/verify-all', verifyAllInvoices)
  router.post('/api/purchase-invoices/:id/verify', async (ctx) => {
    sendJson(ctx.res, await verifyInvoice(Number(ctx.params.id)))
  })
  router.put('/api/purchase-invoices/:id', updateInvoice)
  router.delete('/api/purchase-invoices/:id', deleteInvoice)
}
