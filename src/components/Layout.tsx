import { useEffect, useState } from 'react'
import { Link, Navigate, NavLink, Outlet, useLocation } from 'react-router-dom'
import {
  BadgeDollarSign,
  BarChart3,
  Boxes,
  CalendarDays,
  ClipboardList,
  Cpu,
  Database,
  HardHat,
  LayoutDashboard,
  Menu,
  MoreHorizontal,
  Plus,
  Settings,
  Trash2,
  Truck,
  Users,
  Wrench,
  X,
} from 'lucide-react'
import { api } from '../lib/api'
import { useApi } from '../lib/hooks'
import { currentDateLabel } from '../lib/format'
import { checkReminders } from '../lib/notify'
import { applyBrandIcon } from '../lib/branding'
import AccountMenu from './AccountMenu'
import UserAvatar from './UserAvatar'
import { cn } from './ui'

type NavDef = { to: string; label: string; icon: typeof LayoutDashboard; end?: boolean }

const NAV: NavDef[] = [
  { to: '/', label: '工作台', icon: LayoutDashboard, end: true },
  { to: '/calendar', label: '日程', icon: CalendarDays },
  { to: '/orders', label: '工单', icon: ClipboardList },
  { to: '/customers', label: '客户', icon: Users },
  { to: '/staff', label: '员工', icon: HardHat },
  { to: '/parts', label: '配件', icon: Cpu },
  { to: '/purchases', label: '采购', icon: Truck },
  { to: '/services', label: '服务', icon: Wrench },
  { to: '/prices', label: '价格', icon: BadgeDollarSign },
  { to: '/templates', label: '配置', icon: Boxes },
  { to: '/reports', label: '报表', icon: BarChart3 },
  { to: '/trash', label: '回收站', icon: Trash2 },
  { to: '/settings', label: '设置', icon: Settings },
]

const SERVICE_MODE_PATHS = new Set(['/', '/calendar', '/orders', '/customers', '/services', '/reports', '/trash', '/settings'])
const ENGINEER_PATHS = new Set(['/', '/calendar', '/orders', '/customers', '/services', '/templates'])
const byPath = (path: string) => NAV.find((item) => item.to === path) ?? NAV[0]

function isActive(pathname: string, item: NavDef): boolean {
  if (item.end) return pathname === '/'
  return pathname === item.to || pathname.startsWith(item.to + '/')
}

function pageTitle(pathname: string): string {
  if (pathname === '/') return '工作台'
  if (pathname.startsWith('/orders/new')) return '新建工单'
  if (pathname.startsWith('/orders/') && pathname.endsWith('/edit')) return '编辑工单'
  if (pathname.startsWith('/orders/') && pathname.endsWith('/print')) return '打印验收单'
  if (pathname.startsWith('/orders/')) return '工单详情'
  if (pathname.startsWith('/calendar')) return '日程'
  if (pathname.startsWith('/orders')) return '装机工单'
  if (pathname.startsWith('/customers/')) return '客户详情'
  if (pathname.startsWith('/customers')) return '客户'
  if (pathname.startsWith('/staff')) return '员工'
  if (pathname.startsWith('/parts')) return '配件'
  if (pathname.startsWith('/purchases')) return '采购管理'
  if (pathname.startsWith('/services')) return '服务项目'
  if (pathname.startsWith('/prices')) return '价格表'
  if (pathname.startsWith('/templates/new')) return '新建配置'
  if (pathname.startsWith('/templates/')) return '编辑配置'
  if (pathname.startsWith('/templates')) return '常用配置'
  if (pathname.startsWith('/reports')) return '经营报表'
  if (pathname.startsWith('/trash')) return '回收站'
  if (pathname.startsWith('/settings')) return '设置'
  return '装机管家'
}

function BrandMark({ size = 'sm', light = false }: { size?: 'sm' | 'md'; light?: boolean }) {
  return (
    <span className={cn(
      'flex shrink-0 items-center justify-center rounded-lg',
      size === 'sm' ? 'h-8 w-8' : 'h-9 w-9',
      light ? 'bg-white text-brand-600' : 'bg-brand-600 text-white',
    )}>
      <Cpu size={size === 'sm' ? 17 : 19} strokeWidth={2} />
    </span>
  )
}

