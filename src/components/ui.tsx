import {
  useEffect,
  useId,
  useRef,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'
import { createPortal } from 'react-dom'
import {
  ChevronLeft,
  ChevronRight,
  Inbox,
  Loader2,
  Search,
  X,
} from 'lucide-react'

export function cn(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ')
}

type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'soft' | 'dark'
type ButtonSize = 'sm' | 'md' | 'lg' | 'icon'

const buttonVariants: Record<ButtonVariant, string> = {
  primary: 'bg-brand-600 text-white hover:bg-brand-700 active:bg-brand-800',
  secondary: 'border border-[#dbe3e8] bg-white text-[#1f2a30] hover:bg-[#f5f8fa] hover:border-[#c8d5dd]',
  ghost: 'text-[#50606a] hover:bg-[#eef2f5] hover:text-[#1f2a30]',
  danger: 'bg-rose-600 text-white hover:bg-rose-700',
  soft: 'bg-brand-50 text-brand-700 hover:bg-brand-100',
  dark: 'border border-[#1f2a30] bg-[#1f2a30] text-white hover:bg-[#1f2a30]',
}

const buttonSizes: Record<ButtonSize, string> = {
  sm: 'h-8 gap-1.5 rounded-lg px-3 text-xs',
  md: 'h-9 gap-1.5 rounded-lg px-3.5 text-[13.5px]',
  lg: 'h-10 gap-2 rounded-lg px-4 text-[14px]',
  icon: 'h-9 w-9 rounded-lg',
}

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  className,
  children,
  disabled,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: ButtonVariant
  size?: ButtonSize
  loading?: boolean
}) {
  return (
    <button
      type="button"
      disabled={disabled || loading}
      className={cn(
        'inline-flex shrink-0 items-center justify-center font-medium outline-none transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        buttonVariants[variant],
        buttonSizes[size],
        className,
      )}
      {...props}
    >
      {loading && <Loader2 size={14} className="animate-spin" />}
      {children}
    </button>
  )
}

export function Field({
  label,
  hint,
  required,
  className,
  children,
}: {
  label?: ReactNode
  hint?: ReactNode
  required?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <label className={cn('block', className)}>
      {label && (
        <span className="label-base">
          {label}
          {required && <span className="text-rose-500">*</span>}
        </span>
      )}
      {children}
      {hint && <span className="mt-1 block text-[11px] leading-relaxed text-[#93a2ac]">{hint}</span>}
    </label>
  )
}

export function Input({ className, ...props }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cn('input-base', className)} {...props} />
}

export function Textarea({ className, ...props }: TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea className={cn('input-base h-auto resize-y py-2 leading-relaxed', className)} {...props} />
}

export function Select({ className, children, ...props }: SelectHTMLAttributes<HTMLSelectElement>) {
  return (
    <select className={cn('input-base cursor-pointer appearance-none bg-[length:14px] pr-8', className)}
      style={{
        backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%2394a3b8' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")",
        backgroundRepeat: 'no-repeat',
        backgroundPosition: 'right 10px center',
      }}
      {...props}
    >
      {children}
    </select>
  )
}

const badgeTones = {
  slate: 'bg-[#eef2f5] text-ink-2 border-line',
  brand: 'bg-brand-50 text-brand-700 border-brand-100',
  green: 'bg-[#27c24c]/12 text-[#1c9639] border-[#27c24c]/25',
  amber: 'bg-[#f0883e]/14 text-[#d16a24] border-[#f0883e]/25',
  red: 'bg-[#f05050]/12 text-[#d43838] border-[#f05050]/25',
  blue: 'bg-[#1199c4]/11 text-[#0d7a9e] border-[#1199c4]/25',
  violet: 'bg-[#7b6cf6]/12 text-[#6354e3] border-[#7b6cf6]/25',
  cyan: 'bg-[#2bb8e6]/12 text-[#0d7a9e] border-[#2bb8e6]/25',
} as const

export type BadgeTone = keyof typeof badgeTones

export function Badge({ tone = 'slate', className, children }: { tone?: BadgeTone; className?: string; children: ReactNode }) {
  return (
    <span className={cn('inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[11.5px] font-semibold', badgeTones[tone], className)}>
      {children}
    </span>
  )
}

