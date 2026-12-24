import { z } from 'zod'
import { db, nowIso, withTransaction } from '../db'
import { HttpError, queryStr, readJson, sendJson, sendNoContent, validate, type Ctx, type Router } from '../http'
import { paymentStatusOf, type PaymentStatus, type PurchaseOrder, type PurchaseOrderItem, type PurchaseSummary } from '../../shared/types'

const itemSchema = z.object({
  part_id: z.coerce.number().int().positive(),
  qty: z.coerce.number().int().min(1).max(9999),
  cost_cents: z.coerce.number().int().min(0).max(100_000_000),
  note: z.string().max(300).optional(),
})

const createSchema = z.object({
  supplier: z.string().trim().min(1, '请填写供应商').max(100),
  expected_at: z.string().max(40).optional(),
  note: z.string().max(2000).optional(),
  items: z.array(itemSchema).min(1, '至少添加一条采购明细').max(80),
})

const updateSchema = z.object({
  supplier: z.string().trim().min(1).max(100).optional(),
  expected_at: z.string().max(40).optional(),
  note: z.string().max(2000).optional(),
  items: z.array(itemSchema).min(1).max(80).optional(),
})

const paySchema = z.object({
  amount_cents: z.coerce.number().int().min(1).max(100_000_000),
  method: z.enum(['cash', 'wechat', 'alipay', 'xianyu', 'card', 'other']).optional(),
  note: z.string().max(300).optional(),
  paid_at: z.string().max(40).optional(),
})

const arriveSchema = z.object({
  items: z.array(z.object({
    id: z.coerce.number().int().positive(),
    received_qty: z.coerce.number().int().min(0).max(9999),
  })).optional(),
  update_cost: z.boolean().optional(),
})

function nextPoNo(): string {
  const day = nowIso().slice(0, 10).replace(/-/g, '')
  const prefix = `PO${day}-`
  const row = db.prepare('SELECT po_no FROM purchase_orders WHERE po_no LIKE ? ORDER BY po_no DESC LIMIT 1')
    .get(`${prefix}%`) as { po_no: string } | undefined
  const last = row ? Number.parseInt(row.po_no.slice(prefix.length), 10) : 0
  return `${prefix}${String((Number.isNaN(last) ? 0 : last) + 1).padStart(3, '0')}`
}

function refreshPayment(purchaseId: number): void {
  const order = db.prepare('SELECT total_cents, paid_cents FROM purchase_orders WHERE id = ?').get(purchaseId) as
    | { total_cents: number; paid_cents: number }
    | undefined
  if (!order) return
  const status: PaymentStatus = paymentStatusOf(order.total_cents, order.paid_cents)
  db.prepare('UPDATE purchase_orders SET payment_status = ?, updated_at = ? WHERE id = ?').run(status, nowIso(), purchaseId)
}

function getPurchase(id: number): PurchaseOrder {
  const row = db.prepare(`
    SELECT p.*, (SELECT COUNT(*) FROM purchase_order_items i WHERE i.purchase_id = p.id) AS item_count
    FROM purchase_orders p WHERE p.id = ?
  `).get(id) as PurchaseOrder | undefined
  if (!row) throw new HttpError(404, '采购单不存在')
  const items = db.prepare(`
    SELECT i.*, p.name AS part_name, p.category AS part_category, p.spec AS part_spec
    FROM purchase_order_items i JOIN parts p ON p.id = i.part_id
    WHERE i.purchase_id = ? ORDER BY i.id
  `).all(id) as unknown as PurchaseOrderItem[]
  return { ...row, items }
}

function normalizeItems(items: z.infer<typeof itemSchema>[]): z.infer<typeof itemSchema>[] {
  return items.map((item, index) => {
    const part = db.prepare('SELECT id, status FROM parts WHERE id = ?').get(item.part_id)
    if (!part) throw new HttpError(422, `第 ${index + 1} 行配件不存在`)
    return { ...item, note: item.note?.trim() || '' }
  })
}

function itemTotal(items: { qty: number; cost_cents: number }[]): number {
  return items.reduce((sum, item) => sum + item.qty * item.cost_cents, 0)
}

function listPurchases(ctx: Ctx): void {
  const q = queryStr(ctx.url, 'q')
  const status = queryStr(ctx.url, 'status')
  const supplier = queryStr(ctx.url, 'supplier')
  const where: string[] = ['1 = 1']
  const params: string[] = []
  if (q) {
    where.push('(p.po_no LIKE ? OR p.supplier LIKE ? OR p.note LIKE ?)')
    const like = `%${q}%`
    params.push(like, like, like)
  }
  if (status) {
    where.push('p.status = ?')
    params.push(status)
  }
  if (supplier) {
    where.push('p.supplier = ?')
    params.push(supplier)
  }
  const rows = db.prepare(`
    SELECT p.*, (SELECT COUNT(*) FROM purchase_order_items i WHERE i.purchase_id = p.id) AS item_count,
      (SELECT GROUP_CONCAT(sub.str, '、') FROM (
        SELECT p2.name || '×' || i2.qty AS str FROM purchase_order_items i2 JOIN parts p2 ON p2.id = i2.part_id WHERE i2.purchase_id = p.id ORDER BY i2.id
      ) sub) AS part_summary
    FROM purchase_orders p
    WHERE ${where.join(' AND ')}
    ORDER BY p.created_at DESC, p.id DESC LIMIT 200
  `).all(...params)
  sendJson(ctx.res, rows)
}

