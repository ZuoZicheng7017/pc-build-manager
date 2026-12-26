import { useEffect, useMemo, useState } from 'react'
import { AlertTriangle, Banknote, CheckCircle2, ClipboardList, Download, ExternalLink, FileText, PackageCheck, Paperclip, Plus, ReceiptText, RotateCcw, ShieldCheck, Trash2, Truck, Upload, Wallet, XCircle } from 'lucide-react'
import type { InvoiceType, Part, PaymentMethod, PurchaseInvoice, PurchaseOrder, PurchaseOrderItem, PurchaseReturn, PurchaseSummary } from '../../shared/types'
import { PAYMENT_METHOD_LABELS, PAYMENT_METHODS } from '../../shared/types'
import { api, errorMessage } from '../lib/api'
import { useApi, useDebounced, useDocTitle } from '../lib/hooks'
import { money, moneyInput, parseMoney } from '../lib/format'
import { downloadCsv } from '../lib/export'
import { useFeedback } from '../lib/feedback'
import { Badge, Button, EmptyState, ErrorBlock, Field, Input, ListSkeleton, Modal, PageHeader, SearchInput, Select, StatCard, Tabs, Textarea } from '../components/ui'
import { PaymentBadge } from '../components/badges'

type PurchaseRow = PurchaseOrder & { part_summary?: string; item_count?: number; ordered_qty?: number; received_qty?: number }

type DraftItem = { part_id: number; qty: string; cost: string; note: string }

const STATUS_LABEL: Record<PurchaseOrder['status'], string> = {
  ordered: '待到货',
  partial: '部分到货',
  arrived: '已到货',
  cancelled: '已取消',
}

const STATUS_TONE: Record<PurchaseOrder['status'], 'blue' | 'amber' | 'green' | 'slate'> = {
  ordered: 'blue',
  partial: 'amber',
  arrived: 'green',
  cancelled: 'slate',
}

const emptyItem = (): DraftItem => ({ part_id: 0, qty: '1', cost: '', note: '' })

