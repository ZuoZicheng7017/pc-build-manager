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
    <div className={`group card relative p-3.5 transition-colors hover:border-brand-300 ${selected ? 'border-brand-400 bg-brand-50/40' : ''}`}>
      <Link to={`/orders/${order.id}`} className="absolute inset-0 z-10 rounded-md" aria-label={`查看工单 ${order.order_no}`} />
      <div className="flex items-start gap-3">
        {selectable && (
          <input
            type="checkbox"
            checked={selected}
            onChange={onToggle}
            aria-label={`选择工单 ${order.order_no}`}
            className="relative z-20 mt-1 h-3.5 w-3.5 shrink-0 cursor-pointer rounded-sm border-[#c3cbd8] accent-brand-600"
          />
        )}
        <div className="hidden w-12 shrink-0 flex-col items-center rounded border border-[#e3e6ec] bg-[#fafbfc] py-1.5 text-center sm:flex">
          <span className="text-[10px] font-medium text-brand-600">{monthLabel(order.appointment_at)}</span>
          <span className="tabular text-[18px] font-semibold leading-tight text-[#1b2230]">{dayNumber(order.appointment_at)}</span>
          <span className="text-[10px] text-[#8d97a6]">{weekdayCN(order.appointment_at)}</span>
        </div>

        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge status={order.status} />
            <span className="text-[11px] font-medium text-[#8d97a6]">{order.order_no}</span>
            {order.priority === 'urgent' && (
              <span className="rounded border border-rose-200 bg-rose-50 px-1.5 py-px text-[10px] font-medium text-rose-700">加急</span>
            )}
          </div>

          <div className="mt-1.5 flex flex-wrap items-baseline gap-x-2 gap-y-1">
            <span className="text-[14px] font-semibold text-[#1b2230]">{order.customer_name}</span>
            <span className="text-xs text-[#7b8595]">{order.contact_phone || order.customer_phone}</span>
            <ServiceBadge type={order.service_type} />
            {order.parts_source !== 'shop' && <PartsSourceBadge source={order.parts_source} />}
          </div>

          <div className="mt-1 flex items-start gap-1 text-xs text-[#7b8595]">
            <MapPin size={12} className="mt-0.5 shrink-0 text-[#a0a9b8]" />
            <span className="line-clamp-1">{order.address || '未填写上门地址'}</span>
          </div>

          <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#8d97a6]">
            <span className="inline-flex items-center gap-1"><CalendarDays size={11} />{fmtDate(order.appointment_at)} {fmtTime(order.appointment_at)}</span>
            {(order.service_count ?? 0) > 0 && <span className="inline-flex items-center gap-1"><Paperclip size={11} />{order.service_count} 项服务</span>}
            {(order.item_count ?? 0) > 0 && <span className="inline-flex items-center gap-1"><Paperclip size={11} />{order.item_count} 项配件</span>}
            {order.staff_name && <span className="inline-flex items-center gap-1"><User size={11} />{order.staff_name}</span>}
            {(order.media_count ?? 0) > 0 && <span className="inline-flex items-center gap-1"><Image size={11} />{order.media_count}</span>}
          </div>
        </div>

        <div className="flex shrink-0 flex-col items-end gap-1.5">
          <span className={`tabular text-[15px] font-semibold ${done ? 'text-[#8d97a6]' : 'text-[#1b2230]'}`}>{money(order.total_cents)}</span>
          <PaymentBadge status={order.payment_status} />
        </div>
      </div>
    </div>
  )
}