function createPurchase(ctx: Ctx): Promise<void> | void {
  return (async () => {
    const body = validate(createSchema, await readJson(ctx.req))
    const items = normalizeItems(body.items)
    const now = nowIso()
    const order = withTransaction(() => {
      const total = itemTotal(items)
      const info = db.prepare(`
        INSERT INTO purchase_orders (po_no, supplier, status, ordered_at, expected_at, total_cents, paid_cents, payment_status, note, created_at, updated_at)
        VALUES (?, ?, 'ordered', ?, ?, ?, 0, 'unpaid', ?, ?, ?)
      `).run(nextPoNo(), body.supplier, now.slice(0, 16), body.expected_at?.trim() || '', total, body.note?.trim() || '', now, now)
      const id = Number(info.lastInsertRowid)
      const insertItem = db.prepare(`
        INSERT INTO purchase_order_items (purchase_id, part_id, qty, cost_cents, received_qty, note)
        VALUES (?, ?, ?, ?, 0, ?)
      `)
      for (const item of items) insertItem.run(id, item.part_id, item.qty, item.cost_cents, item.note ?? '')
      return getPurchase(id)
    })
    sendJson(ctx.res, order, 201)
  })()
}

function updatePurchase(ctx: Ctx): Promise<void> | void {
  return (async () => {
    const id = Number(ctx.params.id)
    const old = getPurchase(id)
    if (old.status !== 'ordered') throw new HttpError(409, '已到货或已取消的采购单不能修改')
    const body = validate(updateSchema, await readJson(ctx.req))
    const items = body.items ? normalizeItems(body.items) : null
    withTransaction(() => {
      const supplier = body.supplier ?? old.supplier
      const expected = body.expected_at ?? old.expected_at
      const note = body.note ?? old.note
      const total = items ? itemTotal(items) : old.total_cents
      db.prepare(`
        UPDATE purchase_orders SET supplier = ?, expected_at = ?, note = ?, total_cents = ?, paid_cents = ?, updated_at = ?
        WHERE id = ?
      `).run(supplier, expected, note, total, Math.min(old.paid_cents, total), nowIso(), id)
      if (items) {
        db.prepare('DELETE FROM purchase_order_items WHERE purchase_id = ?').run(id)
        const insertItem = db.prepare(`
          INSERT INTO purchase_order_items (purchase_id, part_id, qty, cost_cents, received_qty, note)
          VALUES (?, ?, ?, ?, 0, ?)
        `)
        for (const item of items) insertItem.run(id, item.part_id, item.qty, item.cost_cents, item.note ?? '')
      }
      refreshPayment(id)
    })
    sendJson(ctx.res, getPurchase(id))
  })()
}

function arrivePurchase(ctx: Ctx): Promise<void> | void {
  return (async () => {
    const id = Number(ctx.params.id)
    const body = validate(arriveSchema, await readJson(ctx.req))
    const order = getPurchase(id)
    if (order.status !== 'ordered') throw new HttpError(409, '只有待到货的采购单可以确认到货')
    const items = order.items ?? []
    const receivedMap = new Map<number, number>()
    for (const entry of body.items ?? []) receivedMap.set(entry.id, entry.received_qty)
    const now = nowIso()
    let updatedCosts = 0
    withTransaction(() => {
      for (const item of items as (PurchaseOrderItem & { id: number })[]) {
        const received = Math.min(item.qty, Math.max(0, receivedMap.get(item.id) ?? item.qty))
        db.prepare('UPDATE purchase_order_items SET received_qty = ? WHERE id = ?').run(received, item.id)
        if (received > 0) {
          db.prepare('UPDATE parts SET stock = stock + ?, updated_at = ? WHERE id = ?').run(received, now, item.part_id)
          db.prepare(`
            INSERT INTO stock_movements (part_id, order_id, kind, qty, note, created_at)
            VALUES (?, NULL, 'in', ?, ?, ?)
          `).run(item.part_id, received, `采购入库 ${order.po_no}`, now)
          if (body.update_cost) {
            const part = db.prepare('SELECT cost_cents FROM parts WHERE id = ?').get(item.part_id) as { cost_cents: number } | undefined
            if (part && part.cost_cents !== item.cost_cents) {
              db.prepare('UPDATE parts SET cost_cents = ?, supplier = ?, updated_at = ? WHERE id = ?')
                .run(item.cost_cents, order.supplier, now, item.part_id)
              db.prepare(`
                INSERT INTO part_prices (part_id, cost_cents, sale_cents, supplier, note, recorded_at)
                SELECT id, cost_cents, sale_cents, supplier, ?, ? FROM parts WHERE id = ?
              `).run(`采购单 ${order.po_no} 到货更新成本`, now, item.part_id)
              updatedCosts += 1
            }
          }
        }
      }
      db.prepare("UPDATE purchase_orders SET status = 'arrived', arrived_at = ?, updated_at = ? WHERE id = ?").run(now, now, id)
    })
    sendJson(ctx.res, { ...getPurchase(id), updated_costs: updatedCosts })
  })()
}