export default function Purchases() {
  useDocTitle('采购管理')
  const { toast, confirm } = useFeedback()
  const [status, setStatus] = useState('all')
  const [q, setQ] = useState('')
  const [supplier, setSupplier] = useState('')
  const debouncedQ = useDebounced(q)

  const { data: list, loading, error, reload } = useApi<PurchaseRow[]>(
    () => api.purchases.list({ q: debouncedQ || undefined, status: ['all', 'returns', 'invoices'].includes(status) ? undefined : status, supplier: supplier || undefined }),
    [debouncedQ, status, supplier],
  )
  const { data: summary, reload: reloadSummary } = useApi<PurchaseSummary>(() => api.purchases.summary(), [])
  const { data: parts } = useApi<Part[]>(() => api.parts.list(), [])
  const { data: returnsList, reload: reloadReturns } = useApi<PurchaseReturn[]>(
    () => status === 'returns' ? api.purchases.returns() : Promise.resolve([]),
    [status],
  )
  const { data: invoicesList, reload: reloadInvoices } = useApi<PurchaseInvoice[]>(
    () => status === 'invoices' ? api.invoices.list({ q: debouncedQ || undefined }) : Promise.resolve([]),
    [status, debouncedQ],
  )

  const refresh = () => { reload(); reloadSummary(); reloadReturns(); reloadInvoices() }

  // 新建 / 编辑
  const [editorOpen, setEditorOpen] = useState(false)
  const [editing, setEditing] = useState<PurchaseRow | null>(null)
  const [supplierInput, setSupplierInput] = useState('')
  const [expectedAt, setExpectedAt] = useState('')
  const [note, setNote] = useState('')
  const [draftItems, setDraftItems] = useState<DraftItem[]>([emptyItem()])
  const [saving, setSaving] = useState(false)

  // 到货入库
  const [arriveTarget, setArriveTarget] = useState<PurchaseOrder | null>(null)
  const [arriveQty, setArriveQty] = useState<Record<number, string>>({})
  const [updateCost, setUpdateCost] = useState(false)
  const [arriving, setArriving] = useState(false)

  // 付款
  const [payTarget, setPayTarget] = useState<PurchaseOrder | null>(null)
  const [payAmount, setPayAmount] = useState('')
  const [payMethod, setPayMethod] = useState<PaymentMethod>('wechat')
  const [payNote, setPayNote] = useState('')
  const [paying, setPaying] = useState(false)

  // 采购退货与退款
  const [returnTarget, setReturnTarget] = useState<PurchaseOrder | null>(null)
  const [returnQty, setReturnQty] = useState<Record<number, string>>({})
  const [returnReason, setReturnReason] = useState('')
  const [returning, setReturning] = useState(false)
  const [refundTarget, setRefundTarget] = useState<PurchaseReturn | null>(null)
  const [refundAmount, setRefundAmount] = useState('')
  const [refunding, setRefunding] = useState(false)

  // 采购发票
  const [invoiceOpen, setInvoiceOpen] = useState(false)
  const [editingInvoice, setEditingInvoice] = useState<PurchaseInvoice | null>(null)
  const [invoiceNo, setInvoiceNo] = useState('')
  const [invoicePurchaseId, setInvoicePurchaseId] = useState(0)
  const [invoiceType, setInvoiceType] = useState<InvoiceType>('vat_normal')
  const [invoiceAmount, setInvoiceAmount] = useState('')
  const [invoiceTax, setInvoiceTax] = useState('')
  const [invoiceDate, setInvoiceDate] = useState('')
  const [invoiceNote, setInvoiceNote] = useState('')
  const [invoiceSaving, setInvoiceSaving] = useState(false)
  const [invoiceFile, setInvoiceFile] = useState<File | null>(null)

  const draftTotal = useMemo(
    () => draftItems.reduce((sum, item) => sum + (Number(item.qty) || 0) * parseMoney(item.cost), 0),
    [draftItems],
  )

  const openCreate = () => {
    setEditing(null)
    setSupplierInput('')
    setExpectedAt('')
    setNote('')
    setDraftItems([emptyItem()])
    setEditorOpen(true)
  }

  const openEdit = async (row: PurchaseRow) => {
    try {
      const detail = await api.purchases.get(row.id)
      setEditing(row)
      setSupplierInput(detail.supplier)
      setExpectedAt(detail.expected_at || '')
      setNote(detail.note || '')
      setDraftItems((detail.items ?? []).map((item) => ({
        part_id: item.part_id,
        qty: String(item.qty),
        cost: moneyInput(item.cost_cents),
        note: item.note || '',
      })))
      setEditorOpen(true)
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const savePurchase = async () => {
    if (!supplierInput.trim()) { toast('请填写供应商', 'error'); return }
    const items: PurchaseOrderItem[] = []
    for (const [index, item] of draftItems.entries()) {
      if (!item.part_id) { toast(`第 ${index + 1} 行请选择配件`, 'error'); return }
      const qty = Number(item.qty)
      if (!Number.isInteger(qty) || qty < 1) { toast(`第 ${index + 1} 行数量需为正整数`, 'error'); return }
      items.push({
        part_id: item.part_id,
        qty,
        cost_cents: parseMoney(item.cost),
        received_qty: 0,
        note: item.note.trim(),
      })
    }
    if (items.length === 0) { toast('至少添加一条采购明细', 'error'); return }
    setSaving(true)
    try {
      if (editing) {
        await api.purchases.update(editing.id, { supplier: supplierInput.trim(), expected_at: expectedAt, note, items })
        toast('采购单已更新')
      } else {
        await api.purchases.create({ supplier: supplierInput.trim(), expected_at: expectedAt, note, items })
        toast('采购单已创建，到货后记得确认入库')
      }
      setEditorOpen(false)
      refresh()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setSaving(false)
    }
  }

  const openArrive = async (row: PurchaseRow) => {
    try {
      const detail = await api.purchases.get(row.id)
      setArriveTarget(detail)
      const map: Record<number, string> = {}
      for (const item of detail.items ?? []) {
        if (item.id) map[item.id] = String(Math.max(0, item.qty - item.received_qty))
      }
      setArriveQty(map)
      setUpdateCost(false)
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const submitArrive = async () => {
    if (!arriveTarget) return
    setArriving(true)
    try {
      const items = (arriveTarget.items ?? []).map((item) => ({
        id: item.id as number,
        received_qty: Math.max(0, Math.floor(Number(arriveQty[item.id as number]) || 0)),
      }))
      const result = await api.purchases.arrive(arriveTarget.id, { items, update_cost: updateCost })
      toast(`本次入库 ${result.received_now ?? 0} 件${result.status === 'arrived' ? '，采购单已全部到货' : '，其余到货后可继续入库'}${result.updated_costs ? `；同步更新 ${result.updated_costs} 个配件成本` : ''}`)
      setArriveTarget(null)
      refresh()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setArriving(false)
    }
  }

  const openReturn = async (row: PurchaseRow) => {
    try {
      const detail = await api.purchases.get(row.id)
      setReturnTarget(detail)
      setReturnQty({})
      setReturnReason('')
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const submitReturn = async () => {
    if (!returnTarget) return
    const items = (returnTarget.items ?? [])
      .map((item) => ({ purchase_item_id: item.id as number, qty: Math.max(0, Math.floor(Number(returnQty[item.id as number]) || 0)) }))
      .filter((item) => item.qty > 0)
    if (items.length === 0) { toast('请填写至少一项退货数量', 'error'); return }
    setReturning(true)
    try {
      const created = await api.purchases.createReturn({ purchase_id: returnTarget.id, reason: returnReason.trim(), items })
      toast(`退货单 ${created.return_no} 已创建，库存已扣减，退款 ${money(created.refund_cents)}`)
      setReturnTarget(null)
      refresh()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setReturning(false)
    }
  }

  const openRefund = (row: PurchaseReturn) => {
    setRefundTarget(row)
    setRefundAmount(moneyInput(Math.max(0, row.refund_cents - row.refunded_cents)))
  }

  const submitRefund = async () => {
    if (!refundTarget) return
    const amount = parseMoney(refundAmount)
    if (amount <= 0) { toast('请输入退款金额', 'error'); return }
    setRefunding(true)
    try {
      await api.purchases.refundReturn(refundTarget.id, amount)
      toast('供应商退款已登记')
      setRefundTarget(null)
      refresh()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setRefunding(false)
    }
  }

  const openPay = (row: PurchaseRow) => {
    setPayTarget(row)
    setPayAmount(moneyInput(Math.max(0, row.total_cents - row.paid_cents)))
    setPayMethod('wechat')
    setPayNote('')
  }

  const submitPay = async () => {
    if (!payTarget) return
    const amount = parseMoney(payAmount)
    if (amount <= 0) { toast('请输入付款金额', 'error'); return }
    setPaying(true)
    try {
      await api.purchases.pay(payTarget.id, { amount_cents: amount, method: payMethod, note: payNote })
      toast('付款已记录')
      setPayTarget(null)
      refresh()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setPaying(false)
    }
  }

  const cancelPurchase = async (row: PurchaseRow) => {
    const ok = await confirm({ title: `取消采购单 ${row.po_no}？`, message: '取消后不再计入供应商欠款，也不能再确认到货。', confirmText: '取消采购单', danger: true })
    if (!ok) return
    try {
      await api.purchases.cancel(row.id)
      toast('采购单已取消')
      refresh()
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const removePurchase = async (row: PurchaseRow) => {
    const ok = await confirm({ title: `删除采购单 ${row.po_no}？`, message: '仅未到货且没有付款记录的采购单可以删除，删除后无法恢复。', confirmText: '彻底删除', danger: true })
    if (!ok) return
    try {
      await api.purchases.remove(row.id)
      toast('采购单已删除')
      refresh()
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  useEffect(() => {
    if (editorOpen && draftItems.length === 0) setDraftItems([emptyItem()])
  }, [editorOpen, draftItems.length])

  const exportCsv = () => {
    downloadCsv('采购单', [
      { label: '采购单号', value: (r) => r.po_no },
      { label: '供应商', value: (r) => r.supplier },
      { label: '状态', value: (r) => STATUS_LABEL[r.status] ?? r.status },
      { label: '预计到货', value: (r) => r.expected_at?.replace('T', ' ').slice(0, 16) },
      { label: '采购金额(元)', value: (r) => moneyInput(r.total_cents) },
      { label: '已付款(元)', value: (r) => moneyInput(r.paid_cents) },
      { label: '未付(元)', value: (r) => moneyInput(Math.max(0, r.total_cents - r.paid_cents)) },
      { label: '付款状态', value: (r) => r.payment_status },
      { label: '配件明细', value: (r) => r.part_summary },
      { label: '备注', value: (r) => r.note },
    ], list ?? [])
    toast(`已导出 ${list?.length ?? 0} 张采购单`)
  }

  const supplierOptions = useMemo(
    () => (summary?.suppliers ?? []).map((s) => s.supplier).filter(Boolean),
    [summary],
  )

  const openInvoice = (purchase?: PurchaseRow, invoice?: PurchaseInvoice) => {
    setEditingInvoice(invoice ?? null)
    setInvoiceNo(invoice?.invoice_no ?? '')
    setInvoicePurchaseId(invoice?.purchase_id ?? purchase?.id ?? 0)
    setInvoiceType(invoice?.invoice_type ?? 'vat_normal')
    setInvoiceAmount(invoice ? moneyInput(invoice.amount_cents) : purchase ? moneyInput(purchase.total_cents) : '')
    setInvoiceTax(invoice ? moneyInput(invoice.tax_cents) : '')
    setInvoiceDate(invoice?.issued_at ?? new Date().toISOString().slice(0, 10))
    setInvoiceNote(invoice?.note ?? '')
    setInvoiceFile(null)
    setInvoiceOpen(true)
  }

  const saveInvoice = async () => {
    if (!invoiceNo.trim()) { toast('请填写发票号码', 'error'); return }
    if (!invoicePurchaseId) { toast('请选择关联采购单', 'error'); return }
    const amountCents = parseMoney(invoiceAmount)
    if (amountCents <= 0) { toast('发票金额需大于 0', 'error'); return }
    const payload = {
      invoice_no: invoiceNo.trim(),
      purchase_id: invoicePurchaseId,
      invoice_type: invoiceType,
      amount_cents: amountCents,
      tax_cents: parseMoney(invoiceTax),
      issued_at: invoiceDate,
      note: invoiceNote.trim(),
    }
    setInvoiceSaving(true)
    try {
      const saved = editingInvoice
        ? await api.invoices.update(editingInvoice.id, payload)
        : await api.invoices.create(payload)
      if (invoiceFile) await api.invoices.uploadAttachment(saved.id, invoiceFile)
      toast(editingInvoice ? '发票已更新' : '发票已登记')
      setInvoiceOpen(false)
      refresh()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setInvoiceSaving(false)
    }
  }

  const removeInvoice = async (invoice: PurchaseInvoice) => {
    const ok = await confirm({
      title: '删除发票记录',
      message: `确定删除发票 ${invoice.invoice_no} 及其附件吗？`,
      confirmText: '删除',
      danger: true,
    })
    if (!ok) return
    try {
      await api.invoices.remove(invoice.id)
      toast('发票已删除')
      refresh()
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const uploadInvoiceFile = async (invoice: PurchaseInvoice, file: File) => {
    try {
      await api.invoices.uploadAttachment(invoice.id, file)
      toast('附件已上传')
      reloadInvoices()
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const [verifyingId, setVerifyingId] = useState<number | null>(null)
  const [verifyAllBusy, setVerifyAllBusy] = useState(false)

  const verifyInvoice = async (invoice: PurchaseInvoice) => {
    setVerifyingId(invoice.id)
    try {
      const result = await api.invoices.verify(invoice.id)
      if (result.verify_status === 'valid') toast('发票查验一致')
      else if (result.verify_status === 'invalid') toast(`查验未通过：${result.verify_message}`, 'error')
      else toast(result.verify_message || '查验服务暂不可用', 'error')
      reloadInvoices()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setVerifyingId(null)
    }
  }

  const verifyAllInvoices = async () => {
    setVerifyAllBusy(true)
    try {
      const r = await api.invoices.verifyAll()
      toast(`已验真 ${r.checked} 张：通过 ${r.valid}、异常 ${r.invalid}、服务错误 ${r.error}`)
      reloadInvoices()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setVerifyAllBusy(false)
    }
  }

  return (
    <div>
      <PageHeader
        title="采购管理"
        description="向供应商下单、到货入库、付款对账；到货可自动带出配件成本"
        actions={
          <>
            <Button variant="secondary" onClick={exportCsv} disabled={!list?.length}>
              <Download size={15} /> 导出 CSV
            </Button>
            <Button variant="secondary" onClick={() => openInvoice()}><FileText size={15} /> 登记发票</Button>
            <Button onClick={openCreate}><Plus size={15} /> 新建采购单</Button>
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatCard label="有效采购单" value={summary?.totals.orders ?? 0} hint="未取消的采购单" icon={<ClipboardList size={17} />} tone="brand" />
        <StatCard label="采购金额" value={money(summary?.totals.total_cents ?? 0)} hint="累计下单金额" icon={<Wallet size={17} />} tone="brand" />
        <StatCard label="已付款" value={money(summary?.totals.paid_cents ?? 0)} hint="已核销付款" icon={<CheckCircle2 size={17} />} tone="emerald" />
        <StatCard label="未付欠款" value={money(summary?.totals.unpaid_cents ?? 0)} hint="待与供应商对账" icon={<AlertTriangle size={17} />} tone={(summary?.totals.unpaid_cents ?? 0) > 0 ? 'amber' : 'brand'} />
      </div>

      {summary && summary.suppliers.length > 0 && (
        <div className="card mb-4 p-4 sm:p-4">
          <div className="mb-3 flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-amber-50 text-amber-600"><ReceiptText size={16} /></span>
            <div>
              <h2 className="text-sm font-semibold text-ink">供应商对账</h2>
              <p className="text-[11px] text-ink-3">点击供应商可筛选其采购单</p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {summary.suppliers.map((s) => (
              <button
                key={s.supplier}
                type="button"
                onClick={() => setSupplier(supplier === s.supplier ? '' : s.supplier)}
                className={`rounded-md border p-3 text-left transition ${supplier === s.supplier ? 'border-brand-300 bg-brand-50/50 ring-2 ring-brand-100' : 'border-line-2 hover:border-line hover:bg-surface/60'}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-medium text-ink">{s.supplier}</span>
                  <span className="shrink-0 text-[10px] text-ink-3">{s.orders} 单</span>
                </div>
                <div className="mt-1.5 flex items-baseline justify-between gap-2">
                  <span className="tabular text-sm font-semibold text-ink">{money(s.total_cents)}</span>
                  {s.unpaid_cents > 0
                    ? <span className="tabular text-[11px] font-medium text-rose-500">欠 {money(s.unpaid_cents)}</span>
                    : <span className="text-[11px] text-emerald-500">已结清</span>}
                </div>
                <p className="mt-1 text-[10px] text-ink-3">最近：{s.last_at ? s.last_at.replace('T', ' ').slice(0, 16) : '—'}</p>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="card mb-4 p-3 sm:p-4">
        <Tabs
          value={status}
          onChange={setStatus}
          items={[
            { key: 'all', label: '全部' },
            { key: 'ordered', label: '待到货' },
            { key: 'partial', label: '部分到货' },
            { key: 'arrived', label: '已到货' },
            { key: 'cancelled', label: '已取消' },
            { key: 'returns', label: `退货记录${returnsList?.length ? ` (${returnsList.length})` : ''}` },
            { key: 'invoices', label: `发票管理${invoicesList?.length ? ` (${invoicesList.length})` : ''}` },
          ]}
        />
        {status !== 'returns' && <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-line-2 pt-3">
          <SearchInput
            value={q}
            onChange={setQ}
            placeholder={status === 'invoices' ? '搜索发票号码、供应商、采购单号…' : '搜索采购单号、供应商、备注…'}
            className="w-full sm:max-w-xs"
          />
          {supplier && (
            <button type="button" onClick={() => setSupplier('')} className="rounded-full bg-brand-50 px-2.5 py-1 text-[11px] font-medium text-brand-700 hover:bg-brand-100">
              供应商：{supplier} ×
            </button>
          )}
          {status === 'invoices' ? (
            <div className="ml-auto flex items-center gap-2">
              <Button size="sm" variant="secondary" loading={verifyAllBusy} onClick={() => void verifyAllInvoices()}>
                <ShieldCheck size={13} /> 批量验真
              </Button>
              <Button size="sm" onClick={() => openInvoice()}><Plus size={14} /> 登记发票</Button>
              <span className="text-[11px] text-ink-3">共 {invoicesList?.length ?? 0} 张</span>
            </div>
          ) : list && <span className="ml-auto text-[11px] text-ink-3">共 {list.length} 张采购单</span>}
        </div>}
      </div>

      {status === 'invoices' ? (
        invoicesList && invoicesList.length > 0 ? (
          <div className="space-y-2.5">
            {invoicesList.map((inv) => (
              <div key={inv.id} className="card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-ink">{inv.invoice_no}</span>
                      <Badge tone={inv.invoice_type === 'vat_special' ? 'violet' : inv.invoice_type === 'receipt' ? 'slate' : 'blue'}>
                        {inv.invoice_type === 'vat_special' ? '增值税专票' : inv.invoice_type === 'receipt' ? '收据' : '增值税普票'}
                      </Badge>
                      {inv.verify_status && inv.verify_status !== 'unverified' && (
                        <Badge tone={inv.verify_status === 'valid' ? 'green' : inv.verify_status === 'invalid' ? 'red' : 'amber'}>
                          {inv.verify_status === 'valid' ? '验真一致' : inv.verify_status === 'invalid' ? '验真异常' : '查验失败'}
                        </Badge>
                      )}
                      <span className="text-xs font-medium text-ink-2">{inv.supplier || '—'}</span>
                    </div>
                    <p className="mt-1.5 text-[11px] text-ink-3">
                      关联采购单 {inv.po_no || `#${inv.purchase_id}`} · 开票日期 {inv.issued_at || '—'}
                    </p>
                    {inv.verify_message && <p className="mt-1 text-[11px] text-ink-3">查验：{inv.verify_message}</p>}
                    {inv.note && <p className="mt-1 text-[11px] text-ink-3">备注：{inv.note}</p>}
                  </div>
                  <div className="text-right">
                    <p className="tabular text-sm font-semibold text-ink">{money(inv.amount_cents)}</p>
                    {inv.tax_cents > 0 && <p className="tabular mt-0.5 text-[11px] text-ink-3">税额 {money(inv.tax_cents)}</p>}
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line-2 pt-3">
                  {inv.attachment ? (
                    <a href={api.invoices.attachmentUrl(inv.id)} target="_blank" rel="noreferrer" className="inline-flex h-8 items-center gap-1.5 rounded-lg border border-[#dbe3e8] bg-white px-3 text-xs font-medium text-brand-700 hover:bg-surface">
                      <ExternalLink size={13} /> 查看附件
                    </a>
                  ) : (
                    <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[#dbe3e8] bg-white px-3 text-xs font-medium text-ink-2 hover:bg-surface">
                      <Upload size={13} /> 上传附件
                      <input type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => {
                        const file = e.target.files?.[0]
                        if (file) void uploadInvoiceFile(inv, file)
                        e.target.value = ''
                      }} />
                    </label>
                  )}
                  {inv.attachment && (
                    <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg px-2.5 text-xs text-ink-3 hover:bg-surface hover:text-ink">
                      <Paperclip size={12} /> 替换附件
                      <input type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => {
                        const file = e.target.files?.[0]
                        if (file) void uploadInvoiceFile(inv, file)
                        e.target.value = ''
                      }} />
                    </label>
                  )}
                  <Button size="sm" variant="secondary" loading={verifyingId === inv.id} onClick={() => void verifyInvoice(inv)}>
                    <ShieldCheck size={13} /> 验真
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => openInvoice(undefined, inv)}>编辑</Button>
                  <Button size="sm" variant="ghost" className="ml-auto text-[#c8d5dd] hover:text-rose-600" onClick={() => void removeInvoice(inv)}>
                    <Trash2 size={13} /> 删除
                  </Button>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <div className="card">
            <EmptyState
              icon={<FileText size={22} />}
              title="还没有发票记录"
              description="登记供应商开具的发票号码、金额与附件，便于对账和凭证归档。"
              action={<Button size="sm" onClick={() => openInvoice()}><Plus size={14} /> 登记发票</Button>}
            />
          </div>
        )
      ) : status === 'returns' ? (
        returnsList && returnsList.length > 0 ? (
          <div className="space-y-2.5">
            {returnsList.map((ret) => (
              <div key={ret.id} className="card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-ink">{ret.return_no}</span>
                      <Badge tone={ret.refunded_cents >= ret.refund_cents ? 'green' : 'amber'}>
                        {ret.refunded_cents >= ret.refund_cents ? '退款已结清' : '待退款'}
                      </Badge>
                      <span className="text-xs font-medium text-ink-2">{ret.supplier}</span>
                    </div>
                    <p className="mt-1.5 text-[11px] text-ink-3">
                      关联采购单 {ret.po_no || `#${ret.purchase_id}`} · 创建 {ret.created_at.replace('T', ' ').slice(0, 16)}
                    </p>
                    {ret.reason && <p className="mt-1 text-[11px] text-ink-3">原因：{ret.reason}</p>}
                  </div>
                  <div className="text-right">
                    <p className="tabular text-sm font-semibold text-ink">应退 {money(ret.refund_cents)}</p>
                    <p className="tabular mt-0.5 text-[11px] text-ink-3">已退 {money(ret.refunded_cents)}</p>
                  </div>
                </div>
                {ret.refunded_cents < ret.refund_cents && (
                  <div className="mt-3 flex justify-end border-t border-line-2 pt-3">
                    <Button size="sm" variant="secondary" onClick={() => openRefund(ret)}><Banknote size={13} /> 登记供应商退款</Button>
                  </div>
                )}
              </div>
            ))}
          </div>
        ) : (
          <div className="card">
            <EmptyState
              icon={<RotateCcw size={22} />}
              title="还没有采购退货记录"
              description="对已入库的采购单创建退货单，系统会自动扣减库存并生成出库流水。"
            />
          </div>
        )
      ) : <>
      {error && <ErrorBlock message={error} onRetry={reload} />}
      {loading && !list && !error && <ListSkeleton rows={4} />}

      {!error && list && list.length === 0 && (
        <div className="card">
          <EmptyState
            icon={<Truck size={22} />}
            title={q || status !== 'all' || supplier ? '没有符合条件的采购单' : '还没有采购单'}
            description={q || status !== 'all' || supplier ? '换个筛选条件试试。' : '向供应商订货时建一张采购单，到货后确认入库即可增加库存。'}
            action={<Button size="sm" onClick={openCreate}><Plus size={14} /> 新建采购单</Button>}
          />
        </div>
      )}

      {list && list.length > 0 && (
        <div className="space-y-2.5">
          {list.map((row) => {
            const unpaid = Math.max(0, row.total_cents - row.paid_cents)
            return (
              <div key={row.id} className="card p-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-ink">{row.po_no}</span>
                      <Badge tone={STATUS_TONE[row.status]}>{STATUS_LABEL[row.status]}</Badge>
                      <PaymentBadge status={row.payment_status} />
                      <span className="text-xs font-medium text-ink-2">{row.supplier}</span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-ink-3">
                      下单 {row.ordered_at ? row.ordered_at.slice(0, 16) : '—'}
                      {row.expected_at ? ` · 预计到货 ${row.expected_at.slice(0, 16)}` : ''}
                      {row.arrived_at ? ` · 实际到货 ${row.arrived_at.slice(0, 16)}` : ''}
                    </p>
                    {row.part_summary && <p className="mt-1 line-clamp-2 text-[11px] text-ink-3">{row.part_summary}</p>}
                    {row.note && <p className="mt-1 text-[11px] text-ink-3">备注：{row.note}</p>}
                  </div>
                  <div className="text-right">
                    <p className="tabular text-sm font-semibold text-ink">{money(row.total_cents)}</p>
                    <p className="tabular mt-0.5 text-[11px] text-ink-3">已付 {money(row.paid_cents)}{unpaid > 0 ? ` · 欠 ${money(unpaid)}` : ''}</p>
                  </div>
                </div>
                {(row.status === 'partial' || (row.received_qty ?? 0) > 0) && (
                  <p className="mt-1 text-[11px] font-medium text-brand-700">
                    到货进度：{row.received_qty ?? 0} / {row.ordered_qty ?? 0} 件
                  </p>
                )}
                <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-line-2 pt-3">
                  {(row.status === 'ordered' || row.status === 'partial') && (
                    <Button size="sm" variant="secondary" onClick={() => void openArrive(row)}>
                      <PackageCheck size={13} /> {row.status === 'partial' ? '继续到货' : '确认到货'}
                    </Button>
                  )}
                  {row.status === 'ordered' && (
                    <Button size="sm" variant="ghost" onClick={() => void openEdit(row)}>编辑</Button>
                  )}
                  {(row.status === 'partial' || row.status === 'arrived') && (
                    <Button size="sm" variant="ghost" onClick={() => void openReturn(row)}><RotateCcw size={13} /> 退货</Button>
                  )}
                  {row.status !== 'cancelled' && unpaid > 0 && (
                    <Button size="sm" variant="secondary" onClick={() => openPay(row)}><Banknote size={13} /> 记付款</Button>
                  )}
                  {row.status !== 'cancelled' && (
                    <Button size="sm" variant="ghost" onClick={() => openInvoice(row)}><FileText size={13} /> 登记发票</Button>
                  )}
                  {row.status === 'ordered' && (
                    <Button size="sm" variant="ghost" className="text-ink-3 hover:text-amber-600" onClick={() => void cancelPurchase(row)}>
                      <XCircle size={13} /> 取消
                    </Button>
                  )}
                  {row.status === 'ordered' && row.paid_cents === 0 && (
                    <Button size="sm" variant="ghost" className="ml-auto text-[#c8d5dd] hover:text-rose-600" onClick={() => void removePurchase(row)}>
                      <Trash2 size={13} /> 删除
                    </Button>
                  )}
                  {row.status === 'arrived' && <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-emerald-500"><CheckCircle2 size={12} /> 已入库</span>}
                  {row.status === 'partial' && <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-[#d16a24]"><PackageCheck size={12} /> 部分入库</span>}
                </div>
              </div>
            )
          })}
        </div>
      )}
      </>}

      {/* 新建 / 编辑采购单 */}
      <Modal
        open={editorOpen}
        onClose={() => setEditorOpen(false)}
        title={editing ? `编辑采购单 ${editing.po_no}` : '新建采购单'}
        description="选择配件、数量和采购单价；到货时可按采购单价更新配件成本"
        size="lg"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditorOpen(false)}>取消</Button>
            <Button onClick={() => void savePurchase()} loading={saving}>{editing ? '保存修改' : '创建采购单'}</Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
          <Field label="供应商" required className="sm:col-span-1">
            <Input value={supplierInput} onChange={(e) => setSupplierInput(e.target.value)} list="purchase-suppliers" placeholder="例如：华强北数码" />
            <datalist id="purchase-suppliers">
              {supplierOptions.map((name) => <option key={name} value={name} />)}
            </datalist>
          </Field>
          <Field label="预计到货时间">
            <Input type="datetime-local" value={expectedAt} onChange={(e) => setExpectedAt(e.target.value)} />
          </Field>
          <Field label="备注">
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="选填" />
          </Field>
        </div>

        <div className="mt-4">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-semibold text-ink-2">采购明细</h3>
            <Button size="sm" variant="secondary" onClick={() => setDraftItems([...draftItems, emptyItem()])}><Plus size={13} /> 添加一行</Button>
          </div>
          <div className="space-y-2">
            {draftItems.map((item, index) => (
              <div key={index} className="grid grid-cols-12 gap-2 rounded-md border border-line-2 bg-surface/60 p-2.5">
                <Select
                  className="col-span-12 h-9 py-0 text-xs sm:col-span-5"
                  value={item.part_id}
                  onChange={(e) => {
                    const partId = Number(e.target.value)
                    const part = parts?.find((p) => p.id === partId)
                    const next = [...draftItems]
                    next[index] = { ...item, part_id: partId, cost: item.cost || (part ? moneyInput(part.cost_cents) : '') }
                    setDraftItems(next)
                  }}
                >
                  <option value={0}>选择配件</option>
                  {parts?.map((p) => <option key={p.id} value={p.id}>{p.name}{p.spec ? ` · ${p.spec}` : ''}（库存 {p.stock}）</option>)}
                </Select>
                <Input
                  className="col-span-3 h-9 py-0 text-right text-xs tabular sm:col-span-2"
                  type="number"
                  min={1}
                  value={item.qty}
                  onChange={(e) => { const next = [...draftItems]; next[index] = { ...item, qty: e.target.value }; setDraftItems(next) }}
                  placeholder="数量"
                  aria-label="数量"
                />
                <Input
                  className="col-span-4 h-9 py-0 text-right text-xs tabular sm:col-span-2"
                  inputMode="decimal"
                  value={item.cost}
                  onChange={(e) => { const next = [...draftItems]; next[index] = { ...item, cost: e.target.value }; setDraftItems(next) }}
                  placeholder="单价"
                  aria-label="采购单价"
                />
                <Input
                  className="col-span-11 h-9 py-0 text-xs sm:col-span-2"
                  value={item.note}
                  onChange={(e) => { const next = [...draftItems]; next[index] = { ...item, note: e.target.value }; setDraftItems(next) }}
                  placeholder="备注"
                  aria-label="明细备注"
                />
                <button
                  type="button"
                  onClick={() => setDraftItems(draftItems.filter((_, i) => i !== index))}
                  className="col-span-1 flex h-9 items-center justify-center rounded-md text-[#c8d5dd] hover:bg-rose-50 hover:text-rose-500"
                  aria-label="删除该行"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
          <div className="mt-3 flex items-center justify-between rounded-md bg-surface px-3.5 py-2.5 text-xs">
            <span className="text-ink-3">合计（{draftItems.length} 项）</span>
            <span className="tabular text-sm font-semibold text-ink">{money(draftTotal)}</span>
          </div>
        </div>
      </Modal>

      {/* 到货入库 */}
      <Modal
        open={!!arriveTarget}
        onClose={() => setArriveTarget(null)}
        title={`${arriveTarget?.status === 'partial' ? '继续到货' : '确认到货'} ${arriveTarget?.po_no ?? ''}`}
        description="填写本次实收数量，支持分次到货；每次入库都会增加库存并写入流水"
        footer={
          <>
            <Button variant="secondary" onClick={() => setArriveTarget(null)}>取消</Button>
            <Button onClick={() => void submitArrive()} loading={arriving}><PackageCheck size={14} /> 确认入库</Button>
          </>
        }
      >
        <div className="space-y-2">
          {arriveTarget?.items?.map((item) => {
            const remain = Math.max(0, item.qty - item.received_qty)
            return (
              <div key={item.id} className={`flex items-center gap-3 rounded-md border border-line-2 px-3 py-2.5 ${remain === 0 ? 'opacity-50' : ''}`}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-ink">{item.part_name || `配件 #${item.part_id}`}</p>
                  <p className="tabular mt-0.5 text-[10px] text-ink-3">订购 {item.qty} · 已收 {item.received_qty} · 待收 {remain} · 单价 {money(item.cost_cents)}</p>
                </div>
                <label className="flex items-center gap-1.5 text-[11px] text-ink-3">
                  本次
                  <Input
                    type="number"
                    min={0}
                    max={remain}
                    disabled={remain === 0}
                    className="h-8 w-20 py-0 text-right text-xs tabular"
                    value={arriveQty[item.id as number] ?? ''}
                    onChange={(e) => setArriveQty({ ...arriveQty, [item.id as number]: e.target.value })}
                  />
                </label>
              </div>
            )
          })}
        </div>
        <label className="mt-3 flex items-start gap-2 rounded-md bg-surface px-3.5 py-3 text-[11px] text-ink-2">
          <input type="checkbox" checked={updateCost} onChange={(e) => setUpdateCost(e.target.checked)} className="mt-0.5 h-3.5 w-3.5 rounded-md accent-brand-600" />
          <span>
            用采购单价更新配件成本
            <span className="mt-0.5 block text-[10px] text-ink-3">成本变动会写入价格历史；售价不变</span>
          </span>
        </label>
      </Modal>

      {/* 记付款 */}
      <Modal
        open={!!payTarget}
        onClose={() => setPayTarget(null)}
        title={`记录采购付款 ${payTarget?.po_no ?? ''}`}
        description={payTarget ? `应付 ${money(payTarget.total_cents)}，已付 ${money(payTarget.paid_cents)}` : undefined}
        footer={
          <>
            <Button variant="secondary" onClick={() => setPayTarget(null)}>取消</Button>
            <Button onClick={() => void submitPay()} loading={paying}><Banknote size={14} /> 确认付款</Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="付款金额（元）">
            <Input value={payAmount} onChange={(e) => setPayAmount(e.target.value)} inputMode="decimal" className="text-right tabular" />
          </Field>
          <Field label="付款方式">
            <Select value={payMethod} onChange={(e) => setPayMethod(e.target.value as PaymentMethod)}>
              {PAYMENT_METHODS.map((m) => <option key={m} value={m}>{PAYMENT_METHOD_LABELS[m]}</option>)}
            </Select>
          </Field>
          <Field label="备注" className="sm:col-span-2">
            <Textarea value={payNote} onChange={(e) => setPayNote(e.target.value)} rows={2} placeholder="选填，例如转账流水号" />
          </Field>
        </div>
      </Modal>

      {/* 采购退货 */}
      <Modal
        open={!!returnTarget}
        onClose={() => setReturnTarget(null)}
        title={`采购退货 ${returnTarget?.po_no ?? ''}`}
        description="按已入库数量退货，自动扣减库存并生成出库流水与供应商退款单"
        footer={
          <>
            <Button variant="secondary" onClick={() => setReturnTarget(null)}>取消</Button>
            <Button onClick={() => void submitReturn()} loading={returning}><RotateCcw size={14} /> 确认退货</Button>
          </>
        }
      >
        <div className="space-y-2">
          {(returnTarget?.items ?? []).map((item) => {
            const available = item.received_qty - (item.returned_qty ?? 0)
            return (
              <div key={item.id} className={`flex items-center gap-3 rounded-md border border-line-2 px-3 py-2.5 ${available <= 0 ? 'opacity-50' : ''}`}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-xs font-medium text-ink">{item.part_name || `配件 #${item.part_id}`}</p>
                  <p className="tabular mt-0.5 text-[10px] text-ink-3">已入库 {item.received_qty} · 已退 {item.returned_qty ?? 0} · 可退 {available} · 采购价 {money(item.cost_cents)}</p>
                </div>
                <label className="flex items-center gap-1.5 text-[11px] text-ink-3">
                  退货
                  <Input
                    type="number"
                    min={0}
                    max={available}
                    disabled={available <= 0}
                    className="h-8 w-20 py-0 text-right text-xs tabular"
                    value={returnQty[item.id as number] ?? ''}
                    onChange={(e) => setReturnQty({ ...returnQty, [item.id as number]: e.target.value })}
                  />
                </label>
              </div>
            )
          })}
        </div>
        <Field label="退货原因" className="mt-3">
          <Input value={returnReason} onChange={(e) => setReturnReason(e.target.value)} placeholder="选填，例如：质量问题、型号发错" />
        </Field>
      </Modal>

      {/* 登记供应商退款 */}
      <Modal
        open={!!refundTarget}
        onClose={() => setRefundTarget(null)}
        title={`登记退款 ${refundTarget?.return_no ?? ''}`}
        description={refundTarget ? `应退 ${money(refundTarget.refund_cents)}，已退 ${money(refundTarget.refunded_cents)}，支持分次登记` : undefined}
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setRefundTarget(null)}>取消</Button>
            <Button onClick={() => void submitRefund()} loading={refunding}><Banknote size={14} /> 确认登记</Button>
          </>
        }
      >
        <Field label="本次退款金额（元）" required>
          <Input value={refundAmount} onChange={(e) => setRefundAmount(e.target.value)} inputMode="decimal" className="text-right tabular" />
        </Field>
      </Modal>

      {/* 登记 / 编辑采购发票 */}
      <Modal
        open={invoiceOpen}
        onClose={() => setInvoiceOpen(false)}
        title={`${editingInvoice ? '编辑' : '登记'}采购发票`}
        description="发票金额不能超过关联采购单总额，发票号码不可重复"
        footer={
          <>
            <Button variant="secondary" onClick={() => setInvoiceOpen(false)}>取消</Button>
            <Button onClick={() => void saveInvoice()} loading={invoiceSaving}>保存发票</Button>
          </>
        }
      >
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="发票号码" required>
            <Input value={invoiceNo} onChange={(e) => setInvoiceNo(e.target.value)} placeholder="例如：24312000000123456789" />
          </Field>
          <Field label="发票类型">
            <Select value={invoiceType} onChange={(e) => setInvoiceType(e.target.value as InvoiceType)}>
              <option value="vat_normal">增值税普通发票</option>
              <option value="vat_special">增值税专用发票</option>
              <option value="receipt">收据</option>
            </Select>
          </Field>
          <Field label="关联采购单" required className="sm:col-span-2">
            <Select value={invoicePurchaseId} onChange={(e) => setInvoicePurchaseId(Number(e.target.value))}>
              <option value={0}>请选择采购单</option>
              {(list ?? []).filter((r) => r.status !== 'cancelled').map((r) => (
                <option key={r.id} value={r.id}>{r.po_no} · {r.supplier} · {money(r.total_cents)}</option>
              ))}
            </Select>
          </Field>
          <Field label="发票金额（元）" required>
            <Input value={invoiceAmount} onChange={(e) => setInvoiceAmount(e.target.value)} inputMode="decimal" className="text-right tabular" />
          </Field>
          <Field label="其中税额（元）">
            <Input value={invoiceTax} onChange={(e) => setInvoiceTax(e.target.value)} inputMode="decimal" className="text-right tabular" />
          </Field>
          <Field label="开票日期">
            <Input type="date" value={invoiceDate} onChange={(e) => setInvoiceDate(e.target.value)} />
          </Field>
          <Field label="备注">
            <Input value={invoiceNote} onChange={(e) => setInvoiceNote(e.target.value)} placeholder="选填" />
          </Field>
          <Field label="发票附件" hint="支持 JPG / PNG / WebP / GIF 或 PDF，最大 5MB" className="sm:col-span-2">
            <label className="flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-[#dbe3e8] bg-white px-3 text-xs text-ink-2 hover:bg-surface">
              <Upload size={14} />
              <span className="truncate">{invoiceFile ? invoiceFile.name : '选择发票图片或 PDF 文件…'}</span>
              <input type="file" accept="image/*,application/pdf" className="hidden" onChange={(e) => setInvoiceFile(e.target.files?.[0] ?? null)} />
            </label>
          </Field>
        </div>
      </Modal>
    </div>
  )
}