export function Avatar({ name, color, size = 'md' }: { name: string; color?: string; size?: 'sm' | 'md' | 'lg' }) {
  const sizes = { sm: 'h-7 w-7 text-[11px]', md: 'h-9 w-9 text-xs', lg: 'h-12 w-12 text-base' }
  return (
    <span
      className={cn('inline-flex shrink-0 items-center justify-center rounded-lg font-semibold text-white', sizes[size])}
      style={{ backgroundColor: color || '#1199c4' }}
    >
      {name ? name.trim().slice(0, 1) : '?'}
    </span>
  )
}

const modalSizes = {
  sm: 'sm:max-w-sm',
  md: 'sm:max-w-lg',
  lg: 'sm:max-w-2xl',
  xl: 'sm:max-w-4xl',
}

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

/** 弹窗焦点管理：打开时聚焦首个可交互元素，Tab 锁定在弹窗内，关闭后恢复原焦点 */
function useDialogFocus(open: boolean, onClose: () => void, panelRef: React.RefObject<HTMLDivElement | null>) {
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    if (!open) return
    const previousFocus = document.activeElement as HTMLElement | null
    const previousOverflow = document.body.style.overflow
    document.body.style.overflow = 'hidden'

    const focusables = () => Array.from(panelRef.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])
      .filter((el) => el.offsetParent !== null || el === document.activeElement)
    const timer = window.setTimeout(() => {
      const first = focusables()[0]
      if (first) first.focus()
      else panelRef.current?.focus()
    }, 0)

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation()
        closeRef.current()
        return
      }
      if (e.key !== 'Tab') return
      const items = focusables()
      if (items.length === 0) {
        e.preventDefault()
        panelRef.current?.focus()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement as HTMLElement | null
      if (e.shiftKey && (active === first || !panelRef.current?.contains(active))) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (active === last || !panelRef.current?.contains(active))) {
        e.preventDefault()
        first.focus()
      }
    }
    const onOfflineQueued = () => closeRef.current()
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('offline-queued', onOfflineQueued)
    return () => {
      window.clearTimeout(timer)
      document.body.style.overflow = previousOverflow
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('offline-queued', onOfflineQueued)
      if (previousFocus?.isConnected) previousFocus.focus()
    }
  }, [open, panelRef])
}