function SidebarNav({ shopName, nav, avatarUrl, displayName, username, isEngineer, onNavigate }: {
  shopName: string
  nav: NavDef[]
  avatarUrl: string
  displayName: string
  username: string
  isEngineer: boolean
  onNavigate?: () => void
}) {
  const business = nav.filter((item) => ['/', '/calendar', '/orders', '/customers'].includes(item.to))
  const system = nav.filter((item) => ['/settings', '/trash'].includes(item.to))
  const library = nav.filter((item) => !business.includes(item) && !system.includes(item))
  return (
    <aside className="flex h-full w-60 shrink-0 flex-col border-r border-line bg-aside 2xl:w-64">
      {/* 个人名片 */}
      <div className="flex items-center gap-3 border-b border-line px-4 py-4">
        {avatarUrl ? (
          <UserAvatar name={displayName} src={avatarUrl} size="lg" className="h-11 w-11 rounded-lg" />
        ) : <BrandMark size="md" />}
        <div className="min-w-0 flex-1">
          <p className="flex items-center gap-1.5 truncate text-[15px] font-semibold text-ink">
            <span className="truncate">{displayName}</span>
            {isEngineer && <span className="shrink-0 rounded-md bg-[#f0883e]/15 px-1.5 py-px text-[10px] font-semibold text-[#d16a24]">员工</span>}
          </p>
          <p className="truncate text-[11.5px] text-ink-3">{username ? `@${username}` : shopName || '装机管家'}</p>
        </div>
      </div>

      <div className="px-3.5 py-3">
        <Link
          to="/orders/new"
          onClick={onNavigate}
          className="flex h-9 w-full items-center justify-center gap-1.5 rounded-lg bg-brand-600 text-[13px] font-semibold text-white transition-colors hover:bg-brand-700"
        >
          <Plus size={15} strokeWidth={2.2} /> 新建工单
        </Link>
      </div>

      <nav className="flex-1 overflow-y-auto px-2.5 pb-3">
        <p className="flex items-center gap-1.5 px-2.5 pb-1 pt-2 text-[10.5px] font-semibold tracking-wider text-ink-3"><span className="h-2 w-[2px] bg-brand-400" />业务</p>
        {business.map((item) => <NavItem key={item.to} item={item} onNavigate={onNavigate} />)}
        {library.length > 0 && (
          <>
            <p className="flex items-center gap-1.5 px-2.5 pb-1 pt-4 text-[10.5px] font-semibold tracking-wider text-ink-3"><span className="h-2 w-[2px] bg-[#7b6cf6]" />资料库</p>
            {library.map((item) => <NavItem key={item.to} item={item} onNavigate={onNavigate} />)}
          </>
        )}
        {system.length > 0 && (
          <>
            <p className="flex items-center gap-1.5 px-2.5 pb-1 pt-4 text-[10.5px] font-semibold tracking-wider text-ink-3"><span className="h-2 w-[2px] bg-[#f0883e]" />系统</p>
            {system.map((item) => <NavItem key={item.to} item={item} onNavigate={onNavigate} />)}
          </>
        )}
      </nav>

      <div className="shrink-0 border-t border-line px-4 py-3 text-[11.5px] text-ink-3">
        <div className="flex items-center gap-2">
          <Database size={12} className="shrink-0" />
          <span className="truncate">{shopName || '本地 SQLite 存储'}</span>
        </div>
      </div>
    </aside>
  )
}

function NavItem({ item, onNavigate }: { item: NavDef; onNavigate?: () => void }) {
  const Icon = item.icon
  return (
    <NavLink
      to={item.to}
      end={item.end}
      onClick={onNavigate}
      className={({ isActive: active }) =>
        cn(
          'relative mb-0.5 flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13.5px] transition-colors',
          active ? 'bg-brand-50 font-semibold text-brand-700' : 'text-ink-2 hover:bg-white hover:text-ink',
        )
      }
    >
      {({ isActive: active }) => (
        <>
          {active && <span className="absolute bottom-1 left-0 top-1 w-[3px] rounded-r bg-brand-600" />}
          <Icon size={16} className={active ? 'text-brand-600' : 'text-ink-3'} strokeWidth={active ? 2.1 : 1.8} />
          {item.label}
        </>
      )}
    </NavLink>
  )
}

