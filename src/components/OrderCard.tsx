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
    pending: '#f0883e', scheduled: '#1199c4', en_route: '#2bb8e6', working: '#7b6cf6',
    completed: '#27c24c', cancelled: '#c8d5dd', after_sales: '#f05050',
  }
  const dateTone = order.priority === 'urgent'
    ? 'border-[#f05050]/25 bg-[#f05050]/10 text-[#d43838]'
    : done ? 'border-[#27c24c]/25 bg-[#27c24c]/10 text-[#1c9639]'
      : order.status === 'cancelled' ? 'border-line bg-surface text-ink-3'
        : 'border-brand-100 bg-brand-50 text-brand-700'
  return (
    <div
      className={`group card relative border-l-[3px] p-4 transition-[transform,box-shadow] duration-200 hover:-translate-y-px hover:shadow-[var(--shadow-2)] ${selected ? 'border-brand-400 bg-brand-50/40' : ''}`}
      style={{ borderLeftColor: barColor[order.status] ?? '#1199c4' }}
    >
      <Link to={`/orders/${order.id}`} className="absolute inset-0 z-10 rounded-xl" aria-label={`查看工单 ${order.order_no}`} />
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
        <div className={`hidden w-13 shrink-0 flex-col items-center rounded-lg border py-1.5 text-center sm:flex 2xl:w-14 ${dateTone}`}>
          <span className="text-[11px] font-semibold">{monthLabel(order.appointment_at)}</span>
          <span className="tabular text-[20px] font-bold leading-tight text-[#1f2a30]">{dayNumber(order.appointment_at)}</span>
          <span className="text-[10.5px] opacity-80">{weekdayCN(order.appointment_at)}</span>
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
              <span className="text-[16px] font-bold text-[#1f2a30]">{order.customer_name}</span>
              <span className="text-[12.5px] text-[#93a2ac]">{order.contact_phone || order.customer_phone}</span>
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
          <span className={`tabular text-[17px] font-bold ${done ? 'text-[#93a2ac]' : 'text-[#1f2a30]'}`}>{money(order.total_cents)}</span>
          <PaymentBadge status={order.payment_status} />
        </div>
      </div>
    </div>
  )
}