export function Modal({
  open,
  onClose,
  title,
  description,
  children,
  footer,
  size = 'md',
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  description?: ReactNode
  children: ReactNode
  footer?: ReactNode
  size?: keyof typeof modalSizes
}) {
  const panelRef = useRef<HTMLDivElement | null>(null)
  useDialogFocus(open, onClose, panelRef)

  if (!open) return null
  return createPortal(
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-[#0f2a35]/35 sm:items-center sm:p-4"
      onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}
      role="dialog"
      aria-modal="true"
    >
      <div ref={panelRef} tabIndex={-1} className={cn('animate-pop flex max-h-[94dvh] w-full flex-col overflow-hidden rounded-xl border border-line bg-white shadow-[var(--shadow-2)] outline-none sm:max-h-[90vh]', modalSizes[size])}>
        <div className="flex items-start justify-between gap-3 border-b border-[#eff3f6] px-5 py-3.5">
          <div className="min-w-0">
            <h2 className="text-[15px] font-semibold text-[#1f2a30]">{title}</h2>
            {description && <p className="mt-0.5 text-xs text-[#93a2ac]">{description}</p>}
          </div>
          <button type="button" onClick={onClose} className="rounded-md p-1 text-[#93a2ac] transition-colors hover:bg-[#eef2f5] hover:text-[#1f2a30]" aria-label="关闭">
            <X size={16} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex items-center justify-end gap-2 border-t border-[#eff3f6] bg-[#f5f8fa] px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export function Drawer({
  open,
  onClose,
  title,
  description,
  children,
  footer,
}: {
  open: boolean
  onClose: () => void
  title: ReactNode
  description?: ReactNode
  children: ReactNode
  footer?: ReactNode
}) {
  const panelRef = useRef<HTMLDivElement | null>(null)
  useDialogFocus(open, onClose, panelRef)

  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-[100] bg-[#0f2a35]/35" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose() }}>
      <div ref={panelRef} tabIndex={-1} role="dialog" aria-modal="true" className="animate-slide-in absolute right-0 top-0 flex h-full w-full max-w-md flex-col border-l border-line bg-white shadow-[var(--shadow-2)] outline-none">
        <div className="flex items-start justify-between gap-3 border-b border-[#eff3f6] px-5 py-3.5">
          <div>
            <h2 className="text-[15px] font-semibold text-[#1f2a30]">{title}</h2>
            {description && <p className="mt-0.5 text-xs text-[#93a2ac]">{description}</p>}
          </div>
          <button type="button" onClick={onClose} className="rounded-md p-1 text-[#93a2ac] transition-colors hover:bg-[#eef2f5] hover:text-[#1f2a30]" aria-label="关闭">
            <X size={16} />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="border-t border-[#eff3f6] bg-[#f5f8fa] px-5 py-3">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

export function Tabs<T extends string>({
  items,
  value,
  onChange,
  className,
}: {
  items: { key: T; label: string; count?: number }[]
  value: T
  onChange: (value: T) => void
  className?: string
}) {
  return (
      <div className={cn('no-scrollbar inline-flex max-w-full gap-0.5 overflow-x-auto rounded-lg bg-[#e7edf1] p-0.5', className)}>
        {items.map((item) => {
          const active = item.key === value
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => onChange(item.key)}
              className={cn(
                'relative inline-flex shrink-0 items-center gap-1.5 rounded-md px-3 py-1.5 text-[12.5px] font-semibold transition-colors',
                active ? 'bg-white text-brand-700 shadow-[0_1px_2px_rgba(16,32,41,0.06)]' : 'text-ink-2 hover:text-ink',
              )}
            >
              {active && <span className="absolute inset-x-2 bottom-0 h-[2px] bg-brand-600" />}
              {item.label}
              {item.count !== undefined && (
                <span className={cn('rounded-md px-1.5 text-[10.5px] tabular', active ? 'bg-brand-50 text-brand-700' : 'bg-[#dbe4ea] text-ink-3')}>
                  {item.count}
                </span>
              )}
            </button>
          )
        })}
      </div>
  )
}

export function PageHeader({
  title,
  description,
  actions,
  eyebrow,
}: {
  title: ReactNode
  description?: ReactNode
  actions?: ReactNode
  eyebrow?: ReactNode
}) {
  return (
    <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex min-w-0 items-start gap-3">
        <span className="mt-1 h-[24px] w-[3px] shrink-0 rounded-md bg-brand-600" />
        <div className="min-w-0">
          {eyebrow && <p className="mb-0.5 text-[11.5px] font-semibold text-brand-600">{eyebrow}</p>}
          <h1 className="text-[22px] font-bold tracking-tight text-ink">{title}</h1>
          {description && <p className="mt-0.5 text-[13px] text-ink-2">{description}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
  )
}

/** 统一卡片区块：标题栏 + 内容区，保证各页面间距与分隔线一致 */
export function CardSection({
  title,
  description,
  action,
  children,
  flush = false,
  className,
}: {
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  children: ReactNode
  flush?: boolean
  className?: string
}) {
  return (
    <section className={cn('card overflow-hidden', className)}>
      <div className="flex items-center justify-between gap-3 border-b border-line-2 bg-surface px-4 py-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className="h-4 w-[3px] shrink-0 rounded-md bg-brand-600" />
          <div className="min-w-0">
            <h2 className="text-[15px] font-bold text-ink">{title}</h2>
            {description && <p className="mt-0.5 text-[11.5px] text-ink-3">{description}</p>}
          </div>
        </div>
        {action && <div className="shrink-0">{action}</div>}
      </div>
      <div className={flush ? '' : 'p-4'}>{children}</div>
    </section>
  )
}

export function SectionTitle({
  title,
  description,
  action,
  className,
}: {
  title: ReactNode
  description?: ReactNode
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex items-center justify-between gap-3', className)}>
      <div>
        <h2 className="text-[13px] font-semibold text-[#1f2a30]">{title}</h2>
        {description && <p className="mt-0.5 text-[11px] text-[#93a2ac]">{description}</p>}
      </div>
      {action}
    </div>
  )
}

const statTones = {
  brand: { icon: 'bg-brand-50 text-brand-600', bar: '#1199c4' },
  emerald: { icon: 'bg-[#27c24c]/12 text-[#1c9639]', bar: '#27c24c' },
  amber: { icon: 'bg-[#f0883e]/14 text-[#d16a24]', bar: '#f0883e' },
  rose: { icon: 'bg-[#f05050]/12 text-[#d43838]', bar: '#f05050' },
  blue: { icon: 'bg-[#2bb8e6]/12 text-[#0d7a9e]', bar: '#2bb8e6' },
  violet: { icon: 'bg-[#7b6cf6]/12 text-[#6354e3]', bar: '#7b6cf6' },
}

export function StatCard({
  label,
  value,
  hint,
  icon,
  tone = 'brand',
  onClick,
}: {
  label: string
  value: ReactNode
  hint?: ReactNode
  icon: ReactNode
  tone?: keyof typeof statTones
  onClick?: () => void
}) {
  const t = statTones[tone]
  const content = (
    <>
      <span className="absolute inset-x-0 top-0 h-[3px]" style={{ backgroundColor: t.bar }} />
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <p className="text-[12.5px] font-semibold text-ink-2">{label}</p>
          <p className="tabular mt-1 text-[25px] font-bold leading-tight tracking-tight text-ink">{value}</p>
          {hint && <p className="mt-1 text-[11.5px] text-ink-3">{hint}</p>}
        </div>
        <span className={cn('flex h-10 w-10 shrink-0 items-center justify-center rounded-lg', t.icon)}>{icon}</span>
      </div>
    </>
  )
  const cls = 'card relative flex w-full flex-col overflow-hidden p-4 transition-[transform,box-shadow] duration-200 hover:-translate-y-px hover:shadow-[var(--shadow-2)]'
  if (onClick) {
    return (
      <button type="button" onClick={onClick} className={cn(cls, 'text-left')}>
        {content}
      </button>
    )
  }
  return <div className={cls}>{content}</div>
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  className,
}: {
  icon?: ReactNode
  title: string
  description?: string
  action?: ReactNode
  className?: string
}) {
  return (
    <div className={cn('flex flex-col items-center justify-center px-4 py-9 text-center', className)}>
      <div className="mb-2.5 flex h-11 w-11 items-center justify-center rounded-lg border border-line bg-surface text-ink-3">
        {icon ?? <Inbox size={19} />}
      </div>
      <p className="text-[15px] font-semibold text-ink">{title}</p>
      {description && <p className="mt-1 max-w-xs text-[12.5px] leading-relaxed text-ink-3">{description}</p>}
      {action && <div className="mt-3.5">{action}</div>}
    </div>
  )
}

export function LoadingBlock({ label = '正在加载…', className }: { label?: string; className?: string }) {
  return (
    <div className={cn('flex items-center justify-center gap-2 py-12 text-xs text-[#93a2ac]', className)}>
      <Loader2 size={15} className="animate-spin" />
      {label}
    </div>
  )
}

/** 首屏骨架屏：与卡片/列表布局对齐，减少加载时的跳动 */
export function Skeleton({ className }: { className?: string }) {
  return <div className={cn('animate-pulse rounded-lg bg-[#e7edf1]', className)} />
}

export function ListSkeleton({ rows = 4, className }: { rows?: number; className?: string }) {
  return (
    <div className={cn('card divide-y divide-[#eff3f6]', className)} aria-hidden="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="flex items-center gap-3 p-3.5">
          <Skeleton className="h-8 w-8 shrink-0 rounded-md" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <Skeleton className="h-3 w-1/3" />
            <Skeleton className="h-2.5 w-2/3" />
          </div>
          <Skeleton className="h-4 w-14 shrink-0" />
        </div>
      ))}
    </div>
  )
}

