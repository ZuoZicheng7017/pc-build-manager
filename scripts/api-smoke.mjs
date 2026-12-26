import assert from 'node:assert/strict'
import fs from 'node:fs'

const BASE = process.env.BASE_URL || 'http://127.0.0.1:8787'
let COOKIE = ''

function envPassword() {
  if (process.env.APP_PASSWORD) return process.env.APP_PASSWORD
  try {
    const line = fs.readFileSync('.env', 'utf8').split(/\r?\n/).find((l) => l.startsWith('APP_PASSWORD='))
    return line ? line.slice('APP_PASSWORD='.length).trim() : ''
  } catch { return '' }
}

const authStatus = await (await fetch(BASE + '/api/auth/status')).json()
if (authStatus.enabled) {
  const password = envPassword()
  assert.ok(password, '服务启用了访问密码，但 .env 中没有 APP_PASSWORD')
  const login = await fetch(BASE + '/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: process.env.APP_USERNAME || 'xiaozuozhuangji', password }),
  })
  assert.equal(login.status, 200, '测试登录失败')
  COOKIE = (login.headers.get('set-cookie') || '').split(';')[0]
  assert.ok(COOKIE, '测试登录未拿到 Cookie')
}
const TODAY = new Date().toISOString().slice(0, 10)
const JPEG = Buffer.from(
  '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAP//////////////////////////////////////////////////////////////////////////////////////2wBDAf//////////////////////////////////////////////////////////////////////////////////////wAARCAABAAEDASIAAhEBAxEB/8QAFQABAQAAAAAAAAAAAAAAAAAAAAX/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIQAxAAAAH/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAEFAqf/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAEDAQE/ASP/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oACAECAQE/ASP/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAY/ASP/xAAUEAEAAAAAAAAAAAAAAAAAAAAA/9oACAEBAAE/ISP/2gAMAwEAAgADAAAAEP/EABQRAQAAAAAAAAAAAAAAAAAAABD/2gAIAQMBAT8QH//EABQRAQAAAAAAAAAAAAAAAAAAABD/2gAIAQIBAT8QH//EABQQAQAAAAAAAAAAAAAAAAAAABD/2gAIAQEAAT8QH//Z',
  'base64',
)

async function req(path, options = {}) {
  const res = await fetch(BASE + path, {
    ...options,
    headers: { 'Content-Type': 'application/json', ...(COOKIE ? { Cookie: COOKIE } : {}), ...(options.headers || {}) },
  })
  const text = await res.text()
  let body = null
  try { body = text ? JSON.parse(text) : null } catch { body = text }
  return { res, body }
}

const created = { part: null, customer: null, order: null, customerOrder: null, serviceOrder: null, template: null, staff: null, trashCustomer: null, trashPart: null, defaultOrder: null, engineerAccount: null, purchase: null }
let passed = 0
function ok(label) { passed += 1; console.log(`  ✓ ${label}`) }

