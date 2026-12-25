import { useEffect, useMemo, useState } from 'react'
import { Banknote, CheckCircle2, Download, PackageCheck, Plus, ReceiptText, Trash2, Truck, XCircle } from 'lucide-react'
import type { Part, PaymentMethod, PurchaseOrder, PurchaseOrderItem, PurchaseSummary } from '../../shared/types'
import { PAYMENT_METHOD_LABELS, PAYMENT_METHODS } from '../../shared/types'
import { api, errorMessage } from '../lib/api'
import { useApi, useDebounced, useDocTitle } from '../lib/hooks'
import { money, moneyInput, parseMoney } from '../lib/format'
import { downloadCsv } from '../lib/export'
import { useFeedback } from '../lib/feedback'
import { Badge, Button, EmptyState, ErrorBlock, Field, Input, ListSkeleton, Modal, PageHeader, SearchInput, Select, Tabs, Textarea } from '../components/ui'
import { PaymentBadge } from '../components/badges'

type PurchaseRow = PurchaseOrder & { part_summary?: string; item_count?: number }

type DraftItem = { part_id: number; qty: string; cost: string; note: string }

const STATUS_LABEL: Record<PurchaseOrder['status'], string> = {
  ordered: '待到货',
  arrived: '已到货',
  cancelled: '已取消',
}