export function GridSkeleton({ count = 6, className }: { count?: number; className?: string }) {
  return (
    <div className={cn('grid grid-cols-1 gap-3 md:grid-cols-2 xl:grid-cols-3', className)} aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="card space-y-2.5 p-4" aria-hidden="true">
          <div className="flex items-center gap-2.5">
            <Skeleton className="h-9 w-9 shrink-0 rounded-full" />
            <div className="flex-1 space-y-1.5">
              <Skeleton className="h-3 w-1/2" />
              <Skeleton className="h-2.5 w-1/3" />
            </div>
          </div>
          <Skeleton className="h-2.5 w-4/5" />
          <div className="grid grid-cols-3 gap-2 border-t border-[#eff3f6] pt-2.5">
            <Skeleton className="h-5" />
            <Skeleton className="h-5" />
            <Skeleton className="h-5" />
          </div>
        </div>
      ))}
    </div>
  )
}

export function ErrorBlock({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="card flex flex-col items-center justify-center gap-2.5 px-4 py-10 text-center">
      <p className="text-[13px] font-medium text-[#1f2a30]">加载失败</p>
      <p className="max-w-md text-xs text-[#93a2ac]">{message}</p>
      {onRetry && <Button size="sm" variant="secondary" onClick={onRetry}>重新加载</Button>}
    </div>
  )
}

