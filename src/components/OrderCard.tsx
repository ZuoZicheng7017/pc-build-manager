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
  const barColor: Record<string, string> = {
    pending: '#f59e0b', scheduled: '#2563eb', en_route: '#06b6d4', working: '#7c3aed',
    completed: '#10b981', cancelled: '#cbd5e1', after_sales: '#e11d48',
  }
  const dateTone = order.priority === 'urgent'
    ? 'border-rose-200 bg-rose-50 text-rose-600'
    : done ? 'border-emerald-200 bg-emerald-50 text-emerald-600'
      : order.status === 'cancelled' ? 'border-slate-200 bg-slate-50 text-slate-500'
        : 'border-brand-200 bg-brand-50 text-brand-600'
  return (
    <div
      className={`group card relative border-l-[3px] p-3.5 transition-[border-color,box-shadow] hover:border-brand-300 hover:shadow-[0_2px_6px_rgba(36,87,214,0.07)] ${selected ? 'border-brand-400 bg-brand-50/40' : ''}`}
      style={{ borderLeftColor: barColor[order.status] ?? '#1199c4' }}
    >
      <Link to={`/orders/${order.id}`} className="absolute inset-0 z-10 rounded-lg" aria-label={`查看工单 ${order.order_no}`} />
      <div className="flex items-start gap-3">
        {selectable && (
          <input
            type="checkbox"
            checked={selected}
            onChange={onToggle}
            aria-label={`选择工单 ${order.order_no}`}
            className="relative z-20 mt-1 h-3.5 w-3.5 shrink-0 cursor-pointer rounded-md border-[#c8d5dd] accent-brand-600"
          />
        )}
        <div className={`hidden w-13 shrink-0 flex-col items-center rounded-md border py-1.5 text-center sm:flex 2xl:w-14 ${dateTone}`}>
          <span className="text-[10px] font-medium">{monthLabel(order.appointment_at)}</span>
          <span className="tabular text-[19px] font-semibold leading-tight text-[#1f2a30]">{dayNumber(order.appointment_at)}</span>
          <span className="text-[10px] opacity-80">{weekdayCN(order.appointment_at)}</span>
        </div>

        <div className="min-w-0 flex-1 2xl:grid 2xl:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] 2xl:items-center 2xl:gap-6">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1.5">
              <StatusBadge status={order.status} />
              <span className="text-[11px] font-medium text-[#93a2ac]">{order.order_no}</span>
              {order.priority === 'urgent' && (
                <span className="rounded-md border border-rose-200 bg-rose-50 px-1.5 py-px text-[10px] font-medium text-rose-700">加急</span>
              )}
            </div>

            <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
              <span className="text-[14px] font-semibold text-[#1f2a30]">{order.customer_name}</span>
              <span className="text-xs text-[#93a2ac]">{order.contact_phone || order.customer_phone}</span>
              <ServiceBadge type={order.service_type} />
              {order.parts_source !== 'shop' && <PartsSourceBadge source={order.parts_source} />}
            </div>
          </div>

          <div className="min-w-0 2xl:border-l 2xl:border-[#eff3f6] 2xl:pl-6">
            <div className="mt-1 flex items-start gap-1 text-xs text-[#93a2ac] 2xl:mt-0">
              <MapPin size={12} className="mt-0.5 shrink-0 text-[#93a2ac]" />
              <span className="line-clamp-1">{order.address || '未填写上门地址'}</span>
            </div>

            <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#93a2ac] 2xl:mt-1.5">
              <span className="inline-flex items-center gap-1"><CalendarDays size={11} />{fmtDate(order.appointment_at)} {fmtTime(order.appointment_at)}</span>
              {(order.service_count ?? 0) > 0 && <span className="inline-flex items-center gap-1"><Paperclip size={11} />{order.service_count} 项服务</span>}
              {(order.item_count ?? 0) > 0 && <span className="inline-flex items-center gap-1"><Paperclip size={11} />{order.item_count} 项配件</span>}
              {order.staff_name && <span className="inline-flex items-center gap-1"><User size={11} />{order.staff_name}</span>}
              {(order.media_count ?? 0) > 0 && <span className="inline-flex items-center gap-1"><Image size={11} />{order.media_count}</span>}
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <span className={`tabular text-[15px] font-semibold ${done ? 'text-[#93a2ac]' : 'text-[#1f2a30]'}`}>{money(order.total_cents)}</span>
          <PaymentBadge status={order.payment_status} />
        </div>
      </div>
    </div>
  )
}