function payPurchase(ctx: Ctx): Promise<void> | void {
  return (async () => {
    const id = Number(ctx.params.id)
    const body = validate(paySchema, await readJson(ctx.req))
    const order = getPurchase(id)
    if (order.status === 'cancelled') throw new HttpError(409, '已取消的采购单不能付款')
    const now = nowIso()
    withTransaction(() => {
      db.prepare(`
        INSERT INTO purchase_payments (purchase_id, amount_cents, method, note, paid_at, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `).run(id, body.amount_cents, body.method ?? 'wechat', body.note?.trim() || '', body.paid_at?.trim() || now, now)
      db.prepare('UPDATE purchase_orders SET paid_cents = paid_cents + ?, updated_at = ? WHERE id = ?').run(body.amount_cents, now, id)
      refreshPayment(id)
    })
    sendJson(ctx.res, getPurchase(id), 201)
  })()
}

function cancelPurchase(ctx: Ctx): void {
  const id = Number(ctx.params.id)
  const order = getPurchase(id)
  if (order.status === 'arrived') throw new HttpError(409, '已到货的采购单不能取消')
  if (order.status === 'cancelled') { sendJson(ctx.res, order); return }
  db.prepare("UPDATE purchase_orders SET status = 'cancelled', updated_at = ? WHERE id = ?").run(nowIso(), id)
  sendJson(ctx.res, getPurchase(id))
}

function deletePurchase(ctx: Ctx): void {
  const id = Number(ctx.params.id)
  const order = getPurchase(id)
  if (order.status === 'arrived') throw new HttpError(409, '已到货的采购单不能删除，避免库存流水丢失')
  if (order.paid_cents > 0) throw new HttpError(409, '已有付款记录的采购单不能删除')
  withTransaction(() => {
    db.prepare('DELETE FROM purchase_orders WHERE id = ?').run(id)
  })
  sendNoContent(ctx.res)
}

function summary(ctx: Ctx): void {
  const suppliers = db.prepare(`
    SELECT supplier, COUNT(*) AS orders,
      COALESCE(SUM(total_cents), 0) AS total_cents,
      COALESCE(SUM(paid_cents), 0) AS paid_cents,
      COALESCE(SUM(total_cents - paid_cents), 0) AS unpaid_cents,
      MAX(COALESCE(NULLIF(arrived_at, ''), ordered_at)) AS last_at
    FROM purchase_orders
    WHERE status != 'cancelled'
    GROUP BY supplier
    ORDER BY unpaid_cents DESC, total_cents DESC
  `).all() as PurchaseSummary['suppliers']
  const totals = suppliers.reduce((acc, row) => ({
    orders: acc.orders + row.orders,
    total_cents: acc.total_cents + row.total_cents,
    paid_cents: acc.paid_cents + row.paid_cents,
    unpaid_cents: acc.unpaid_cents + row.unpaid_cents,
  }), { orders: 0, total_cents: 0, paid_cents: 0, unpaid_cents: 0 })
  sendJson(ctx.res, { suppliers, totals } satisfies PurchaseSummary)
}

function listPaymentRows(ctx: Ctx): void {
  const rows = db.prepare('SELECT * FROM purchase_payments WHERE purchase_id = ? ORDER BY paid_at, id')
    .all(Number(ctx.params.id))
  sendJson(ctx.res, rows)
}

export function registerPurchaseRoutes(router: Router): void {
  router.get('/api/purchases', listPurchases)
  router.get('/api/purchases/summary', summary)
  router.post('/api/purchases', createPurchase)
  router.get('/api/purchases/:id', (ctx) => sendJson(ctx.res, getPurchase(Number(ctx.params.id))))
  router.put('/api/purchases/:id', updatePurchase)
  router.post('/api/purchases/:id/arrive', arrivePurchase)
  router.post('/api/purchases/:id/pay', payPurchase)
  router.post('/api/purchases/:id/cancel', cancelPurchase)
  router.delete('/api/purchases/:id', deletePurchase)
  router.get('/api/purchases/:id/payments', listPaymentRows)
}