export default function Layout() {
  const location = useLocation()
  const [menuOpen, setMenuOpen] = useState(false)
  const { data: settings, reload: reloadSettings } = useApi(() => api.settings.get(), [])
  const { data: auth, reload: reloadAuth } = useApi(() => api.auth.status(), [])
  const account = auth?.account ?? null
  const isEngineer = account?.role === 'engineer'
  const title = pageTitle(location.pathname)
  const shopName = settings?.shop_name ?? ''
  const displayName = account?.nickname || account?.username || shopName || '我的工作室'
  const brandAvatar = api.auth.avatarUrl(account)
  const serviceMode = settings?.ui_mode === 'service'
  const roleNav = isEngineer ? NAV.filter((item) => ENGINEER_PATHS.has(item.to)) : NAV
  const nav = serviceMode ? roleNav.filter((item) => SERVICE_MODE_PATHS.has(item.to)) : roleNav
  const topNav = nav.filter((item) => ['/', '/orders', '/customers', '/reports'].includes(item.to))
  const mobileMain = [byPath('/'), byPath('/orders'), byPath('/calendar'), byPath('/customers')]
  const mobileMore = nav.filter((item) => !mobileMain.some((main) => main.to === item.to))

  useEffect(() => {
    window.scrollTo({ top: 0 })
    setMenuOpen(false)
  }, [location.pathname])

  useEffect(() => {
    const onSettingsUpdated = () => reloadSettings()
    window.addEventListener('settings-updated', onSettingsUpdated)
    return () => window.removeEventListener('settings-updated', onSettingsUpdated)
  }, [reloadSettings])

  useEffect(() => {
    const onAccountUpdated = () => reloadAuth()
    window.addEventListener('account-updated', onAccountUpdated)
    return () => window.removeEventListener('account-updated', onAccountUpdated)
  }, [reloadAuth])

  useEffect(() => {
    applyBrandIcon(brandAvatar, displayName)
  }, [brandAvatar, displayName])

  useEffect(() => {
    if (!menuOpen) return
    document.body.style.overflow = 'hidden'
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false) }
    window.addEventListener('keydown', onKey)
    return () => {
      document.body.style.overflow = ''
      window.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  useEffect(() => {
    if (!settings?.desktop_notify_enabled) return
    let cancelled = false
    const run = () => { if (!cancelled) void checkReminders(settings) }
    run()
    const timer = window.setInterval(run, 60_000)
    const onVisible = () => { if (document.visibilityState === 'visible') run() }
    document.addEventListener('visibilitychange', onVisible)
    return () => {
      cancelled = true
      window.clearInterval(timer)
      document.removeEventListener('visibilitychange', onVisible)
    }
  }, [settings?.desktop_notify_enabled])

  if (isEngineer) {
    const path = location.pathname
    const allowed = path === '/'
      || path.startsWith('/orders')
      || path.startsWith('/customers')
      || path.startsWith('/calendar')
      || path.startsWith('/services')
      || path.startsWith('/templates')
    if (!allowed) return <Navigate to="/" replace />
  }

  return (
    <div className="min-h-dvh">
      {/* 全宽纯色品牌顶栏 */}
      <header className="fixed inset-x-0 top-0 z-50 bg-brand-600 text-white">
        <div className="flex h-12 items-center justify-between gap-3 px-4 sm:h-[52px] sm:px-5 lg:px-6 2xl:px-8 min-[2200px]:px-10">
          <div className="flex min-w-0 items-center gap-4">
            <Link to="/" className="flex shrink-0 items-center gap-2.5">
              {brandAvatar ? (
                <UserAvatar name={displayName} src={brandAvatar} size="sm" className="h-8 w-8 rounded-lg ring-1 ring-white/40" />
              ) : <BrandMark light />}
              <span className="truncate text-[17px] font-bold tracking-tight">装机管家</span>
              <span className="hidden text-[11.5px] text-white/70 xl:inline">PC Build Manager</span>
            </Link>
            <nav className="hidden items-center gap-0.5 md:flex">
              {topNav.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive: active }) =>
                    cn('rounded-lg px-3 py-1.5 text-[13px] font-medium transition-colors', active ? 'bg-white/18 text-white' : 'text-white/80 hover:bg-white/12 hover:text-white')
                  }
                >
                  {item.label}
                </NavLink>
              ))}
            </nav>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <span className="hidden text-[12px] text-white/80 lg:inline">{currentDateLabel()} · {title}</span>
            <AccountMenu account={account} shopName={shopName} variant="full" onUpdated={reloadAuth} />
            <Link to="/orders/new" className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/18 text-white transition-colors hover:bg-white/28 lg:hidden" aria-label="新建工单">
              <Plus size={16} />
            </Link>
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/18 text-white transition-colors hover:bg-white/28 lg:hidden"
              aria-label="打开菜单"
            >
              <Menu size={17} />
            </button>
            <AccountMenu account={account} shopName={shopName} variant="icon" onUpdated={reloadAuth} />
          </div>
        </div>
      </header>

      <div className="pt-12 sm:pt-[52px]">
        <div className="fixed bottom-0 left-0 top-12 z-40 hidden sm:top-[52px] lg:block">
          <SidebarNav
            shopName={shopName}
            nav={nav}
            avatarUrl={brandAvatar}
            displayName={displayName}
            username={account?.username || ''}
            isEngineer={isEngineer}
          />
        </div>

        <div className="lg:pl-60 2xl:pl-64">
          <main className="w-full px-4 pb-20 pt-4 sm:px-5 lg:px-6 2xl:px-8 min-[2200px]:px-10 lg:pb-10">
            <Outlet />
          </main>
        </div>
      </div>

      {/* 移动端底部导航 */}
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white pb-[env(safe-area-inset-bottom)] lg:hidden">
        <div className="mx-auto grid max-w-md grid-cols-5">
          {mobileMain.map((item) => {
            const Icon = item.icon
            const active = isActive(location.pathname, item)
            return (
              <Link
                key={item.to}
                to={item.to}
                className={cn('flex flex-col items-center gap-0.5 py-2 text-[10px] font-medium transition-colors', active ? 'text-brand-600' : 'text-ink-3')}
              >
                <Icon size={17} strokeWidth={active ? 2.1 : 1.8} />
                {item.label}
              </Link>
            )
          })}
          <button
            type="button"
            onClick={() => setMenuOpen(true)}
            className={cn(
              'flex flex-col items-center gap-0.5 py-2 text-[10px] font-medium transition-colors',
              mobileMore.some((i) => isActive(location.pathname, i)) ? 'text-brand-600' : 'text-ink-3',
            )}
          >
            <MoreHorizontal size={17} />
            更多
          </button>
        </div>
      </nav>

      {menuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden">
          <div className="animate-fade absolute inset-0 bg-[#0f2a35]/45" onClick={() => setMenuOpen(false)} />
          <div className="animate-slide-in absolute bottom-0 left-0 top-0 flex w-[84%] max-w-xs flex-col border-r border-line bg-aside shadow-[var(--shadow-2)]">
            <div className="flex items-center justify-between bg-brand-600 px-4 py-3 text-white">
              <div className="flex items-center gap-2.5">
                {brandAvatar ? (
                  <UserAvatar name={displayName} src={brandAvatar} size="sm" className="h-8 w-8 rounded-lg ring-1 ring-white/40" />
                ) : <BrandMark light />}
                <div className="min-w-0">
                  <p className="flex items-center gap-1.5 truncate text-[13.5px] font-semibold">
                    {displayName}
                    {isEngineer && <span className="rounded-md bg-white/20 px-1 py-px text-[9px]">员工</span>}
                  </p>
                  <p className="truncate text-[10.5px] text-white/75">{account?.nickname && account.username ? `@${account.username} · ` : ''}{shopName || '装机管家'}</p>
                </div>
              </div>
              <button type="button" onClick={() => setMenuOpen(false)} className="rounded-lg p-1 text-white/80 hover:bg-white/15" aria-label="关闭">
                <X size={17} />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto px-3 py-3">
              <p className="px-1 pb-1.5 text-[10.5px] font-semibold tracking-wider text-ink-3">全部功能</p>
              <div className="grid grid-cols-2 gap-1.5">
                {nav.map((item) => {
                  const Icon = item.icon
                  const active = isActive(location.pathname, item)
                  return (
                    <Link
                      key={item.to}
                      to={item.to}
                      onClick={() => setMenuOpen(false)}
                      className={cn(
                        'flex h-10 items-center gap-2 rounded-lg border px-2.5 text-xs font-medium transition-colors',
                        active ? 'border-brand-200 bg-brand-50 text-brand-700' : 'border-line bg-white text-ink-2',
                      )}
                    >
                      <Icon size={15} />
                      {item.label}
                    </Link>
                  )
                })}
              </div>
              <div className="mt-4 border-t border-line pt-3 text-[11.5px] text-ink-3">
                {currentDateLabel()} · 数据保存在本机 SQLite 数据库
              </div>
            </div>
            <div className="border-t border-line px-3 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
              <Link
                to="/orders/new"
                onClick={() => setMenuOpen(false)}
                className="flex h-9 items-center justify-center gap-1.5 rounded-lg bg-brand-600 text-[13px] font-semibold text-white"
              >
                <Plus size={15} /> 新建工单
              </Link>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