export function SearchInput({
  value,
  onChange,
  placeholder = '搜索…',
  className,
  shortcut = false,
}: {
  value: string
  onChange: (value: string) => void
  placeholder?: string
  className?: string
  shortcut?: boolean
}) {
  return (
    <div className={cn('relative', className)}>
      <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#93a2ac]" />
      <input
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        data-global-search={shortcut ? 'true' : undefined}
        className="input-base pl-8 pr-7"
      />
      {value && (
        <button type="button" onClick={() => onChange('')} className="absolute right-2 top-1/2 -translate-y-1/2 rounded-md p-0.5 text-[#93a2ac] hover:text-[#50606a]" aria-label="清空">
          <X size={13} />
        </button>
      )}
    </div>
  )
}

export function Pagination({
  page,
  pageSize,
  total,
  onChange,
}: {
  page: number
  pageSize: number
  total: number
  onChange: (page: number) => void
}) {
  const pages = Math.max(1, Math.ceil(total / pageSize))
  if (total <= pageSize) return null
  return (
    <div className="flex flex-col items-center justify-between gap-2 px-1 py-3 text-xs text-[#93a2ac] sm:flex-row">
      <span>共 {total} 条 · 第 {page} / {pages} 页</span>
      <div className="flex items-center gap-1.5">
        <Button size="sm" variant="secondary" disabled={page <= 1} onClick={() => onChange(page - 1)}>
          <ChevronLeft size={13} /> 上一页
        </Button>
        <Button size="sm" variant="secondary" disabled={page >= pages} onClick={() => onChange(page + 1)}>
          下一页 <ChevronRight size={13} />
        </Button>
      </div>
    </div>
  )
}

export function ProgressBar({ value, total, className, tone = 'brand' }: { value: number; total: number; className?: string; tone?: 'brand' | 'emerald' | 'amber' }) {
  const percent = total > 0 ? Math.min(100, Math.round((value / total) * 100)) : 0
  const colors = { brand: 'bg-brand-600', emerald: 'bg-emerald-500', amber: 'bg-amber-500' }
  return (
    <div className={cn('h-1 w-full overflow-hidden bg-[#eff3f6]', className)}>
      <div className={cn('h-full transition-all duration-300', colors[tone])} style={{ width: `${percent}%` }} />
    </div>
  )
}

export function FormGrid({ children, className }: { children: ReactNode; className?: string }) {
  return <div className={cn('grid grid-cols-1 gap-3 sm:grid-cols-2', className)}>{children}</div>
}

export function Divider({ className }: { className?: string }) {
  return <div className={cn('h-px w-full bg-[#eff3f6]', className)} />
}

export function Checkbox({
  checked,
  onChange,
  label,
  className,
}: {
  checked: boolean
  onChange: (v: boolean) => void
  label: ReactNode
  className?: string
}) {
  const id = useId()
  return (
    <label htmlFor={id} className={cn('flex cursor-pointer items-start gap-2 text-[13px] text-[#50606a]', className)}>
      <input
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 h-3.5 w-3.5 rounded-md border-[#c8d5dd] accent-brand-600"
      />
      <span>{label}</span>
    </label>
  )
}
