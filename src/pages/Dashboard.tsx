import { useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowRight,
  ArrowUpRight,
  CalendarClock,
  CalendarDays,
  ClipboardList,
  HardHat,
  MapPin,
  PackageOpen,
  Plus,
  Store,
  TrendingUp,
  UserPlus,
  Wallet,
} from 'lucide-react'
import type { DashboardData } from '../../shared/types'
import { ORDER_STATUS_META, ORDER_STATUSES } from '../../shared/types'
import { api } from '../lib/api'
import { useApi, useDocTitle } from '../lib/hooks'
import { compactMoney, currentDateLabel, fmtTime, greeting, money, monthDay, weekdayCN } from '../lib/format'
import { Button, CardSection, EmptyState, ErrorBlock, LoadingBlock, PageHeader, StatCard } from '../components/ui'
import { StatusBadge } from '../components/badges'

export default function Dashboard() {
  useDocTitle('工作台')
  const [showAllReminders, setShowAllReminders] = useState(false)
  const { data, loading, error, reload } = useApi<DashboardData>(() => api.dashboard(), [])

  if (loading && !data) return <LoadingBlock label="正在整理今天的工作…" />
  if (error) return <ErrorBlock message={error} onRetry={reload} />
  if (!data) return null

  const { stats, trend, todaySchedule, upcomingSchedule, lowStock, recentOrders, statusDistribution, staffRanking, reminders } = data
  const margin = stats.monthRevenueCents > 0 ? Math.round((stats.monthProfitCents / stats.monthRevenueCents) * 100) : 0
  const maxRevenue = Math.max(1, ...trend.map((t) => t.revenueCents))
  const statusCounts = new Map(statusDistribution.map((s) => [s.status, s.count]))
  const nowMonth = new Date().toISOString().slice(0, 7)
  const needsSetup = stats.totalCustomers === 0 && stats.monthOrders === 0
  const trendEmpty = trend.every((t) => t.revenueCents === 0)

  return (
    <div>
      <PageHeader
        title={`${greeting()}，${currentDateLabel()}`}
        description={stats.todayOrders > 0
          ? `今天安排了 ${stats.todayOrders} 单，下一单 ${todaySchedule[0] ? `${fmtTime(todaySchedule[0].appointment_at)} · ${todaySchedule[0].customer_name}` : '待确认'}。`
          : '今天暂时没有上门安排，可以整理配件价格或维护常用配置。'}
        actions={
          <Link to="/orders"><Button size="sm" variant="secondary">全部工单</Button></Link>
        }
      />

      {needsSetup && (
        <section className="card mb-3 flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-start gap-2.5">
            <Store size={16} className="mt-0.5 shrink-0 text-brand-600" />
            <div>
              <p className="text-[13px] font-medium text-[#1f2a30]">欢迎使用装机管家，先完成这几步</p>
              <p className="mt-0.5 text-[11px] text-[#93a2ac]">默认按「客户自备配件」开单，只收装机服务费；需要卖配件时再切换为我方提供。</p>
            </div>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {[
              { to: '/settings', label: '设置店铺', icon: Store },
              { to: '/staff', label: '添加员工', icon: HardHat },
              { to: '/customers', label: '添加客户', icon: UserPlus },
              { to: '/orders/new', label: '开第一单', icon: ClipboardList },
            ].map((step) => (
              <Link key={step.to} to={step.to} className="rounded-md border border-[#dbe3e8] bg-white px-2.5 py-1.5 text-[11px] font-medium text-[#50606a] transition-colors hover:border-brand-300 hover:text-brand-700">
                {step.label}
              </Link>
            ))}
          </div>
        </section>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="今日预约" value={stats.todayOrders} hint={`未来 7 天 ${stats.upcoming7} 单`} tone="brand" icon={<CalendarClock size={16} />} />
        <StatCard label="待办工单" value={stats.pendingCount} hint={`本月新建 ${stats.monthOrders} 单`} tone="amber" icon={<ClipboardList size={16} />} />
        <StatCard label="本月收入" value={compactMoney(stats.monthRevenueCents)} hint={`已完成 ${stats.monthCompleted} 单`} tone="emerald" icon={<TrendingUp size={16} />} />
        <StatCard label="本月毛利" value={compactMoney(stats.monthProfitCents)} hint={`毛利率约 ${margin}%`} tone="brand" icon={<Wallet size={16} />} />
      </div>

      <div className="mt-4 grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_290px] 2xl:grid-cols-[minmax(0,1fr)_320px]">
        <div className="space-y-4 2xl:grid 2xl:grid-cols-2 2xl:items-start 2xl:gap-4 2xl:space-y-0">
          <CardSection
            title="今日日程"
            description={`${currentDateLabel()} · 共 ${todaySchedule.length} 单`}
            action={<Link to="/orders" className="inline-flex items-center gap-0.5 text-xs font-medium text-brand-600 hover:text-brand-700">全部 <ArrowRight size={12} /></Link>}
            flush
            className="2xl:col-span-2"
          >
            {todaySchedule.length === 0 ? (
              <EmptyState
                icon={<CalendarDays size={18} />}
                title="今天没有上门安排"
                description={upcomingSchedule.length > 0 ? `未来 7 天还有 ${upcomingSchedule.length} 单，注意提前备件。` : '可以整理配件价格或维护常用配置。'}
                action={<Link to="/orders/new"><Button size="sm" variant="secondary"><Plus size={13} /> 安排一单</Button></Link>}
                className="py-7"
              />
            ) : (
              <div className="divide-y divide-[#eff3f6]">
                {todaySchedule.map((order) => (
                  <Link key={order.id} to={`/orders/${order.id}`} className="group relative flex items-center gap-3 px-4 py-3 transition-colors hover:bg-brand-50/40 before:absolute before:inset-y-0 before:left-0 before:w-[3px] before:origin-top before:scale-y-0 before:bg-brand-600 before:transition-transform before:duration-300 hover:before:scale-y-100">
                    <span className="tabular shrink-0 rounded-md bg-brand-50 px-2 py-0.5 text-[12.5px] font-semibold text-brand-700">{fmtTime(order.appointment_at)}</span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[15px] font-semibold text-[#1f2a30]">{order.customer_name}</span>
                        <StatusBadge status={order.status} />
                        {order.priority === 'urgent' && <span className="rounded-md border border-rose-200 bg-rose-50 px-1.5 py-px text-[10px] font-medium text-rose-700">加急</span>}
                      </div>
                      <p className="mt-0.5 flex items-center gap-1 truncate text-[11px] text-[#93a2ac]">
                        <MapPin size={11} className="shrink-0" />
                        <span className="truncate">{order.address || '未填写地址'}</span>
                        <span className="hidden shrink-0 sm:inline">· {order.service_type === 'new' ? '新机组装' : order.service_type === 'upgrade' ? '升级改造' : order.service_type === 'repair' ? '故障维修' : order.service_type === 'maintenance' ? '清灰保养' : '其他服务'}</span>
                      </p>
                    </div>
                    <div className="hidden shrink-0 text-right sm:block">
                      <span className="tabular text-[15px] font-bold text-[#1f2a30]">{money(order.total_cents)}</span>
                      <span className="block text-[10px] text-[#93a2ac]">{order.staff_name || weekdayCN(order.appointment_at)}</span>
                    </div>
                    <ArrowUpRight size={14} className="shrink-0 text-[#c8d5dd] transition-colors group-hover:text-brand-600" />
                  </Link>
                ))}
              </div>
            )}

            {upcomingSchedule.length > 0 && (
              <div className="flex items-center gap-2 border-t border-[#eff3f6] bg-[#f5f8fa] px-4 py-2 text-[11px] text-[#93a2ac]">
                <CalendarClock size={12} className="text-brand-600" />
                接下来：{upcomingSchedule.slice(0, 3).map((o) => `${monthDay(o.appointment_at)} ${o.customer_name}`).join(' · ')}
              </div>
            )}
          </CardSection>

          <CardSection
            title="收入趋势"
            description="近 6 个月已完工工单收入"
            action={<div className="text-right"><span className="tabular text-[14px] font-semibold text-[#1f2a30]">{compactMoney(trend.reduce((s, t) => s + t.revenueCents, 0))}</span><span className="ml-1 text-[10px] text-[#93a2ac]">累计</span></div>}
          >
            {trendEmpty ? (
              <div className="flex h-36 flex-col items-center justify-center gap-1 rounded-md border border-dashed border-[#dbe3e8] bg-[#f5f8fa]">
                <p className="text-xs text-[#93a2ac]">完成第一单后，这里会出现收入趋势</p>
              </div>
            ) : (
              <div className="relative h-40">
                <div className="pointer-events-none absolute inset-x-0 top-1/2 border-t border-dashed border-line" />
                <div className="pointer-events-none absolute inset-x-0 bottom-[22px] border-t border-line" />
                <div className="relative flex h-full items-end gap-3 px-1 sm:gap-5 2xl:gap-10">
                  {trend.map((item) => {
                    const height = Math.max(6, (item.revenueCents / maxRevenue) * 100)
                    const isCurrent = item.month === nowMonth
                    return (
                      <div key={item.month} className="group flex h-full flex-1 flex-col items-center justify-end">
                        <span className={`tabular mb-1 text-[10.5px] font-semibold ${isCurrent ? 'text-brand-700' : 'text-[#50606a]'} 2xl:text-xs`}>
                          {item.revenueCents > 0 ? compactMoney(item.revenueCents) : '—'}
                        </span>
                        <div className="flex w-full max-w-[40px] flex-1 items-end rounded-t-md bg-[#eff3f6] 2xl:max-w-[72px]">
                          <div
                            className={`w-full rounded-t-md transition-colors ${isCurrent ? 'bg-brand-600' : 'bg-brand-300 group-hover:bg-brand-500'}`}
                            style={{ height: `${height}%` }}
                            title={`${item.month} · ${item.count} 单 · ${money(item.revenueCents)}`}
                          />
                        </div>
                        <span className={`mt-1.5 text-[11px] ${isCurrent ? 'font-semibold text-brand-700' : 'text-[#93a2ac]'}`}>{item.month.slice(5)}月</span>
                      </div>
                    )
                  })}
                </div>
              </div>
            )}
          </CardSection>

          <CardSection
            title="最近工单"
            action={<Link to="/orders" className="inline-flex items-center gap-0.5 text-xs font-medium text-brand-600 hover:text-brand-700">全部 <ArrowRight size={12} /></Link>}
            flush
          >
            {recentOrders.length === 0 ? (
              <EmptyState
                icon={<ClipboardList size={18} />}
                title="还没有工单"
                description="新建第一张工单后，最近的记录会出现在这里。"
                action={<Link to="/orders/new"><Button size="sm" variant="secondary"><Plus size={13} /> 新建工单</Button></Link>}
                className="py-7"
              />
            ) : (
              <div className="divide-y divide-[#eff3f6]">
                {recentOrders.map((order) => (
                  <Link key={order.id} to={`/orders/${order.id}`} className="flex items-center gap-3 px-4 py-2.5 transition-colors hover:bg-[#f5f8fa]">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-[13px] font-medium text-[#1f2a30]">{order.customer_name}</span>
                        <StatusBadge status={order.status} />
                      </div>
                      <p className="mt-0.5 text-[11px] text-[#93a2ac]">{order.order_no} · {order.template_name || order.staff_name || '—'}</p>
                    </div>
                    <span className="tabular shrink-0 text-[13px] font-semibold text-[#1f2a30]">{money(order.total_cents)}</span>
                  </Link>
                ))}
              </div>
            )}
          </CardSection>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 2xl:col-span-2 2xl:grid-cols-[minmax(0,1fr)_minmax(300px,0.48fr)]">
            <CardSection title="员工本月业绩" action={<HardHat size={14} className="text-[#93a2ac]" />}>
              {staffRanking.length === 0 ? (
                <p className="py-4 text-center text-xs text-[#93a2ac]">本月还没有完工单</p>
              ) : (
                <div className="space-y-2">
                  {staffRanking.map((staff, index) => (
                    <div key={staff.id} className="flex items-center gap-2">
                      <span className="w-3 text-center text-[11px] font-medium text-[#93a2ac]">{index + 1}</span>
                      <span className="flex h-6 w-6 items-center justify-center rounded-md text-[11px] font-semibold text-white" style={{ backgroundColor: staff.color }}>
                        {staff.name.slice(0, 1)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <p className="text-xs font-medium text-[#1f2a30]">{staff.name}</p>
                        <p className="text-[10px] text-[#93a2ac]">{staff.count} 单{staff.commissionCents > 0 ? ` · 提成 ${compactMoney(staff.commissionCents)}` : ''}</p>
                      </div>
                      <span className="tabular text-xs font-medium text-[#50606a]">{compactMoney(staff.revenueCents)}</span>
                    </div>
                  ))}
                </div>
              )}
            </CardSection>

            <section className="card accent-left flex flex-col p-4">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <PackageOpen size={14} className="text-brand-600" />
                  <p className="text-[13px] font-semibold text-[#1f2a30]">快速上手</p>
                </div>
                <Link to="/templates" className="inline-flex items-center gap-0.5 text-[11px] font-medium text-brand-600 hover:text-brand-700">常用配置 <ArrowRight size={11} /></Link>
              </div>
              <div className="mt-2.5 space-y-1.5">
                {[
                  { n: '01', title: '核对地址与配件清单', desc: '上门前先确认' },
                  { n: '02', title: '现场照片直接手机上传', desc: '完工留档更省事' },
                  { n: '03', title: '客户在验收单上签字', desc: '收款有凭据' },
                ].map((step) => (
                  <div key={step.n} className="flex items-center gap-2 rounded-md border border-line-2 bg-surface px-2.5 py-1.5">
                    <span className="tabular text-[11px] font-bold text-brand-600">{step.n}</span>
                    <p className="min-w-0 flex-1 truncate text-[11.5px] font-medium text-[#1f2a30]">{step.title}</p>
                    <span className="hidden shrink-0 text-[10px] text-[#93a2ac] sm:inline">{step.desc}</span>
                  </div>
                ))}
              </div>
            </section>
          </div>
        </div>

        <div className="space-y-4">
          <CardSection
            title="待办提醒"
            action={<span className="rounded-md border border-[#e6ecf0] bg-[#f5f8fa] px-1.5 py-px text-[10px] font-medium text-[#93a2ac]">{reminders.length}</span>}
          >
            {reminders.length === 0 ? (
              <p className="py-4 text-center text-xs text-[#93a2ac]">没有待办</p>
            ) : (
              <div className="space-y-0.5">
                {reminders.slice(0, showAllReminders ? reminders.length : 5).map((reminder) => {
                  const dots = { blue: 'bg-blue-500', amber: 'bg-amber-500', red: 'bg-rose-500', violet: 'bg-violet-500' }
                  return (
                    <Link key={reminder.id} to={`/orders/${reminder.order_id}`} className="flex items-start gap-2 rounded-md px-1.5 py-1.5 transition-colors hover:bg-brand-50/70">
                      <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${dots[reminder.tone]}`} />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-xs font-medium text-[#1f2a30]">{reminder.title}</p>
                        <p className="mt-0.5 truncate text-[11px] text-[#93a2ac]">{reminder.detail}</p>
                      </div>
                    </Link>
                  )
                })}
                {reminders.length > 5 && (
                  <button
                    type="button"
                    onClick={() => setShowAllReminders((v) => !v)}
                    className="mt-1 w-full rounded-md border border-line-2 bg-surface py-1 text-center text-[11px] font-medium text-brand-600 transition-colors hover:bg-brand-50"
                  >
                    {showAllReminders ? '收起提醒' : `查看其余 ${reminders.length - 5} 条`}
                  </button>
                )}
              </div>
            )}
          </CardSection>

          <CardSection
            title="工单状态"
            action={<span className="text-[11px] text-[#93a2ac]">{stats.pendingCount} 单未完成</span>}
          >
            <div className="space-y-2.5">
              {ORDER_STATUSES.map((status) => {
                const count = statusCounts.get(status) ?? 0
                const total = Math.max(1, [...statusCounts.values()].reduce((a, b) => a + b, 0))
                return (
                  <div key={status}>
                    <div className="mb-1 flex items-center justify-between text-[11px]">
                      <span className="flex items-center gap-1.5 text-[#50606a]">
                        <span className={`h-1.5 w-1.5 rounded-full ${ORDER_STATUS_META[status].dot}`} />
                        {ORDER_STATUS_META[status].label}
                      </span>
                      <span className="tabular text-[#93a2ac]">{count}</span>
                    </div>
                    <div className="h-1 bg-[#eff3f6]">
                      <div className={`h-full ${ORDER_STATUS_META[status].dot}`} style={{ width: `${(count / total) * 100}%` }} />
                    </div>
                  </div>
                )
              })}
            </div>
          </CardSection>

          <CardSection
            title="低库存提醒"
            description="库存 ≤ 预警值"
            action={<Link to="/parts" className="text-xs font-medium text-brand-600 hover:text-brand-700">去补货</Link>}
            flush
          >
            {lowStock.length === 0 ? (
              <div className="px-4 py-5 text-center text-xs text-[#93a2ac]">
                {stats.partsCount === 0 ? '还没有配件，客户自备配件可以不建库存。' : '库存充足'}
              </div>
            ) : (
              <div className="divide-y divide-[#eff3f6]">
                {lowStock.slice(0, 5).map((part) => (
                  <div key={part.id} className="flex items-center gap-3 px-4 py-2">
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-xs font-medium text-[#1f2a30]">{part.name}</p>
                      <p className="text-[10px] text-[#93a2ac]">{part.category}{part.supplier ? ` · ${part.supplier}` : ''}</p>
                    </div>
                    <span className={`tabular rounded-md border px-1.5 py-px text-[10px] font-medium ${part.stock === 0 ? 'border-rose-200 bg-rose-50 text-rose-700' : 'border-amber-200 bg-amber-50 text-amber-700'}`}>
                      剩 {part.stock}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </CardSection>
        </div>
      </div>
    </div>
  )
}