try {
  console.log('基础接口')
  let r = await req('/api/health')
  assert.equal(r.res.status, 200)
  assert.equal(r.body.ok, true)
  ok('健康检查')

  r = await req('/api/dashboard')
  assert.equal(r.res.status, 200)
  assert.ok(Array.isArray(r.body.trend) && r.body.trend.length === 6)
  assert.ok(Array.isArray(r.body.reminders))
  ok('工作台聚合数据')

  r = await req('/api/auth/status')
  assert.equal(r.res.status, 200)
  assert.equal(typeof r.body.enabled, 'boolean')
  ok('登录状态接口')

  console.log('服务价目表')
  r = await req('/api/service-items/defaults', { method: 'POST' })
  assert.equal(r.res.status, 200)
  r = await req('/api/service-items?active=1')
  assert.ok(Array.isArray(r.body) && r.body.length >= 1, '服务项目为空')
  const service = r.body[0]
  ok('服务项目与常用服务')

  console.log('配件与价格历史')
  r = await req('/api/parts', {
    method: 'POST',
    body: JSON.stringify({ name: 'E2E 测试配件', category: '其他', cost_cents: 10000, sale_cents: 15000, stock: 2, min_stock: 1 }),
  })
  assert.equal(r.res.status, 201, JSON.stringify(r.body))
  created.part = r.body.id
  ok('创建配件')

  r = await req(`/api/parts/${created.part}/prices`)
  assert.equal(r.body.length, 1)
  r = await req(`/api/parts/${created.part}/price`, {
    method: 'PUT',
    body: JSON.stringify({ cost_cents: 12000, sale_cents: 18000, note: 'E2E 调价' }),
  })
  assert.equal(r.res.status, 200)
  assert.equal(r.body.sale_cents, 18000)
  r = await req(`/api/parts/${created.part}/prices`)
  assert.equal(r.body.length, 2)
  assert.equal(r.body[0].note, 'E2E 调价')
  ok('调价写入价格历史')

  console.log('客户 / 工单 / 关联校验')
  r = await req('/api/customers', {
    method: 'POST',
    body: JSON.stringify({ name: 'E2E 测试客户', phone: '130-0000-0000', address: '测试路 1 号', district: '测试区' }),
  })
  assert.equal(r.res.status, 201)
  created.customer = r.body.id

  r = await req(`/api/customers/${created.customer}/addresses`)
  assert.ok(Array.isArray(r.body) && r.body.length === 1)
  assert.equal(r.body[0].is_default, 1)
  r = await req(`/api/customers/${created.customer}/addresses`, {
    method: 'POST',
    body: JSON.stringify({ label: '公司', address: '测试市公司路 2 号', is_default: 1 }),
  })
  assert.equal(r.res.status, 201)
  assert.equal(r.body.is_default, 1)
  r = await req(`/api/customers/${created.customer}/addresses`)
  assert.equal(r.body.length, 2)
  ok('创建客户 + 多地址')

  r = await req('/api/staff', {
    method: 'POST',
    body: JSON.stringify({ name: 'E2E 提成员工', commission_rate: 20 }),
  })
  assert.equal(r.res.status, 201)
  created.staff = r.body.id
  assert.equal(r.body.commission_rate, 20)
  ok('员工提成比例')

  r = await req('/api/orders', {
    method: 'POST',
    body: JSON.stringify({
      customer_id: created.customer,
      staff_id: created.staff,
      parts_source: 'shop',
      appointment_at: `${TODAY}T10:00`,
      labor_fee_cents: 10000,
      travel_fee_cents: 5000,
      items: [{ part_id: created.part, qty: 1, unit_price_cents: 18000 }],
    }),
  })
  assert.equal(r.res.status, 201, JSON.stringify(r.body))
  created.order = r.body.id
  assert.equal(r.body.total_cents, 33000)
  assert.equal(r.body.cost_cents, 12000)
  assert.equal(r.body.items.length, 1)
  const quote = await fetch(`${BASE}/api/orders/${created.order}/quote.pdf`, { headers: { Cookie: COOKIE } })
  const quoteBytes = Buffer.from(await quote.arrayBuffer())
  assert.equal(quote.status, 200)
  assert.match(quote.headers.get('content-type') || '', /application\/pdf/)
  assert.equal(quoteBytes.subarray(0, 4).toString(), '%PDF')
  assert.ok(quoteBytes.length > 5000)
  ok('服务端报价单 PDF')
  r = await req(`/api/parts/${created.part}`)
  assert.equal(r.body.stock, 1, '下单未扣库存')
  r = await req(`/api/parts/${created.part}/movements`)
  assert.equal(r.body[0].kind, 'order_out')
  assert.equal(r.body[0].qty, -1)
  ok('创建工单并计算金额 + 自动扣库存')

  r = await req('/api/orders?sort=total_desc&pageSize=50')
  assert.equal(r.res.status, 200)
  assert.ok(r.body.items.length >= 1)
  const totals = r.body.items.map((o) => o.total_cents)
  assert.deepEqual(totals, [...totals].sort((a, b) => b - a), '按金额倒序排序未生效')
  ok('工单列表排序参数')

  r = await req('/api/orders', {
    method: 'POST',
    body: JSON.stringify({
      customer_id: created.customer,
      parts_source: 'customer',
      appointment_at: `${TODAY}T11:00`,
      labor_fee_cents: 20000,
      travel_fee_cents: 0,
      items: [{ name: '客户自带显卡', spec: '客户自备', qty: 1, unit_price_cents: 500000, cost_cents: 400000 }],
    }),
  })
  assert.equal(r.res.status, 201, JSON.stringify(r.body))
  created.customerOrder = r.body.id
  assert.equal(r.body.parts_source, 'customer')
  assert.equal(r.body.total_cents, 20000, '客户自备单不应计配件费')
  assert.equal(r.body.cost_cents, 0)
  assert.equal(r.body.items[0].unit_price_cents, 0)
  ok('客户自备配件只收服务费')

  r = await req('/api/orders', {
    method: 'POST',
    body: JSON.stringify({
      customer_id: created.customer,
      parts_source: 'customer',
      appointment_at: `${TODAY}T12:00`,
      services: [{ service_item_id: service.id, qty: 1 }],
      service_extra_cents: 1000,
      travel_fee_cents: 0,
      precheck: [{ id: 'cpu', label: 'CPU 接口与主板一致', done: true }],
      parts_confirmed: true,
      parts_confirm_note: 'E2E 已确认',
    }),
  })
  assert.equal(r.res.status, 201, JSON.stringify(r.body))
  created.serviceOrder = r.body.id
  assert.equal(r.body.services.length, 1)
  assert.equal(r.body.total_cents, service.price_cents + 1000)
  assert.equal(r.body.parts_confirmed, 1)
  assert.equal(r.body.precheck.length, 1)

  r = await req(`/api/orders/${created.serviceOrder}/payments`, {
    method: 'POST',
    body: JSON.stringify({ kind: 'deposit', amount_cents: 5000, method: 'xianyu', note: '闲鱼定金' }),
  })
  assert.equal(r.body.paid_cents, 5000)
  assert.equal(r.body.payment_status, 'partial')
  assert.equal(r.body.payments.length, 1)
  assert.equal(r.body.payments[0].method, 'xianyu')

  r = await req(`/api/orders/${created.serviceOrder}/payments`, {
    method: 'POST',
    body: JSON.stringify({ kind: 'refund', amount_cents: 5000, method: 'wechat', note: '退款' }),
  })
  assert.equal(r.body.paid_cents, 0)
  assert.equal(r.body.payment_status, 'unpaid')
  assert.equal(r.body.payments.length, 2)
  ok('服务项目计费 + 定金/退款流水')

  r = await req(`/api/orders/${created.serviceOrder}/precheck`, {
    method: 'PATCH',
    body: JSON.stringify({
      precheck: [{ id: 'cpu', label: 'CPU 接口与主板一致', done: true }, { id: 'ram', label: '内存代数一致', done: false }],
      parts_confirmed: false,
      parts_confirm_note: '待确认',
    }),
  })
  assert.equal(r.body.precheck.length, 2)
  assert.equal(r.body.parts_confirmed, 0)
  ok('上门前检查清单与风险确认')

  r = await req(`/api/orders/${created.serviceOrder}/share`, { method: 'POST' })
  assert.equal(r.res.status, 200)
  assert.equal(r.body.token.length, 36)
  const token = r.body.token
  r = await req(`/api/share/${token}`)
  assert.equal(r.res.status, 200)
  assert.match(r.body.order.order_no, /^SO/)
  assert.equal(r.body.services.length, 1)
  assert.equal(r.body.order.cost_cents, undefined)
  ok('客户分享链接（只读、不含内部成本）')

  r = await req(`/api/orders/${created.serviceOrder}/share`, { method: 'DELETE' })
  assert.equal(r.res.status, 204)
  assert.equal((await req(`/api/share/${token}`)).res.status, 404)
  r = await req(`/api/orders/${created.serviceOrder}/share`, { method: 'POST' })
  assert.equal(r.res.status, 200)
  ok('分享链接撤销后立即失效')

  r = await req(`/api/orders/${created.serviceOrder}`, { method: 'DELETE' })
  assert.equal(r.res.status, 204)
  assert.equal((await req(`/api/orders/${created.serviceOrder}`)).res.status, 404)
  r = await req('/api/trash/orders')
  assert.ok(r.body.some((o) => o.id === created.serviceOrder))
  r = await req(`/api/trash/orders/${created.serviceOrder}/restore`, { method: 'POST' })
  assert.equal(r.res.status, 200)
  assert.equal(r.body.id, created.serviceOrder)
  ok('工单软删除 → 回收站 → 恢复')

  r = await req('/api/customers', { method: 'POST', body: JSON.stringify({ name: 'E2E 回收站客户', phone: '13000009999' }) })
  created.trashCustomer = r.body.id
  r = await req(`/api/customers/${created.trashCustomer}`, { method: 'DELETE' })
  assert.equal(r.res.status, 204)
  assert.equal((await req(`/api/customers/${created.trashCustomer}`)).res.status, 404)
  r = await req('/api/trash/customers')
  assert.ok(r.body.some((c) => c.id === created.trashCustomer))
  r = await req(`/api/trash/customers/${created.trashCustomer}/restore`, { method: 'POST' })
  assert.equal(r.res.status, 200)
  ok('客户软删除 → 回收站 → 恢复')

  r = await req('/api/parts', { method: 'POST', body: JSON.stringify({ name: 'E2E 回收站配件', stock: 1 }) })
  created.trashPart = r.body.id
  r = await req(`/api/parts/${created.trashPart}`, { method: 'DELETE' })
  assert.equal(r.res.status, 204)
  assert.equal((await req(`/api/parts/${created.trashPart}`)).res.status, 404)
  r = await req('/api/trash/parts')
  assert.ok(r.body.some((p) => p.id === created.trashPart))
  r = await req(`/api/trash/parts/${created.trashPart}/restore`, { method: 'POST' })
  assert.equal(r.res.status, 200)
  ok('配件软删除 → 回收站 → 恢复')

  r = await req(`/api/customers/${created.customer}`, { method: 'DELETE' })
  assert.equal(r.res.status, 409)
  ok('有工单的客户禁止删除')

  r = await req(`/api/parts/${created.part}?hard=1`, { method: 'DELETE' })
  assert.equal(r.res.status, 409)
  ok('被工单引用的配件禁止彻底删除')

  r = await req(`/api/orders/${created.order}/status`, { method: 'PATCH', body: JSON.stringify({ status: 'completed' }) })
  assert.equal(r.body.status, 'completed')
  assert.ok(r.body.completed_at)
  r = await req(`/api/orders/${created.order}/payment`, { method: 'PATCH', body: JSON.stringify({ paid_cents: 33000, payment_method: 'cash' }) })
  assert.equal(r.body.payment_status, 'paid')
  r = await req(`/api/orders/${created.order}/followup`, {
    method: 'PATCH',
    body: JSON.stringify({ follow_up_at: TODAY, follow_up_note: 'E2E 回访正常', rating: 5 }),
  })
  assert.equal(r.body.rating, 5)
  assert.ok(r.body.follow_up_at)
  ok('状态流转与收款结清 + 回访记录')

  console.log('媒体上传校验与 Range')
  r = await fetch(`${BASE}/api/orders/${created.order}/media`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/svg+xml', 'X-File-Name': 'bad.svg', Cookie: COOKIE },
    body: '<svg xmlns="http://www.w3.org/2000/svg"></svg>',
  })
  assert.equal(r.status, 415)
  ok('拒绝 SVG 上传（XSS 防护）')

  const uploaded = await fetch(`${BASE}/api/orders/${created.order}/media?category=serial`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/jpeg', 'X-File-Name': 'range-test.jpg', Cookie: COOKIE },
    body: JPEG,
  })
  assert.equal(uploaded.status, 201)
  const media = await uploaded.json()
  assert.equal(media.category, 'serial')
  const range = await fetch(BASE + media.url, { headers: { Range: 'bytes=0-99', Cookie: COOKIE } })
  assert.equal(range.status, 206)
  assert.match(range.headers.get('content-range') || '', /^bytes 0-99\//)
  assert.equal((await range.arrayBuffer()).byteLength, 100)
  ok('媒体分类与 Range')

  r = await req('/api/reports?months=1')
  assert.equal(r.res.status, 200)
  assert.ok(Array.isArray(r.body.monthly) && r.body.monthly.length === 1)
  assert.ok(r.body.stats.orders >= 1)
  assert.ok(Array.isArray(r.body.services))
  assert.ok(Array.isArray(r.body.staff) && r.body.staff.length >= 1)
  assert.ok(r.body.staff.some((s) => s.commissionCents > 0))
  ok('经营报表 + 员工提成')

  console.log('模板接口')
  r = await req('/api/templates', {
    method: 'POST',
    body: JSON.stringify({ name: 'E2E 测试配置', purpose: 'office', budget_cents: 500000, labor_fee_cents: 20000, items: [{ part_id: created.part, qty: 2, unit_price_cents: 0 }] }),
  })
  assert.equal(r.res.status, 201)
  created.template = r.body.id
  assert.equal(r.body.total_cents, 20000 + 36000)
  ok('创建配置并按当前售价汇总')

  r = await req(`/api/templates/${created.template}`, { method: 'PUT', body: JSON.stringify({ name: 'E2E 测试配置改', purpose: 'office', labor_fee_cents: 10000, items: [{ part_id: created.part, qty: 1 }] }) })
  assert.equal(r.body.name, 'E2E 测试配置改')
  assert.equal(r.body.total_cents, 28000)
  ok('更新配置')

  console.log('备份与导出')
  r = await req('/api/settings')
  assert.equal(r.res.status, 200)
  assert.ok(r.body.shop_name)
  const settings = r.body
  r = await req('/api/settings', { method: 'PUT', body: JSON.stringify(settings) })
  assert.equal(r.res.status, 200)
  ok('读取 / 保存设置')

  const backup = await fetch(`${BASE}/api/backup`, { headers: { Cookie: COOKIE } })
  assert.equal(backup.status, 200)
  assert.match(backup.headers.get('content-type') || '', /application\/zip/)
  const zip = Buffer.from(await backup.arrayBuffer())
  assert.ok(zip.length > 1000)
  assert.equal(zip.subarray(0, 2).toString(), 'PK')
  ok('完整备份下载（zip 含数据库 + 媒体）')

  const exportRes = await fetch(`${BASE}/api/export`, { headers: { Cookie: COOKIE } })
  assert.equal(exportRes.status, 200)
  const data = await exportRes.json()
  assert.ok(Array.isArray(data.orders) && Array.isArray(data.parts))
  assert.equal(data.app, '装机管家')
  ok('全量 JSON 导出')


  console.log('默认自备 / 验收单 / 分享次数')
  r = await req('/api/orders', {
    method: 'POST',
    body: JSON.stringify({
      customer_id: created.customer,
      appointment_at: `${TODAY}T15:00`,
      labor_fee_cents: 20000,
      items: [{ name: '客户自带内存', qty: 1, unit_price_cents: 30000 }],
    }),
  })
  assert.equal(r.res.status, 201, JSON.stringify(r.body))
  created.defaultOrder = r.body.id
  assert.equal(r.body.parts_source, 'customer')
  assert.equal(r.body.total_cents, 20000)
  assert.equal(r.body.items[0].unit_price_cents, 0)
  ok('新建工单默认客户自备配件')

  const acc = await fetch(`${BASE}/api/orders/${created.order}/acceptance.pdf`, { headers: { Cookie: COOKIE } })
  assert.equal(acc.status, 200)
  const accBytes = Buffer.from(await acc.arrayBuffer())
  assert.equal(accBytes.subarray(0, 4).toString(), '%PDF')
  assert.ok(accBytes.length > 5000)
  ok('验收单 PDF 生成')

  r = await req(`/api/orders/${created.order}/share?expires=7&maxViews=1`, { method: 'POST' })
  assert.equal(r.res.status, 200)
  assert.equal(r.body.max_views, 1)
  const limitToken = r.body.token
  r = await req(`/api/share/${limitToken}`)
  assert.equal(r.res.status, 200)
  r = await req(`/api/share/${limitToken}`)
  assert.equal(r.res.status, 404, '超过访问次数后应失效')
  await req(`/api/orders/${created.order}/share`, { method: 'DELETE' })
  ok('分享链接访问次数限制')

  console.log('采购单流程')
  r = await req('/api/purchases', {
    method: 'POST',
    body: JSON.stringify({ supplier: 'E2E 供应商', expected_at: `${TODAY}T18:00`, items: [{ part_id: created.part, qty: 3, cost_cents: 9000 }] }),
  })
  assert.equal(r.res.status, 201, JSON.stringify(r.body))
  let purchase = r.body
  created.purchase = purchase.id
  assert.equal(purchase.total_cents, 27000)
  assert.equal(purchase.items.length, 1)
  assert.equal(purchase.status, 'ordered')
  r = await req('/api/purchases/summary')
  assert.equal(r.res.status, 200)
  assert.ok(r.body.suppliers.some((x) => x.supplier === 'E2E 供应商'))
  r = await req(`/api/purchases/${purchase.id}/cancel`, { method: 'POST' })
  assert.equal(r.body.status, 'cancelled')
  r = await req(`/api/purchases/${purchase.id}`, { method: 'DELETE' })
  assert.equal(r.res.status, 204)
  created.purchase = null
  ok('采购单创建 / 供应商汇总 / 取消 / 删除')

  if (process.env.SMOKE_FULL === '1') {
    r = await req('/api/purchases', {
      method: 'POST',
      body: JSON.stringify({ supplier: 'E2E 发票供应商', items: [{ part_id: created.part, qty: 2, cost_cents: 9000 }] }),
    })
    assert.equal(r.res.status, 201, JSON.stringify(r.body))
    const invPurchase = r.body
    r = await req('/api/purchase-invoices', {
      method: 'POST',
      body: JSON.stringify({ invoice_no: 'E2E-INV-001', purchase_id: invPurchase.id, invoice_type: 'vat_special', amount_cents: 12000, tax_cents: 1500 }),
    })
    assert.equal(r.res.status, 201, JSON.stringify(r.body))
    const invoice = r.body
    assert.equal(invoice.amount_cents, 12000)
    r = await req('/api/purchase-invoices', {
      method: 'POST',
      body: JSON.stringify({ invoice_no: 'E2E-INV-001', purchase_id: invPurchase.id, amount_cents: 100 }),
    })
    assert.equal(r.res.status, 409, '重复发票号码应拒绝')
    r = await req('/api/purchase-invoices', {
      method: 'POST',
      body: JSON.stringify({ invoice_no: 'E2E-INV-002', purchase_id: invPurchase.id, amount_cents: 20000 }),
    })
    assert.equal(r.res.status, 422, '超额开票应拒绝')
    r = await req(`/api/purchase-invoices?purchase_id=${invPurchase.id}`)
    assert.equal(r.body.length, 1)
    r = await req(`/api/purchase-invoices/${invoice.id}`, { method: 'DELETE' })
    assert.equal(r.res.status, 204)
    r = await req(`/api/purchases/${invPurchase.id}`, { method: 'DELETE' })
    assert.equal(r.res.status, 204)
    ok('采购发票登记 / 重复与超额校验 / 删除')
  }

  if (process.env.SMOKE_FULL === '1') {
    r = await req('/api/purchases', {
      method: 'POST',
      body: JSON.stringify({ supplier: 'E2E 到货供应商', items: [{ part_id: created.part, qty: 3, cost_cents: 9000 }] }),
    })
    assert.equal(r.res.status, 201, JSON.stringify(r.body))
    purchase = r.body
    const beforeStock = (await req(`/api/parts/${created.part}`)).body.stock
    r = await req(`/api/purchases/${purchase.id}/arrive`, {
      method: 'POST',
      body: JSON.stringify({ items: [{ id: purchase.items[0].id, received_qty: 2 }], update_cost: true }),
    })
    assert.equal(r.res.status, 200, JSON.stringify(r.body))
    assert.equal(r.body.status, 'partial')
    assert.equal(r.body.received_now, 2)
    assert.equal(r.body.updated_costs, 1)
    const afterStock = (await req(`/api/parts/${created.part}`)).body.stock
    assert.equal(afterStock, beforeStock + 2)
    r = await req(`/api/purchases/${purchase.id}/arrive`, {
      method: 'POST',
      body: JSON.stringify({ items: [{ id: purchase.items[0].id, received_qty: 1 }] }),
    })
    assert.equal(r.res.status, 200, JSON.stringify(r.body))
    assert.equal(r.body.status, 'arrived')
    assert.equal(r.body.received_now, 1)
    assert.equal((await req(`/api/parts/${created.part}`)).body.stock, beforeStock + 3)
    r = await req('/api/purchase-returns', {
      method: 'POST',
      body: JSON.stringify({ purchase_id: purchase.id, reason: 'E2E 退货', items: [{ purchase_item_id: purchase.items[0].id, qty: 1 }] }),
    })
    assert.equal(r.res.status, 201, JSON.stringify(r.body))
    const ret = r.body
    assert.equal(ret.refund_cents, 9000)
    assert.equal((await req(`/api/parts/${created.part}`)).body.stock, beforeStock + 2)
    r = await req('/api/purchase-returns', {
      method: 'POST',
      body: JSON.stringify({ purchase_id: purchase.id, items: [{ purchase_item_id: purchase.items[0].id, qty: 99 }] }),
    })
    assert.equal(r.res.status, 422, '超量退货应被拒绝')
    r = await req(`/api/purchase-returns/${ret.id}/refund`, { method: 'POST', body: JSON.stringify({ amount_cents: 9000 }) })
    assert.equal(r.res.status, 200)
    assert.equal(r.body.refunded_cents, 9000)
    r = await req(`/api/purchases/${purchase.id}/pay`, { method: 'POST', body: JSON.stringify({ amount_cents: 10000, method: 'wechat' }) })
    assert.equal(r.res.status, 201)
    assert.equal(r.body.payment_status, 'partial')
    ok('采购分次到货 / 退货扣库存 / 供应商退款 / 付款对账（SMOKE_FULL）')

    const logo = await fetch(`${BASE}/api/settings/logo`, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg', Cookie: COOKIE },
      body: JPEG,
    })
    assert.equal(logo.status, 200, await logo.clone().text())
    const logoBody = await logo.json()
    assert.match(logoBody.shop_logo, /logo-\d+\.(jpg|png|webp)$/)
    const logoRes = await fetch(BASE + logoBody.url, { headers: { Cookie: COOKIE } })
    assert.equal(logoRes.status, 200)
    ok('店铺 Logo 上传与访问（SMOKE_FULL）')
  }

  console.log('设置扩展 / 员工账号权限')
  r = await req('/api/settings', { method: 'PUT', body: JSON.stringify({ quote_template: 'detailed', quote_note: 'E2E 附注', desktop_notify_enabled: true }) })
  assert.equal(r.res.status, 200)
  assert.equal(r.body.quote_template, 'detailed')
  assert.equal(r.body.quote_note, 'E2E 附注')
  assert.equal(r.body.desktop_notify_enabled, true)
  await req('/api/settings', { method: 'PUT', body: JSON.stringify({ quote_template: 'classic', quote_note: '', desktop_notify_enabled: false, shop_logo: '' }) })
  ok('报价单模板 / 附注 / 桌面提醒设置')

  r = await req('/api/accounts', {
    method: 'POST',
    body: JSON.stringify({ username: 'e2e_engineer', password: 'engineer123', role: 'engineer', staff_id: created.staff }),
  })
  assert.equal(r.res.status, 201, JSON.stringify(r.body))
  created.engineerAccount = r.body.id
  assert.equal(r.body.role, 'engineer')
  const engLogin = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'e2e_engineer', password: 'engineer123' }),
  })
  assert.equal(engLogin.status, 200)
  const ENG_COOKIE = (engLogin.headers.get('set-cookie') || '').split(';')[0]
  async function engReq(path, options = {}) {
    const res = await fetch(BASE + path, {
      ...options,
      headers: { 'Content-Type': 'application/json', Cookie: ENG_COOKIE, ...(options.headers || {}) },
    })
    const text = await res.text()
    let body = null
    try { body = text ? JSON.parse(text) : null } catch { body = text }
    return { res, body }
  }
  r = await engReq('/api/customers', { method: 'POST', body: JSON.stringify({ name: '越权客户' }) })
  assert.equal(r.res.status, 403)
  r = await engReq('/api/accounts')
  assert.equal(r.res.status, 403)
  r = await engReq('/api/orders')
  assert.equal(r.res.status, 200)
  assert.ok(r.body.items.every((o) => o.staff_id === created.staff), '员工只能看到指派给自己的工单')
  assert.ok(r.body.items.some((o) => o.id === created.order))
  assert.ok(!r.body.items.some((o) => o.id === created.serviceOrder))
  r = await engReq(`/api/orders/${created.serviceOrder}`)
  assert.equal(r.res.status, 403)
  ok('员工账号仅能访问被指派工单')

  console.log('昵称与自助资料')
  r = await req('/api/auth/status')
  assert.equal(r.res.status, 200)
  assert.equal(r.body.account.username, 'xiaozuozhuangji')
  assert.ok(r.body.account.nickname, '主账户应有默认昵称')
  const originNickname = r.body.account.nickname
  r = await req('/api/auth/profile', { method: 'PATCH', body: JSON.stringify({ nickname: '测试昵称' }) })
  assert.equal(r.res.status, 200)
  assert.equal(r.body.account.nickname, '测试昵称')
  assert.equal(r.body.account.username, 'xiaozuozhuangji')
  r = await req('/api/auth/status')
  assert.equal(r.body.account.nickname, '测试昵称')
  await req('/api/auth/profile', { method: 'PATCH', body: JSON.stringify({ nickname: originNickname }) })

  r = await engReq('/api/auth/profile', { method: 'PATCH', body: JSON.stringify({ nickname: '小李师傅' }) })
  assert.equal(r.res.status, 200)
  assert.equal(r.body.account.nickname, '小李师傅')
  assert.equal(r.body.account.username, 'e2e_engineer')
  r = await engReq('/api/auth/password', { method: 'PATCH', body: JSON.stringify({ old_password: 'wrong', new_password: 'newpass123' }) })
  assert.equal(r.res.status, 422)
  r = await engReq('/api/auth/password', { method: 'PATCH', body: JSON.stringify({ old_password: 'engineer123', new_password: 'newpass123' }) })
  assert.equal(r.res.status, 200)
  r = await engReq('/api/auth/status')
  assert.equal(r.res.status, 200, '自助改密后当前会话应保持有效')
  const relogin = await fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: 'e2e_engineer', password: 'newpass123' }),
  })
  assert.equal(relogin.status, 200, '应可用新密码登录')
  r = await req(`/api/accounts/${created.engineerAccount}`, { method: 'PATCH', body: JSON.stringify({ nickname: '管理员改名' }) })
  assert.equal(r.res.status, 200)
  assert.equal(r.body.nickname, '管理员改名')
  assert.equal(r.body.username, 'e2e_engineer')
  ok('昵称与用户名分离、自助改昵称/改密码、主账户管理昵称')

  console.log('账户头像与动态图标')
  r = await req('/api/auth/avatar')
  assert.equal(r.res.status, 404, '初始应无头像')
  r = await req('/api/auth/avatar', {
    method: 'POST',
    headers: { 'Content-Type': 'image/png' },
    body: Buffer.from('not-an-image'),
  })
  assert.equal(r.res.status, 415, '伪装 MIME 应被拒绝')
  const avatarRes = await fetch(`${BASE}/api/auth/avatar`, {
    method: 'POST',
    headers: { 'Content-Type': 'image/jpeg', Cookie: COOKIE },
    body: JPEG,
  })
  assert.equal(avatarRes.status, 200, await avatarRes.clone().text())
  const avatarBody = await avatarRes.json()
  assert.ok(avatarBody.account.avatar.endsWith('.jpg'))
  COOKIE = (avatarRes.headers.get('set-cookie') || '').split(';')[0] || COOKIE
  const avatarGet = await fetch(`${BASE}/api/auth/avatar`, { headers: { Cookie: COOKIE } })
  assert.equal(avatarGet.status, 200)
  assert.equal(avatarGet.headers.get('content-type'), 'image/jpeg')
  assert.deepEqual(Buffer.from(await avatarGet.arrayBuffer()), JPEG)
  const ownerName = process.env.APP_USERNAME || 'xiaozuozhuangji'
  const brandRes = await fetch(`${BASE}/api/auth/login-brand?username=${encodeURIComponent(ownerName)}`)
  assert.equal(brandRes.status, 200)
  const brandBody = await brandRes.json()
  assert.equal(brandBody.hasAvatar, true, '登录页应识别到当前账户头像')
  assert.ok(brandBody.avatarUrl.includes('/api/auth/login-avatar?u='))
  const loginAvatar = await fetch(`${BASE}${brandBody.avatarUrl}`)
  assert.equal(loginAvatar.status, 200)
  assert.deepEqual(Buffer.from(await loginAvatar.arrayBuffer()), JPEG, '登录页头像应返回用户上传的图片')
  r = await req('/api/auth/status')
  assert.ok(r.body.account.avatar.endsWith('.jpg'))
  const manifestRes = await fetch(`${BASE}/manifest.webmanifest`, { headers: { Cookie: COOKIE } })
  assert.equal(manifestRes.status, 200)
  const manifest = await manifestRes.json()
  assert.ok(manifest.icons[0].src.includes('/api/auth/avatar?v='), 'PWA 图标应跟随头像')
  r = await engReq('/api/auth/avatar', { method: 'POST', headers: { 'Content-Type': 'image/jpeg' }, body: JPEG })
  assert.equal(r.res.status, 200, '员工账号也应能上传头像')
  const engAvatar = (await engReq('/api/auth/status')).body.account.avatar
  assert.ok(engAvatar.endsWith('.jpg'))
  const otherAvatar = await fetch(`${BASE}/api/accounts/${created.engineerAccount}/avatar`, { headers: { Cookie: COOKIE } })
  assert.equal(otherAvatar.status, 200)
  r = await req('/api/auth/avatar', { method: 'DELETE' })
  assert.equal(r.res.status, 200)
  assert.equal(r.body.account.avatar, '')
  const brandAfter = await (await fetch(`${BASE}/api/auth/login-brand?username=${encodeURIComponent(ownerName)}`)).json()
  assert.equal(brandAfter.hasAvatar, false, '移除头像后登录页应回退默认图标')
  r = await engReq('/api/auth/avatar', { method: 'DELETE' })
  assert.equal(r.res.status, 200)
  ok('头像上传/读取/删除、魔数校验、员工权限与动态 PWA 图标')

  // 定时预约提醒配置与扫描（不配置外部通道时只返回扫描结果）
  r = await req('/api/notify/config', {
    method: 'PUT',
    body: JSON.stringify({ events: { reminder: true }, reminder_lead_minutes: 90 }),
  })
  assert.equal(r.res.status, 200)
  assert.equal(r.body.events.reminder, true)
  assert.equal(r.body.reminder_lead_minutes, 90)
  r = await req('/api/notify/reminders')
  assert.equal(r.res.status, 200)
  assert.equal(r.body.lead_minutes, 90)
  r = await req('/api/notify/reminders/run', { method: 'POST' })
  assert.equal(r.res.status, 200)
  assert.equal(typeof r.body.scanned, 'number')
  await req('/api/notify/config', { method: 'PUT', body: JSON.stringify({ events: { reminder: false }, reminder_lead_minutes: 60 }) })
  ok('定时预约提醒配置、待提醒列表与去重扫描')

  // 发票本地一致性校验与验真状态
  const verifyPart = (await req('/api/parts', {
    method: 'POST',
    body: JSON.stringify({ name: 'E2E 验真配件', category: '其他', cost_cents: 5000, sale_cents: 8000, stock: 0 }),
  })).body
  const verifyPurchase = (await req('/api/purchases', {
    method: 'POST',
    body: JSON.stringify({ supplier: 'E2E 验真供应商', items: [{ part_id: verifyPart.id, qty: 1, cost_cents: 5000 }] }),
  })).body
  const verifyInvoice = (await req('/api/purchase-invoices', {
    method: 'POST',
    body: JSON.stringify({ invoice_no: `E2E-V${Date.now().toString().slice(-10)}`, purchase_id: verifyPurchase.id, amount_cents: 5000, tax_cents: 650 }),
  })).body
  r = await req(`/api/purchase-invoices/${verifyInvoice.id}/verify`, { method: 'POST' })
  assert.equal(r.res.status, 200)
  assert.equal(r.body.verify_status, 'unverified', '未配置外部查验服务时应为本地校验通过')
  assert.ok(r.body.verify_message.includes('本地校验通过'))
  await req(`/api/purchase-invoices/${verifyInvoice.id}`, { method: 'DELETE' })
  await req(`/api/purchases/${verifyPurchase.id}`, { method: 'DELETE' })
  await req(`/api/parts/${verifyPart.id}?hard=1`, { method: 'DELETE' })
  ok('采购发票本地一致性校验与验真状态')

  // SSE 多端实时同步：监听端收到其他客户端写入的变更事件
  const sseAbort = new AbortController()
  try {
    const sse = await fetch(`${BASE}/api/events?clientId=SMOKE-LISTENER`, {
      headers: { Cookie: COOKIE },
      signal: sseAbort.signal,
    })
    assert.equal(sse.status, 200)
    assert.match(sse.headers.get('content-type') || '', /text\/event-stream/)
    const reader = sse.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''
    const readUntil = async (marker) => {
      const deadline = Date.now() + 6000
      while (Date.now() < deadline) {
        if (buffer.includes(marker)) return buffer
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
      }
      throw new Error(`未收到 SSE 事件：${marker}`)
    }
    await readUntil('event: hello')
    const ping = await req('/api/parts', {
      method: 'POST',
      headers: { 'X-Client-Id': 'SMOKE-WRITER' },
      body: JSON.stringify({ name: 'E2E SSE 配件', category: '其他', cost_cents: 1000, sale_cents: 2000 }),
    })
    assert.equal(ping.res.status, 201)
    const chunk = await readUntil('event: change')
    assert.match(chunk, /"scope":"parts"/)
    assert.match(chunk, /"origin":"SMOKE-WRITER"/)
    await req(`/api/parts/${ping.body.id}?hard=1`, { method: 'DELETE' })
    ok('SSE 多端实时变更广播与来源标识')
  } finally {
    sseAbort.abort()
  }

  if (process.env.SMOKE_FULL === '1') {
    const exp = await (await fetch(`${BASE}/api/export`, { headers: { Cookie: COOKIE } })).json()
    const imp = await req('/api/import', { method: 'POST', body: JSON.stringify(exp) })
    assert.equal(imp.res.status, 200, JSON.stringify(imp.body))
    assert.equal(imp.body.ok, true)
    assert.ok(imp.body.counts.orders >= 3)
    r = await req('/api/orders?pageSize=50')
    assert.ok(r.body.items.some((o) => o.id === created.serviceOrder))
    ok('全量 JSON 导入回环（SMOKE_FULL）')
  }

  console.log(`\nAPI 冒烟测试通过：${passed} 项`)
} catch (err) {
  console.error('\nAPI 冒烟测试失败:', err.message)
  process.exitCode = 1
} finally {
  if (created.engineerAccount) await req(`/api/accounts/${created.engineerAccount}`, { method: 'DELETE' }).catch(() => {})
  if (created.purchase) await req(`/api/purchases/${created.purchase}`, { method: 'DELETE' }).catch(() => {})
  if (created.defaultOrder) await req(`/api/orders/${created.defaultOrder}?hard=1`, { method: 'DELETE' }).catch(() => {})
  if (created.customerOrder) await req(`/api/orders/${created.customerOrder}?hard=1`, { method: 'DELETE' }).catch(() => {})
  if (created.serviceOrder) await req(`/api/orders/${created.serviceOrder}?hard=1`, { method: 'DELETE' }).catch(() => {})
  if (created.order) await req(`/api/orders/${created.order}?hard=1`, { method: 'DELETE' }).catch(() => {})
  if (created.staff) await req(`/api/staff/${created.staff}`, { method: 'DELETE' }).catch(() => {})
  if (created.template) await req(`/api/templates/${created.template}`, { method: 'DELETE' }).catch(() => {})
  if (created.part) await req(`/api/parts/${created.part}?hard=1`, { method: 'DELETE' }).catch(() => {})
  if (created.trashPart) await req(`/api/parts/${created.trashPart}?hard=1`, { method: 'DELETE' }).catch(() => {})
  if (created.trashCustomer) await req(`/api/customers/${created.trashCustomer}?hard=1`, { method: 'DELETE' }).catch(() => {})
  if (created.customer) await req(`/api/customers/${created.customer}?hard=1`, { method: 'DELETE' }).catch(() => {})
  console.log('测试数据已清理')
}
