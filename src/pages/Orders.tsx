import { useEffect, useMemo, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { CheckSquare, ClipboardList, Download, FilterX, Plus, SlidersHorizontal, Square, X } from 'lucide-react'
import type { Order, OrderListResult, OrderStatus, Staff } from '../../shared/types'
import { ORDER_STATUSES, ORDER_STATUS_META, SERVICE_TYPE_LABELS, PARTS_SOURCE_LABELS } from '../../shared/types'
import { api } from '../lib/api'
import { useApi, useDebounced, useDocTitle } from '../lib/hooks'
import { errorMessage } from '../lib/api'
import { useFeedback } from '../lib/feedback'
import { downloadCsv, fetchAllPages } from '../lib/export'
import { money } from '../lib/format'
import { OrderCard } from '../components/OrderCard'
import { Button, EmptyState, ErrorBlock, ListSkeleton, PageHeader, Pagination, SearchInput, Select, Tabs } from '../components/ui'

const PAGE_SIZE = 10
const SORT_LABELS = {
  appointment_desc: '预约时间 · 最新优先',
  appointment_asc: '预约时间 · 最早优先',
  total_desc: '金额 · 从高到低',
  created_desc: '创建时间 · 最新优先',
} as const
type SortKey = keyof typeof SORT_LABELS

function exportOrders(rows: Order[], filename: string): void {
  downloadCsv(filename, [
    { label: '单号', value: (o) => o.order_no },
    { label: '客户', value: (o) => o.customer_name },
    { label: '联系电话', value: (o) => o.contact_phone || o.customer_phone },
    { label: '上门地址', value: (o) => o.address },
    { label: '预约时间', value: (o) => o.appointment_at.replace('T', ' ').slice(0, 16) },
    { label: '状态', value: (o) => ORDER_STATUS_META[o.status]?.label ?? o.status },
    { label: '服务类型', value: (o) => SERVICE_TYPE_LABELS[o.service_type] ?? o.service_type },
    { label: '配件来源', value: (o) => PARTS_SOURCE_LABELS[o.parts_source] ?? o.parts_source },
    { label: '员工', value: (o) => o.staff_name },
    { label: '应收(元)', value: (o) => money(o.total_cents).replace('¥', '') },
    { label: '已收(元)', value: (o) => money(o.paid_cents).replace('¥', '') },
    { label: '欠款(元)', value: (o) => money(Math.max(0, o.total_cents - o.paid_cents)).replace('¥', '') },
    { label: '备注', value: (o) => o.description },
  ], rows)
}

export default function Orders() {
  useDocTitle('装机工单')
  const { toast, confirm } = useFeedback()
  const [searchParams] = useSearchParams()
  const initialStatus = searchParams.get('status')
  const [status, setStatus] = useState<string>(initialStatus && ORDER_STATUSES.includes(initialStatus as never) ? initialStatus : 'all')
  const [q, setQ] = useState('')
  const [staffId, setStaffId] = useState(0)
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [sort, setSort] = useState<SortKey>('appointment_desc')
  const [page, setPage] = useState(1)
  const [selectMode, setSelectMode] = useState(false)
  const [selectedIds, setSelectedIds] = useState<Set<number>>(new Set())
  const [batchStatus, setBatchStatus] = useState<OrderStatus>('completed')
  const [busy, setBusy] = useState(false)
  const debouncedQ = useDebounced(q)
  const { data: staff } = useApi<Staff[]>(() => api.staff.list(), [])

  useEffect(() => { setPage(1) }, [debouncedQ, status, staffId, from, to, sort])

  const filters = useMemo(() => ({
    q: debouncedQ,
    status: status === 'all' ? undefined : status,
    staffId: staffId || undefined,
    from: from || undefined,
    to: to || undefined,
    sort,
  }), [debouncedQ, status, staffId, from, to, sort])

  const { data, loading, refreshing, error, reload } = useApi<OrderListResult>(
    () => api.orders.list({ ...filters, page, pageSize: PAGE_SIZE }),
    [filters, page],
  )

  // 翻页或筛选后清掉已失效的勾选
  useEffect(() => { setSelectedIds(new Set()) }, [filters, page])

  const hasFilters = !!q || status !== 'all' || staffId !== 0 || !!from || !!to
  const reset = () => {
    setQ('')
    setStatus('all')
    setStaffId(0)
    setFrom('')
    setTo('')
    setSort('appointment_desc')
    setPage(1)
  }

  const toggleSelect = (id: number) => {
    setSelectedIds((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  const exportFiltered = async () => {
    setBusy(true)
    try {
      const rows = await fetchAllPages((p, pageSize) => api.orders.list({ ...filters, page: p, pageSize }))
      exportOrders(rows, '装机工单')
      toast(`已导出 ${rows.length} 张工单`)
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setBusy(false)
    }
  }

  const exportSelected = () => {
    const rows = (data?.items ?? []).filter((o) => selectedIds.has(o.id))
    exportOrders(rows, '已选工单')
    toast(`已导出 ${rows.length} 张工单`)
  }

  const batchUpdateStatus = async () => {
    const ids = [...selectedIds]
    if (!ids.length) return
    const ok = await confirm({
      title: `批量修改 ${ids.length} 张工单状态？`,
      message: `将把所选工单状态改为「${ORDER_STATUS_META[batchStatus].label}」。状态流转会同步影响统计与库存，请确认无误。`,
      confirmText: '确认修改',
    })
    if (!ok) return
    setBusy(true)
    let done = 0
    const failed: string[] = []
    for (const id of ids) {
      try {
        await api.orders.setStatus(id, batchStatus)
        done++
      } catch (err) {
        failed.push(`${id}: ${errorMessage(err)}`)
      }
    }
    setBusy(false)
    if (failed.length) toast(`成功 ${done} 单，失败 ${failed.length} 单：${failed[0]}`, 'error')
    else toast(`已更新 ${done} 张工单状态`)
    setSelectedIds(new Set())
    setSelectMode(false)
    reload()
  }

  return (
    <div>
      <PageHeader
        title="装机工单"
        description="从预约上门到验收收款，每一单都有迹可循"
        actions={
          <>
            <Button variant="secondary" onClick={exportFiltered} loading={busy && !selectMode}>
              <Download size={15} /> 导出 CSV
            </Button>
            <Link to="/orders/new">
              <Button><Plus size={16} /> 新建工单</Button>
            </Link>
          </>
        }
      />

      <div className="soft-panel mb-5 p-4 sm:p-5">
        <Tabs
          value={status}
          onChange={setStatus}
          items={[
            { key: 'all', label: '全部' },
            ...ORDER_STATUSES.map((s) => ({ key: s, label: ORDER_STATUS_META[s].label })),
          ]}
        />

        <div className="mt-4 border-t border-slate-200/70 pt-4">
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-12">
            <SearchInput value={q} onChange={setQ} placeholder="搜索单号、客户、电话、地址…" className="sm:col-span-5" />
            <Select value={staffId} onChange={(e) => setStaffId(Number(e.target.value))} className="h-10 py-0 text-xs sm:col-span-3">
              <option value={0}>全部员工</option>
              {staff?.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </Select>
            <Select value={sort} onChange={(e) => setSort(e.target.value as SortKey)} className="h-10 py-0 text-xs sm:col-span-4">
              {Object.entries(SORT_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
            </Select>
          </div>
          <div className="mt-2.5 flex flex-wrap items-center gap-2.5">
            <label className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 shadow-sm shadow-slate-900/[0.02]">
              <span className="shrink-0 text-[11px] font-medium text-slate-400">起</span>
              <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="h-9 w-full min-w-0 bg-transparent text-xs text-slate-600 outline-none" />
            </label>
            <label className="flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 shadow-sm shadow-slate-900/[0.02]">
              <span className="shrink-0 text-[11px] font-medium text-slate-400">止</span>
              <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="h-9 w-full min-w-0 bg-transparent text-xs text-slate-600 outline-none" />
            </label>
            <Button
              variant={selectMode ? 'soft' : 'secondary'}
              size="sm"
              onClick={() => { setSelectMode((v) => !v); setSelectedIds(new Set()) }}
              className="h-10"
            >
              {selectMode ? <CheckSquare size={15} /> : <Square size={15} />}
              {selectMode ? '退出选择' : '批量选择'}
            </Button>
            {hasFilters && (
              <Button variant="ghost" size="sm" onClick={reset} className="h-10 text-slate-500">
                <FilterX size={14} /> 清空筛选
              </Button>
            )}
            <div className="ml-auto hidden items-center gap-1.5 text-xs font-medium text-slate-500 sm:flex">
              <SlidersHorizontal size={14} className="text-brand-600" />
              {data ? `共 ${data.total} 单` : '按预约时间排序'}
            </div>
          </div>
        </div>
      </div>

      {error && <ErrorBlock message={error} onRetry={reload} />}
      {loading && !data && !error && <ListSkeleton rows={5} />}

      {!error && data && data.items.length === 0 && (
        <div className="card">
          <EmptyState
            icon={<ClipboardList size={22} />}
            title={hasFilters ? '没有符合条件的工单' : '还没有工单'}
            description={hasFilters ? '试试换个关键词或清空筛选条件。' : '新建第一张工单，把客户、配置和上门时间记下来。'}
            action={hasFilters
              ? <Button variant="secondary" size="sm" onClick={reset}>清空筛选</Button>
              : <Link to="/orders/new"><Button size="sm"><Plus size={14} /> 新建工单</Button></Link>}
          />
        </div>
      )}

      {data && data.items.length > 0 && (
        <div className={refreshing ? 'pointer-events-none opacity-60 transition' : ''}>
          <div className="space-y-3.5">
            {data.items.map((order: Order) => (
              <OrderCard
                key={order.id}
                order={order}
                selectable={selectMode}
                selected={selectedIds.has(order.id)}
                onToggle={() => toggleSelect(order.id)}
              />
            ))}
          </div>
          <Pagination page={page} pageSize={PAGE_SIZE} total={data.total} onChange={setPage} />
        </div>
      )}

      {selectMode && (
        <div className="fixed inset-x-0 bottom-20 z-30 mx-auto max-w-3xl px-4 lg:bottom-6">
          <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white/95 p-3 shadow-xl backdrop-blur-md">
            <span className="text-xs font-medium text-slate-700">已选 {selectedIds.size} 单</span>
            <button
              type="button"
              onClick={() => setSelectedIds(new Set(data?.items.map((o) => o.id) ?? []))}
              className="text-xs font-medium text-brand-600 hover:text-brand-700"
            >
              全选本页
            </button>
            <div className="ml-auto flex flex-wrap items-center gap-2">
              <Select value={batchStatus} onChange={(e) => setBatchStatus(e.target.value as OrderStatus)} className="h-8 w-auto py-0 text-xs">
                {ORDER_STATUSES.map((s) => <option key={s} value={s}>{ORDER_STATUS_META[s].label}</option>)}
              </Select>
              <Button size="sm" variant="secondary" disabled={!selectedIds.size} onClick={exportSelected}>
                <Download size={14} /> 导出所选
              </Button>
              <Button size="sm" disabled={!selectedIds.size} loading={busy} onClick={batchUpdateStatus}>
                批量改状态
              </Button>
              <button type="button" onClick={() => { setSelectMode(false); setSelectedIds(new Set()) }} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100" aria-label="退出选择">
                <X size={16} />
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
