import { Link } from 'react-router-dom'
import { CalendarDays, Image, MapPin, Paperclip, User } from 'lucide-react'
import type { Order } from '../../shared/types'
import { money, fmtDate, fmtTime, weekdayCN, dayNumber, monthLabel } from '../lib/format'
import { StatusBadge, PaymentBadge, ServiceBadge, PartsSourceBadge } from './badges'

export function OrderCard({
  order,
  selectable = false,
  selected = false,
  onToggle,
}: {
  order: Order
  selectable?: boolean
  selected?: boolean
  onToggle?: () => void
}) {
  const done = order.status === 'completed'
  return (
    <div className={`group card relative block p-5 transition duration-200 hover:-translate-y-0.5 hover:border-brand-200 hover:shadow-[var(--shadow-lift)] sm:p-6 ${selected ? 'border-brand-300 ring-2 ring-brand-100' : ''}`}>
      <Link to={`/orders/${order.id}`} className="absolute inset-0 z-10 rounded-2xl" aria-label={`查看工单 ${order.order_no}`} />
      <div className="flex items-start gap-3.5 sm:gap-5">
        {selectable && (
          <input
            type="checkbox"
            checked={selected}
            onChange={onToggle}
            aria-label={`选择工单 ${order.order_no}`}
            className="relative z-20 mt-1.5 h-4 w-4 shrink-0 cursor-pointer rounded border-slate-300 accent-brand-600"
          />
        )}
        <div className="hidden w-16 shrink-0 flex-col items-center rounded-xl bg-brand-50/80 py-3 text-center ring-1 ring-inset ring-brand-100/70 sm:flex">
          <span className="text-[11px] font-semibold text-brand-600">{monthLabel(order.appointment_at)}</span>
          <span className="tabular text-[26px] font-bold leading-tight text-brand-800">{dayNumber(order.appointment_at)}</span>
          <span className="text-[11px] font-medium text-slate-500">{weekdayCN(order.appointment_at)}</span>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <StatusBadge status={order.status} />
            <span className="text-xs font-medium tracking-wide text-slate-400">{order.order_no}</span>
            {order.priority === 'urgent' && (
              <span className="rounded-full bg-rose-50 px-2 py-0.5 text-[10px] font-semibold text-rose-600 ring-1 ring-inset ring-rose-200">加急</span>
            )}
          </div>

          <div className="mt-2.5 flex flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <span className="text-base font-bold text-slate-900">{order.customer_name}</span>
            <span className="text-xs text-slate-500">{order.contact_phone || order.customer_phone}</span>
            <ServiceBadge type={order.service_type} />
            {order.parts_source !== 'shop' && <PartsSourceBadge source={order.parts_source} />}
          </div>

          <div className="mt-2 flex items-start gap-1.5 text-[13px] leading-relaxed text-slate-500">
            <MapPin size={14} className="mt-0.5 shrink-0 text-slate-400" />
            <span className="line-clamp-1">{order.address || '未填写上门地址'}</span>
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-400">
            <span className="inline-flex items-center gap-1"><CalendarDays size={13} />{fmtDate(order.appointment_at)} {fmtTime(order.appointment_at)}</span>
            {(order.service_count ?? 0) > 0 && <span className="inline-flex items-center gap-1"><Paperclip size={13} />{order.service_count} 项服务</span>}
            {(order.item_count ?? 0) > 0 && <span className="inline-flex items-center gap-1"><Paperclip size={13} />{order.item_count} 项配件</span>}
            {order.staff_name && <span className="inline-flex items-center gap-1"><User size={13} />{order.staff_name}</span>}
            {(order.media_count ?? 0) > 0 && <span className="inline-flex items-center gap-1"><Image size={13} />{order.media_count}</span>}
          </div>
        </div>

        <div className="flex shrink-0 flex-col items-end gap-2">
          <span className={`tabular text-lg font-bold sm:text-xl ${done ? 'text-slate-400' : 'text-slate-900'}`}>{money(order.total_cents)}</span>
          <PaymentBadge status={order.payment_status} />
        </div>
      </div>
    </div>
  )
}
