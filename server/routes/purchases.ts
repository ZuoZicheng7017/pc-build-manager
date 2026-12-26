import { z } from 'zod'
import { db, nowIso, withTransaction } from '../db'
import { HttpError, queryInt, queryStr, readJson, sendJson, sendNoContent, validate, type Ctx, type Router } from '../http'
import {
  paymentStatusOf, type PaymentStatus, type PurchaseOrder, type PurchaseOrderItem,
  type PurchaseReturn, type PurchaseReturnItem, type PurchaseSummary,
} from '../../shared/types'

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

/** received_qty 表示「本次到货数量」，可多次提交实现部分到货分次入库 */
const arriveSchema = z.object({
  items: z.array(z.object({
    id: z.coerce.number().int().positive(),
    received_qty: z.coerce.number().int().min(0).max(9999),
  })).optional(),
  update_cost: z.boolean().optional(),
})

const returnSchema = z.object({
  purchase_id: z.coerce.number().int().positive(),
  reason: z.string().trim().max(500).optional(),
  items: z.array(z.object({
    purchase_item_id: z.coerce.number().int().positive(),
    qty: z.coerce.number().int().min(1).max(9999),
  })).min(1, '至少选择一条退货明细').max(80),
})

const refundSchema = z.object({
  amount_cents: z.coerce.number().int().min(1).max(100_000_000),
})

function nextPoNo(): string {
  const day = nowIso().slice(0, 10).replace(/-/g, '')
  const prefix = `PO${day}-`
  const row = db.prepare('SELECT po_no FROM purchase_orders WHERE po_no LIKE ? ORDER BY po_no DESC LIMIT 1')
    .get(`${prefix}%`) as { po_no: string } | undefined
  const last = row ? Number.parseInt(row.po_no.slice(prefix.length), 10) : 0
  return `${prefix}${String((Number.isNaN(last) ? 0 : last) + 1).padStart(3, '0')}`
}

function nextReturnNo(): string {
  const day = nowIso().slice(0, 10).replace(/-/g, '')
  const prefix = `RT${day}-`
  const row = db.prepare('SELECT return_no FROM purchase_returns WHERE return_no LIKE ? ORDER BY return_no DESC LIMIT 1')
    .get(`${prefix}%`) as { return_no: string } | undefined
  const last = row ? Number.parseInt(row.return_no.slice(prefix.length), 10) : 0
  return `${prefix}${String((Number.isNaN(last) ? 0 : last) + 1).padStart(3, '0')}`
}