const STATUS_TONE: Record<PurchaseOrder['status'], 'blue' | 'green' | 'slate'> = {
  ordered: 'blue',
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
    () => api.purchases.list({ q: debouncedQ || undefined, status: status === 'all' ? undefined : status, supplier: supplier || undefined }),
    [debouncedQ, status, supplier],
  )
  const { data: summary, reload: reloadSummary } = useApi<PurchaseSummary>(() => api.purchases.summary(), [])
  const { data: parts } = useApi<Part[]>(() => api.parts.list(), [])

  const refresh = () => { reload(); reloadSummary() }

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
        if (item.id) map[item.id] = String(item.qty)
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
      toast(`已确认到货并入库${result.updated_costs ? `，同步更新 ${result.updated_costs} 个配件成本` : ''}`)
      setArriveTarget(null)
      refresh()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setArriving(false)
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
            <Button onClick={openCreate}><Plus size={15} /> 新建采购单</Button>
          </>
        }
      />

      <div className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="card p-4">
          <p className="text-xs text-slate-400">有效采购单</p>
          <p className="tabular mt-1 text-xl font-semibold text-slate-900">{summary?.totals.orders ?? 0}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-slate-400">采购金额</p>
          <p className="tabular mt-1 text-xl font-semibold text-slate-900">{money(summary?.totals.total_cents ?? 0)}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-slate-400">已付款</p>
          <p className="tabular mt-1 text-xl font-semibold text-emerald-600">{money(summary?.totals.paid_cents ?? 0)}</p>
        </div>
        <div className="card p-4">
          <p className="text-xs text-slate-400">未付欠款</p>
          <p className="tabular mt-1 text-xl font-semibold text-rose-600">{money(summary?.totals.unpaid_cents ?? 0)}</p>
        </div>
      </div>

      {summary && summary.suppliers.length > 0 && (
        <div className="card mb-4 p-4 sm:p-4">
          <div className="mb-3 flex items-center gap-2">
            <span className="flex h-8 w-8 items-center justify-center rounded-md bg-amber-50 text-amber-600"><ReceiptText size={16} /></span>
            <div>
              <h2 className="text-sm font-semibold text-slate-900">供应商对账</h2>
              <p className="text-[11px] text-slate-400">点击供应商可筛选其采购单</p>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {summary.suppliers.map((s) => (
              <button
                key={s.supplier}
                type="button"
                onClick={() => setSupplier(supplier === s.supplier ? '' : s.supplier)}
                className={`rounded-md border p-3 text-left transition ${supplier === s.supplier ? 'border-brand-300 bg-brand-50/50 ring-2 ring-brand-100' : 'border-slate-100 hover:border-slate-200 hover:bg-slate-50/60'}`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="truncate text-xs font-medium text-slate-800">{s.supplier}</span>
                  <span className="shrink-0 text-[10px] text-slate-400">{s.orders} 单</span>
                </div>
                <div className="mt-1.5 flex items-baseline justify-between gap-2">
                  <span className="tabular text-sm font-semibold text-slate-900">{money(s.total_cents)}</span>
                  {s.unpaid_cents > 0
                    ? <span className="tabular text-[11px] font-medium text-rose-500">欠 {money(s.unpaid_cents)}</span>
                    : <span className="text-[11px] text-emerald-500">已结清</span>}
                </div>
                <p className="mt-1 text-[10px] text-slate-400">最近：{s.last_at ? s.last_at.replace('T', ' ').slice(0, 16) : '—'}</p>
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
            { key: 'arrived', label: '已到货' },
            { key: 'cancelled', label: '已取消' },
          ]}
        />
        <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-slate-100 pt-3">
          <SearchInput value={q} onChange={setQ} placeholder="搜索采购单号、供应商、备注…" className="w-full sm:max-w-xs" />
          {supplier && (
            <button type="button" onClick={() => setSupplier('')} className="rounded-full bg-brand-50 px-2.5 py-1 text-[11px] font-medium text-brand-700 hover:bg-brand-100">
              供应商：{supplier} ×
            </button>
          )}
          {list && <span className="ml-auto text-[11px] text-slate-400">共 {list.length} 张采购单</span>}
        </div>
      </div>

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
                      <span className="font-mono text-xs font-semibold text-slate-800">{row.po_no}</span>
                      <Badge tone={STATUS_TONE[row.status]}>{STATUS_LABEL[row.status]}</Badge>
                      <PaymentBadge status={row.payment_status} />
                      <span className="text-xs font-medium text-slate-600">{row.supplier}</span>
                    </div>
                    <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
                      下单 {row.ordered_at ? row.ordered_at.slice(0, 16) : '—'}
                      {row.expected_at ? ` · 预计到货 ${row.expected_at.slice(0, 16)}` : ''}
                      {row.arrived_at ? ` · 实际到货 ${row.arrived_at.slice(0, 16)}` : ''}
                    </p>
                    {row.part_summary && <p className="mt-1 line-clamp-2 text-[11px] text-slate-500">{row.part_summary}</p>}
                    {row.note && <p className="mt-1 text-[11px] text-slate-400">备注：{row.note}</p>}
                  </div>
                  <div className="text-right">
                    <p className="tabular text-sm font-semibold text-slate-900">{money(row.total_cents)}</p>
                    <p className="tabular mt-0.5 text-[11px] text-slate-400">已付 {money(row.paid_cents)}{unpaid > 0 ? ` · 欠 ${money(unpaid)}` : ''}</p>
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-1.5 border-t border-slate-100 pt-3">
                  {row.status === 'ordered' && (
                    <>
                      <Button size="sm" variant="secondary" onClick={() => void openArrive(row)}><PackageCheck size={13} /> 确认到货</Button>
                      <Button size="sm" variant="ghost" onClick={() => void openEdit(row)}>编辑</Button>
                    </>
                  )}
                  {row.status !== 'cancelled' && unpaid > 0 && (
                    <Button size="sm" variant="secondary" onClick={() => openPay(row)}><Banknote size={13} /> 记付款</Button>
                  )}
                  {row.status === 'ordered' && (
                    <Button size="sm" variant="ghost" className="text-slate-400 hover:text-amber-600" onClick={() => void cancelPurchase(row)}>
                      <XCircle size={13} /> 取消
                    </Button>
                  )}
                  {row.status !== 'arrived' && row.paid_cents === 0 && (
                    <Button size="sm" variant="ghost" className="ml-auto text-slate-300 hover:text-rose-600" onClick={() => void removePurchase(row)}>
                      <Trash2 size={13} /> 删除
                    </Button>
                  )}
                  {row.status === 'arrived' && <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-emerald-500"><CheckCircle2 size={12} /> 已入库</span>}
                </div>
              </div>
            )
          })}
        </div>
      )}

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
            <h3 className="text-xs font-semibold text-slate-700">采购明细</h3>
            <Button size="sm" variant="secondary" onClick={() => setDraftItems([...draftItems, emptyItem()])}><Plus size={13} /> 添加一行</Button>
          </div>
          <div className="space-y-2">
            {draftItems.map((item, index) => (
              <div key={index} className="grid grid-cols-12 gap-2 rounded-md border border-slate-100 bg-slate-50/60 p-2.5">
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
                  className="col-span-1 flex h-9 items-center justify-center rounded-md text-slate-300 hover:bg-rose-50 hover:text-rose-500"
                  aria-label="删除该行"
                >
                  <Trash2 size={14} />
                </button>
              </div>
            ))}
          </div>
          <div className="mt-3 flex items-center justify-between rounded-md bg-slate-50 px-3.5 py-2.5 text-xs">
            <span className="text-slate-500">合计（{draftItems.length} 项）</span>
            <span className="tabular text-sm font-semibold text-slate-900">{money(draftTotal)}</span>
          </div>
        </div>
      </Modal>

      {/* 到货入库 */}
      <Modal
        open={!!arriveTarget}
        onClose={() => setArriveTarget(null)}
        title={`确认到货 ${arriveTarget?.po_no ?? ''}`}
        description="确认后按实收数量增加配件库存，并记录入库流水"
        footer={
          <>
            <Button variant="secondary" onClick={() => setArriveTarget(null)}>取消</Button>
            <Button onClick={() => void submitArrive()} loading={arriving}><PackageCheck size={14} /> 确认入库</Button>
          </>
        }
      >
        <div className="space-y-2">
          {arriveTarget?.items?.map((item) => (
            <div key={item.id} className="flex items-center gap-3 rounded-md border border-slate-100 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-medium text-slate-800">{item.part_name || `配件 #${item.part_id}`}</p>
                <p className="tabular mt-0.5 text-[10px] text-slate-400">订购 {item.qty} · 单价 {money(item.cost_cents)}</p>
              </div>
              <label className="flex items-center gap-1.5 text-[11px] text-slate-500">
                实收
                <Input
                  type="number"
                  min={0}
                  max={item.qty}
                  className="h-8 w-20 py-0 text-right text-xs tabular"
                  value={arriveQty[item.id as number] ?? ''}
                  onChange={(e) => setArriveQty({ ...arriveQty, [item.id as number]: e.target.value })}
                />
              </label>
            </div>
          ))}
        </div>
        <label className="mt-3 flex items-start gap-2 rounded-md bg-slate-50 px-3.5 py-3 text-[11px] text-slate-600">
          <input type="checkbox" checked={updateCost} onChange={(e) => setUpdateCost(e.target.checked)} className="mt-0.5 h-3.5 w-3.5 rounded-md accent-brand-600" />
          <span>
            用采购单价更新配件成本
            <span className="mt-0.5 block text-[10px] text-slate-400">成本变动会写入价格历史；售价不变</span>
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
    </div>
  )
}