function getReturn(id: number): PurchaseReturn {
  const row = db.prepare(`
    SELECT r.*, p.po_no FROM purchase_returns r JOIN purchase_orders p ON p.id = r.purchase_id WHERE r.id = ?
  `).get(id) as PurchaseReturn | undefined
  if (!row) throw new HttpError(404, '退货单不存在')
  const items = db.prepare(`
    SELECT ri.*, p.name AS part_name, p.spec AS part_spec
    FROM purchase_return_items ri JOIN parts p ON p.id = ri.part_id
    WHERE ri.return_id = ? ORDER BY ri.id
  `).all(id) as unknown as PurchaseReturnItem[]
  return { ...row, items }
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
      (SELECT COALESCE(SUM(i2.qty), 0) FROM purchase_order_items i2 WHERE i2.purchase_id = p.id) AS ordered_qty,
      (SELECT COALESCE(SUM(i2.received_qty), 0) FROM purchase_order_items i2 WHERE i2.purchase_id = p.id) AS received_qty,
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
    if (old.status !== 'ordered') throw new HttpError(409, '已到货、部分到货或已取消的采购单不能修改')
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
    if (order.status !== 'ordered' && order.status !== 'partial') {
      throw new HttpError(409, '只有待到货或部分到货的采购单可以确认到货')
    }
    const items = order.items ?? []
    const deltaMap = new Map<number, number>()
    for (const entry of body.items ?? []) deltaMap.set(entry.id, entry.received_qty)
    const now = nowIso()
    let updatedCosts = 0
    let receivedNow = 0
    withTransaction(() => {
      for (const item of items as (PurchaseOrderItem & { id: number })[]) {
        const remain = item.qty - item.received_qty
        const delta = Math.min(remain, Math.max(0, deltaMap.get(item.id) ?? remain))
        if (delta <= 0) continue
        db.prepare('UPDATE purchase_order_items SET received_qty = received_qty + ? WHERE id = ?').run(delta, item.id)
        db.prepare('UPDATE parts SET stock = stock + ?, updated_at = ? WHERE id = ?').run(delta, now, item.part_id)
        db.prepare(`
          INSERT INTO stock_movements (part_id, order_id, kind, qty, note, created_at)
          VALUES (?, NULL, 'in', ?, ?, ?)
        `).run(item.part_id, delta, `采购入库 ${order.po_no}`, now)
        receivedNow += delta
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
      if (receivedNow === 0) throw new HttpError(422, '本次没有可入库的数量')
      const all = db.prepare('SELECT qty, received_qty FROM purchase_order_items WHERE purchase_id = ?').all(id) as
        { qty: number; received_qty: number }[]
      const status = all.every((item) => item.received_qty >= item.qty) ? 'arrived' : 'partial'
      db.prepare('UPDATE purchase_orders SET status = ?, arrived_at = ?, updated_at = ? WHERE id = ?')
        .run(status, now, now, id)
    })
    sendJson(ctx.res, { ...getPurchase(id), updated_costs: updatedCosts, received_now: receivedNow })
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
  if (order.status === 'arrived' || order.status === 'partial') throw new HttpError(409, '已到货的采购单不能取消')
  if (order.status === 'cancelled') { sendJson(ctx.res, order); return }
  db.prepare("UPDATE purchase_orders SET status = 'cancelled', updated_at = ? WHERE id = ?").run(nowIso(), id)
  sendJson(ctx.res, getPurchase(id))
}

function deletePurchase(ctx: Ctx): void {
  const id = Number(ctx.params.id)
  const order = getPurchase(id)
  if (order.status === 'arrived' || order.status === 'partial') throw new HttpError(409, '已到货的采购单不能删除，避免库存流水丢失')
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

function listReturns(ctx: Ctx): void {
  const purchaseId = queryInt(ctx.url, 'purchase_id', 0)
  const rows = purchaseId
    ? db.prepare(`
        SELECT r.*, p.po_no FROM purchase_returns r JOIN purchase_orders p ON p.id = r.purchase_id
        WHERE r.purchase_id = ? ORDER BY r.created_at DESC, r.id DESC
      `).all(purchaseId)
    : db.prepare(`
        SELECT r.*, p.po_no FROM purchase_returns r JOIN purchase_orders p ON p.id = r.purchase_id
        ORDER BY r.created_at DESC, r.id DESC LIMIT 200
      `).all()
  sendJson(ctx.res, rows)
}

function createReturn(ctx: Ctx): Promise<void> | void {
  return (async () => {
    const body = validate(returnSchema, await readJson(ctx.req))
    const order = getPurchase(body.purchase_id)
    if (order.status === 'cancelled') throw new HttpError(409, '已取消的采购单不能退货')
    const items = order.items ?? []
    const now = nowIso()
    const returnNo = nextReturnNo()
    let refundCents = 0
    const returnId = withTransaction(() => {
      // 先全量校验可退数量与库存，避免部分扣减后失败
      for (const entry of body.items) {
        const item = items.find((i) => i.id === entry.purchase_item_id) as
          | (PurchaseOrderItem & { id: number; returned_qty: number })
          | undefined
        if (!item) throw new HttpError(422, '退货明细不属于该采购单')
        const available = item.received_qty - (item.returned_qty ?? 0)
        if (entry.qty > available) throw new HttpError(422, `「${item.part_name ?? '配件'}」可退 ${available} 件，不能退 ${entry.qty} 件`)
        const part = db.prepare('SELECT stock, name FROM parts WHERE id = ?').get(item.part_id) as
          | { stock: number; name: string }
          | undefined
        if (!part) throw new HttpError(422, '配件不存在')
        if (part.stock < entry.qty) throw new HttpError(422, `「${part.name}」当前库存 ${part.stock} 件，不足退货 ${entry.qty} 件`)
      }
      const info = db.prepare(`
        INSERT INTO purchase_returns (return_no, purchase_id, supplier, reason, refund_cents, refunded_cents, created_at)
        VALUES (?, ?, ?, ?, 0, 0, ?)
      `).run(returnNo, order.id, order.supplier, body.reason?.trim() || '', now)
      const id = Number(info.lastInsertRowid)
      const insertItem = db.prepare('INSERT INTO purchase_return_items (return_id, purchase_item_id, part_id, qty, cost_cents) VALUES (?, ?, ?, ?, ?)')
      const updateItem = db.prepare('UPDATE purchase_order_items SET returned_qty = returned_qty + ? WHERE id = ?')
      const updateStock = db.prepare('UPDATE parts SET stock = stock - ?, updated_at = ? WHERE id = ?')
      const movement = db.prepare("INSERT INTO stock_movements (part_id, order_id, kind, qty, note, created_at) VALUES (?, NULL, 'out', ?, ?, ?)")
      for (const entry of body.items) {
        const item = (items.find((i) => i.id === entry.purchase_item_id) as (PurchaseOrderItem & { id: number }) | undefined)!
        insertItem.run(id, item.id, item.part_id, entry.qty, item.cost_cents)
        updateItem.run(entry.qty, item.id)
        updateStock.run(entry.qty, now, item.part_id)
        movement.run(item.part_id, entry.qty, `采购退货 ${returnNo}`, now)
        refundCents += entry.qty * item.cost_cents
      }
      db.prepare('UPDATE purchase_returns SET refund_cents = ? WHERE id = ?').run(refundCents, id)
      return id
    })
    sendJson(ctx.res, getReturn(returnId), 201)
  })()
}

function refundReturn(ctx: Ctx): Promise<void> | void {
  return (async () => {
    const id = Number(ctx.params.id)
    const row = getReturn(id)
    const body = validate(refundSchema, await readJson(ctx.req))
    const remaining = row.refund_cents - row.refunded_cents
    if (body.amount_cents > remaining) {
      throw new HttpError(422, `超过剩余可退金额 ¥${(remaining / 100).toFixed(2)}`)
    }
    db.prepare('UPDATE purchase_returns SET refunded_cents = refunded_cents + ? WHERE id = ?').run(body.amount_cents, id)
    sendJson(ctx.res, getReturn(id))
  })()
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
  router.get('/api/purchase-returns', listReturns)
  router.post('/api/purchase-returns', createReturn)
  router.post('/api/purchase-returns/:id/refund', refundReturn)
}
