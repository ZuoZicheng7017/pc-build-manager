import { useEffect, useRef, useState } from 'react'
import { Bell, Database, Download, FileJson, FileUp, HardDrive, Image as ImageIcon, Info, LayoutDashboard, MapPin, Monitor, RefreshCw, Save, Send, ShieldCheck, Store, Upload, UserPlus, Users } from 'lucide-react'
import type { Account, AccountRole, NotifyConfig, PushLog, SessionDevice, Settings, Staff } from '../../shared/types'
import { api, errorMessage, type SystemInfo } from '../lib/api'
import { useApi, useDocTitle } from '../lib/hooks'
import { fmtShortDateTime, formatBytes, moneyInput, parseMoney } from '../lib/format'
import { useFeedback } from '../lib/feedback'
import { Button, ErrorBlock, Field, Input, LoadingBlock, Modal, PageHeader, Select } from '../components/ui'
import { MAP_PROVIDERS } from '../lib/map'
import UserAvatar from '../components/UserAvatar'

export default function SettingsPage() {
  useDocTitle('设置')
  const { toast, confirm } = useFeedback()
  const { data: settings, loading, error, reload } = useApi<Settings>(() => api.settings.get(), [])
  const { data: info, loading: infoLoading, reload: reloadInfo } = useApi<SystemInfo>(() => api.settings.systemInfo(), [])
  const { data: auth, reload: reloadAuth } = useApi(() => api.auth.status(), [])
  const { data: sessions, reload: reloadSessions } = useApi<SessionDevice[]>(() => api.auth.sessions(), [])
  const { data: notifyCfg, reload: reloadNotify } = useApi<NotifyConfig>(() => api.notify.config(), [])
  const { data: pushLogs, reload: reloadPushLogs } = useApi<PushLog[]>(() => api.notify.logs(), [])
  const { data: accounts, reload: reloadAccounts } = useApi<Account[]>(
    () => (auth?.account?.is_admin ? api.accounts.list() : Promise.resolve([])),
    [auth?.account?.is_admin],
  )
  const { data: staffList } = useApi<Staff[]>(
    () => (auth?.account?.is_admin ? api.staff.list() : Promise.resolve([])),
    [auth?.account?.is_admin],
  )
  const [newUsername, setNewUsername] = useState('')
  const [newNickname, setNewNickname] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [newRole, setNewRole] = useState<AccountRole>('owner')
  const [newStaffId, setNewStaffId] = useState(0)
  const [accountSaving, setAccountSaving] = useState(false)
  const [editingAccount, setEditingAccount] = useState<Account | null>(null)
  const [editUsername, setEditUsername] = useState('')
  const [editNickname, setEditNickname] = useState('')
  const [editSaving, setEditSaving] = useState(false)
  const [form, setForm] = useState({
    shop_name: '', shop_phone: '', shop_address: '', travel: '', labor: '', warranty: '',
    auto_backup_enabled: true, auto_backup_retention: '7', ui_mode: 'full' as 'full' | 'service',
    shop_logo: '', quote_template: 'classic' as Settings['quote_template'], quote_note: '',
    desktop_notify_enabled: false,
    map_provider: 'tencent' as Settings['map_provider'], map_key: '',
    invoice_verify_url: '', invoice_verify_token: '',
  })
  const [saving, setSaving] = useState(false)
  const [notifyForm, setNotifyForm] = useState<NotifyConfig>({
    enabled: false,
    events: { created: true, appointment: true, completed: true, payment: true, reminder: false },
    reminder_lead_minutes: 60,
    wecom_webhook: '', custom_webhook: '', mp_app_id: '', mp_app_secret: '', mp_template_id: '', mp_openids: '',
  })
  const [notifySaving, setNotifySaving] = useState(false)
  const [notifyTesting, setNotifyTesting] = useState(false)
  const [reminderRunning, setReminderRunning] = useState(false)
  const [backingUp, setBackingUp] = useState(false)
  const [logoBusy, setLogoBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const logoInput = useRef<HTMLInputElement>(null)
  const importInput = useRef<HTMLInputElement>(null)

  const addAccount = async () => {
    if (!newUsername.trim() || newPassword.length < 6) {
      toast('用户名至少 2 位，密码至少 6 位', 'error')
      return
    }
    if (newRole === 'engineer' && !newStaffId) {
      toast('员工账户需要绑定一位员工', 'error')
      return
    }
    setAccountSaving(true)
    try {
      await api.accounts.create(newUsername.trim(), newPassword, newRole, newRole === 'engineer' ? newStaffId : 0, newNickname.trim())
      toast(newRole === 'engineer' ? '员工账户已创建，仅能查看被指派的工单' : '账户已创建，可用新账户登录')
      setNewUsername('')
      setNewNickname('')
      setNewPassword('')
      setNewRole('owner')
      setNewStaffId(0)
      reloadAccounts()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setAccountSaving(false)
    }
  }

  const openEditAccount = (account: Account) => {
    setEditingAccount(account)
    setEditUsername(account.username)
    setEditNickname(account.nickname)
  }

  const saveEditAccount = async () => {
    if (!editingAccount) return
    const isSelf = editingAccount.id === auth?.account?.id
    const username = isSelf ? editingAccount.username : editUsername.trim()
    if (username.length < 2) { toast('用户名至少 2 个字符', 'error'); return }
    setEditSaving(true)
    try {
      await api.accounts.rename(editingAccount.id, username, editNickname.trim())
      toast('账户资料已更新')
      setEditingAccount(null)
      reloadAccounts()
      if (isSelf) {
        reloadAuth()
        window.dispatchEvent(new CustomEvent('account-updated'))
      }
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setEditSaving(false)
    }
  }

  const removeAccount = async (account: Account) => {
    const ok = await confirm({
      title: `删除账户「${account.username}」？`,
      message: '该账户的数据库、照片、备份、分享链接都会永久删除，无法恢复。',
      confirmText: '彻底删除',
      danger: true,
    })
    if (!ok) return
    try {
      await api.accounts.remove(account.id)
      toast('账户已删除')
      reloadAccounts()
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const toggleAccount = async (account: Account) => {
    try {
      await api.accounts.setStatus(account.id, account.status === 'active' ? 'inactive' : 'active')
      toast(account.status === 'active' ? '账户已停用' : '账户已启用')
      reloadAccounts()
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  useEffect(() => {
    const onAccountUpdated = () => reloadAuth()
    window.addEventListener('account-updated', onAccountUpdated)
    return () => window.removeEventListener('account-updated', onAccountUpdated)
  }, [reloadAuth])

  useEffect(() => {
    if (!settings) return
    setForm({
      shop_name: settings.shop_name,
      shop_phone: settings.shop_phone,
      shop_address: settings.shop_address,
      travel: moneyInput(settings.default_travel_fee_cents),
      labor: moneyInput(settings.default_labor_fee_cents),
      warranty: String(settings.default_warranty_months),
      auto_backup_enabled: settings.auto_backup_enabled,
      auto_backup_retention: String(settings.auto_backup_retention),
      ui_mode: settings.ui_mode,
      shop_logo: settings.shop_logo || '',
      quote_template: settings.quote_template || 'classic',
      quote_note: settings.quote_note || '',
      desktop_notify_enabled: !!settings.desktop_notify_enabled,
      map_provider: settings.map_provider || 'tencent',
      map_key: settings.map_key || '',
      invoice_verify_url: settings.invoice_verify_url || '',
      invoice_verify_token: settings.invoice_verify_token || '',
    })
  }, [settings])

  useEffect(() => {
    if (notifyCfg) setNotifyForm(notifyCfg)
  }, [notifyCfg])

  const saveNotify = async () => {
    setNotifySaving(true)
    try {
      await api.notify.update(notifyForm)
      toast('推送设置已保存')
      reloadNotify()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setNotifySaving(false)
    }
  }

  const testNotify = async () => {
    setNotifyTesting(true)
    try {
      const result = await api.notify.test()
      if (result.channels === 0) toast('请先配置至少一个推送通道', 'error')
      else if (result.errors.length) toast(`已发送 ${result.channels} 个通道，失败：${result.errors.join('；')}`, 'error')
      else toast(`测试消息已发送至 ${result.channels} 个通道`)
      reloadPushLogs()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setNotifyTesting(false)
    }
  }

  const save = async () => {
    setSaving(true)
    try {
      await api.settings.update({
        shop_name: form.shop_name,
        shop_phone: form.shop_phone,
        shop_address: form.shop_address,
        default_travel_fee_cents: parseMoney(form.travel),
        default_labor_fee_cents: parseMoney(form.labor),
        default_warranty_months: Number(form.warranty) || 0,
        auto_backup_enabled: form.auto_backup_enabled,
        auto_backup_retention: Number(form.auto_backup_retention) || 7,
        ui_mode: form.ui_mode,
        quote_template: form.quote_template,
        quote_note: form.quote_note,
        desktop_notify_enabled: form.desktop_notify_enabled,
        map_provider: form.map_provider,
        map_key: form.map_key,
        invoice_verify_url: form.invoice_verify_url,
        invoice_verify_token: form.invoice_verify_token,
      })
      toast('设置已保存')
      window.dispatchEvent(new Event('settings-updated'))
      reload()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setSaving(false)
    }
  }

  const runBackup = async () => {
    setBackingUp(true)
    try {
      const result = await api.settings.runBackup()
      toast(`备份完成：${result.name}（${formatBytes(result.size)}）`)
      reloadInfo()
      reload()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setBackingUp(false)
    }
  }

  const uploadLogo = async (file: File) => {
    if (file.size > 2 * 1024 * 1024) {
      toast('Logo 图片不能超过 2MB', 'error')
      return
    }
    setLogoBusy(true)
    try {
      const result = await api.settings.uploadLogo(file)
      setForm((prev) => ({ ...prev, shop_logo: result.shop_logo }))
      toast('Logo 已上传，将显示在报价单与验收单上')
      window.dispatchEvent(new Event('settings-updated'))
      reload()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setLogoBusy(false)
      if (logoInput.current) logoInput.current.value = ''
    }
  }

  const importJson = async (file: File) => {
    const ok = await confirm({
      title: '导入 JSON 数据？',
      message: '导入会用文件内容覆盖当前账户的全部客户、工单、配件、采购单等业务数据，且无法撤销。建议先下载完整备份。',
      confirmText: '覆盖导入',
      danger: true,
    })
    if (!ok) return
    setImporting(true)
    try {
      const result = await api.settings.importData(file)
      const total = Object.values(result.counts).reduce((sum, n) => sum + n, 0)
      toast(`导入完成：共 ${total} 条记录${result.shares ? `，分享链接 ${result.shares} 条` : ''}`)
      window.dispatchEvent(new Event('settings-updated'))
      reload()
      reloadInfo()
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setImporting(false)
      if (importInput.current) importInput.current.value = ''
    }
  }

  const revokeDevice = async (device: SessionDevice) => {
    const ok = await confirm({
      title: '退出该设备',
      message: `确定让「${device.label}」立即退出登录吗？该设备需要重新输入密码。`,
      confirmText: '退出设备',
      danger: true,
    })
    if (!ok) return
    try {
      await api.auth.revokeSession(device.id)
      toast('已退出该设备')
      reloadSessions()
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  const revokeOthers = async () => {
    const ok = await confirm({
      title: '退出其他所有设备',
      message: '除当前浏览器外，其他已登录设备将全部失效，需要重新登录。',
      confirmText: '全部退出',
      danger: true,
    })
    if (!ok) return
    try {
      const result = await api.auth.revokeOtherSessions()
      toast(`已退出 ${result.revoked} 台其他设备`)
      reloadSessions()
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  if (loading && !settings) return <LoadingBlock label="正在读取设置…" />
  if (error) return <ErrorBlock message={error} onRetry={reload} />

  return (
    <div>
      <PageHeader
        title="设置"
        description="店铺信息、默认费用与数据备份；所有数据都保存在本机"
        actions={<Button onClick={save} loading={saving}><Save size={15} /> 保存设置</Button>}
      />

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-3 xl:gap-3">
        <div className="space-y-4 xl:col-span-2">
          <section className="card p-4 sm:p-4">
            <div className="mb-4 flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-md bg-brand-50 text-brand-600"><Store size={16} /></span>
              <div>
                <h2 className="text-sm font-semibold text-ink">店铺信息</h2>
                <p className="text-[11px] text-ink-3">会显示在打印的验收单抬头</p>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="店铺 / 工作室名称" className="sm:col-span-2"><Input value={form.shop_name} onChange={(e) => setForm({ ...form, shop_name: e.target.value })} /></Field>
              <Field label="联系电话"><Input value={form.shop_phone} onChange={(e) => setForm({ ...form, shop_phone: e.target.value })} /></Field>
              <Field label="所在城市 / 地址"><Input value={form.shop_address} onChange={(e) => setForm({ ...form, shop_address: e.target.value })} /></Field>
            </div>
            <div className="mt-4 flex flex-wrap items-center gap-3 rounded-md border border-dashed border-line bg-surface/60 p-3">
              <span className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-md border border-line bg-white">
                {form.shop_logo ? (
                  <img src={`/uploads/${form.shop_logo}`} alt="店铺 Logo" loading="lazy" decoding="async" className="h-full w-full object-contain" />
                ) : (
                  <ImageIcon size={20} className="text-[#c8d5dd]" />
                )}
              </span>
              <div className="min-w-0 flex-1">
                <p className="text-xs font-medium text-ink-2">店铺 Logo</p>
                <p className="mt-0.5 text-[10px] text-ink-3">JPG / PNG / WebP，最大 2MB，会打印在报价单和验收单抬头</p>
              </div>
              <input
                ref={logoInput}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                className="hidden"
                onChange={(e) => { const file = e.target.files?.[0]; if (file) void uploadLogo(file) }}
              />
              <Button type="button" variant="secondary" size="sm" loading={logoBusy} onClick={() => logoInput.current?.click()}>
                <Upload size={13} /> {form.shop_logo ? '更换 Logo' : '上传 Logo'}
              </Button>
              {form.shop_logo && (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      await api.settings.update({ shop_logo: '' })
                      setForm((prev) => ({ ...prev, shop_logo: '' }))
                      toast('已移除 Logo')
                      reload()
                    } catch (err) { toast(errorMessage(err), 'error') }
                  }}
                  className="text-[11px] text-ink-3 hover:text-rose-500"
                >
                  移除
                </button>
              )}
            </div>
          </section>

          <section className="card p-4 sm:p-4">
            <div className="mb-4 flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-md bg-sky-50 text-sky-600"><ImageIcon size={16} /></span>
              <div>
                <h2 className="text-sm font-semibold text-ink">报价单样式</h2>
                <p className="text-[11px] text-ink-3">PDF 报价单的版式与附注</p>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              {([
                ['classic', '经典', '店铺抬头、配件与费用明细'],
                ['minimal', '简约', '精简版式，突出总价与说明'],
                ['detailed', '详细', '包含收款记录与完整说明'],
              ] as const).map(([value, label, desc]) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setForm({ ...form, quote_template: value })}
                  className={`rounded-md border p-3 text-left transition ${form.quote_template === value ? 'border-brand-300 bg-brand-50/50 ring-2 ring-brand-100' : 'border-line bg-white hover:border-[#c8d5dd]'}`}
                >
                  <span className="flex items-center justify-between text-[13px] font-semibold text-ink">
                    {label}
                    <span className={`h-3.5 w-3.5 rounded-full border ${form.quote_template === value ? 'border-brand-500 bg-brand-500' : 'border-[#c8d5dd]'}`} />
                  </span>
                  <span className="mt-1 block text-[11px] leading-relaxed text-ink-3">{desc}</span>
                </button>
              ))}
            </div>
            <Field label="报价单附注（可选）" className="mt-3" hint="例如质保说明、付款方式、联系人等，会打印在 PDF 底部">
              <textarea
                value={form.quote_note}
                onChange={(e) => setForm({ ...form, quote_note: e.target.value })}
                rows={3}
                maxLength={2000}
                className="w-full rounded-md border border-line bg-white px-3 py-2 text-xs text-ink-2 outline-none transition focus:border-brand-300 focus:ring-2 focus:ring-brand-100"
                placeholder="例如：整机质保 12 个月，非人为损坏免费上门检测；余款请在验收当日结清。"
              />
            </Field>
          </section>

          <section className="card p-4 sm:p-4">
            <div className="mb-4 flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-md bg-emerald-50 text-emerald-600"><WalletIcon /></span>
              <div>
                <h2 className="text-sm font-semibold text-ink">默认费用</h2>
                <p className="text-[11px] text-ink-3">有服务项目时以价目表为准；这里作为没有匹配项目时的兜底</p>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <Field label="默认服务费（兜底）"><Input value={form.labor} onChange={(e) => setForm({ ...form, labor: e.target.value })} inputMode="decimal" className="text-right tabular" /></Field>
              <Field label="默认上门费（元）"><Input value={form.travel} onChange={(e) => setForm({ ...form, travel: e.target.value })} inputMode="decimal" className="text-right tabular" /></Field>
              <Field label="默认质保（月）"><Input type="number" min={0} max={240} value={form.warranty} onChange={(e) => setForm({ ...form, warranty: e.target.value })} /></Field>
            </div>
          </section>

          <section className="card p-4 sm:p-4">
            <div className="mb-4 flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-md bg-violet-50 text-violet-600"><LayoutDashboard size={16} /></span>
              <div>
                <h2 className="text-sm font-semibold text-ink">使用模式</h2>
                <p className="text-[11px] text-ink-3">只做上门服务时，隐藏配件、价格、配置和员工模块</p>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <button type="button" onClick={() => setForm({ ...form, ui_mode: 'full' })} className={`rounded-md border p-3 text-left transition ${form.ui_mode === 'full' ? 'border-brand-300 bg-brand-50/50 ring-2 ring-brand-100' : 'border-line bg-white hover:border-[#c8d5dd]'}`}>
                <span className="flex items-center justify-between text-[13px] font-semibold text-ink">完整模式<span className={`h-3.5 w-3.5 rounded-full border ${form.ui_mode === 'full' ? 'border-brand-500 bg-brand-500' : 'border-[#c8d5dd]'}`} /></span>
                <span className="mt-1 block text-[11px] leading-relaxed text-ink-3">保留配件库、价格表、常用配置、员工等全部功能。</span>
              </button>
              <button type="button" onClick={() => setForm({ ...form, ui_mode: 'service' })} className={`rounded-md border p-3 text-left transition ${form.ui_mode === 'service' ? 'border-brand-300 bg-brand-50/50 ring-2 ring-brand-100' : 'border-line bg-white hover:border-[#c8d5dd]'}`}>
                <span className="flex items-center justify-between text-[13px] font-semibold text-ink">纯上门服务<span className={`h-3.5 w-3.5 rounded-full border ${form.ui_mode === 'service' ? 'border-brand-500 bg-brand-500' : 'border-[#c8d5dd]'}`} /></span>
                <span className="mt-1 block text-[11px] leading-relaxed text-ink-3">只保留工作台、工单、客户、服务项目和设置，界面更清爽。</span>
              </button>
            </div>
            <p className="mt-2 text-[10px] text-ink-3">保存后立即生效；隐藏的页面仍可通过直接链接访问，不会删除数据。</p>
          </section>

          <section className="card p-4 sm:p-4">
            <div className="mb-4 flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-md bg-brand-50 text-brand-600"><MapPin size={16} /></span>
              <div>
                <h2 className="text-sm font-semibold text-ink">地图服务</h2>
                <p className="text-[11px] text-ink-3">仅支持腾讯 / 高德 / 百度 / 天地图，系统不内嵌任何 Key</p>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="地图服务商" hint={MAP_PROVIDERS.find((p) => p.key === form.map_provider)?.hint}>
                <Select value={form.map_provider} onChange={(e) => setForm({ ...form, map_provider: e.target.value as Settings['map_provider'] })}>
                  {MAP_PROVIDERS.map((p) => <option key={p.key} value={p.key}>{p.label}</option>)}
                </Select>
              </Field>
              <Field label="自备 Key / AK / Token" hint="留空时仅使用外部地图搜索与路线规划链接，不启用页内选点">
                <Input value={form.map_key} onChange={(e) => setForm({ ...form, map_key: e.target.value })} placeholder="由对应地图开放平台自行申请" />
              </Field>
            </div>
          </section>

          <section className="card p-4 sm:p-4">
            <div className="mb-4 flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-md bg-brand-50 text-brand-600"><ShieldCheck size={16} /></span>
              <div>
                <h2 className="text-sm font-semibold text-ink">发票查验服务</h2>
                <p className="text-[11px] text-ink-3">可对接自建或第三方发票查验 API，凭证仅保存在本机；留空时仅做本地一致性校验</p>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="查验接口地址" className="sm:col-span-2" hint="POST JSON：invoice_no / amount_cents / tax_cents / issued_at / supplier / invoice_type；返回 { valid, message }">
                <Input value={form.invoice_verify_url} onChange={(e) => setForm({ ...form, invoice_verify_url: e.target.value })} placeholder="https://…" />
              </Field>
              <Field label="Bearer Token（可选）" className="sm:col-span-2">
                <Input type="password" value={form.invoice_verify_token} onChange={(e) => setForm({ ...form, invoice_verify_token: e.target.value })} />
              </Field>
            </div>
          </section>

          <section className="card p-4 sm:p-4">
            <div className="mb-4 flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-md bg-[#7b6cf6]/12 text-[#6354e3]"><Send size={16} /></span>
              <div>
                <h2 className="text-sm font-semibold text-ink">消息推送</h2>
                <p className="text-[11px] text-ink-3">企业微信群机器人 / 微信公众号模板消息 / 自定义 Webhook，凭证仅保存在本机</p>
              </div>
            </div>
            <label className="flex items-start gap-2.5 rounded-md bg-surface px-3.5 py-3 text-xs text-ink-2">
              <input type="checkbox" checked={notifyForm.enabled} onChange={(e) => setNotifyForm({ ...notifyForm, enabled: e.target.checked })} className="mt-0.5 h-3.5 w-3.5 rounded-md accent-brand-600" />
              <span>启用消息推送<span className="mt-0.5 block text-[10px] text-ink-3">推送失败只写日志，不影响开单与收款</span></span>
            </label>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="企业微信群机器人 Webhook" className="sm:col-span-2">
                <Input value={notifyForm.wecom_webhook} onChange={(e) => setNotifyForm({ ...notifyForm, wecom_webhook: e.target.value })} placeholder="https://qyapi.weixin.qq.com/cgi-bin/webhook/send?key=…" />
              </Field>
              <Field label="自定义 Webhook（Server酱 / 钉钉 / Bark 等）" className="sm:col-span-2">
                <Input value={notifyForm.custom_webhook} onChange={(e) => setNotifyForm({ ...notifyForm, custom_webhook: e.target.value })} placeholder="https://…" />
              </Field>
              <Field label="公众号 AppID" hint="需已认证服务号并开通模板消息">
                <Input value={notifyForm.mp_app_id} onChange={(e) => setNotifyForm({ ...notifyForm, mp_app_id: e.target.value })} />
              </Field>
              <Field label="公众号 AppSecret">
                <Input type="password" value={notifyForm.mp_app_secret} onChange={(e) => setNotifyForm({ ...notifyForm, mp_app_secret: e.target.value })} />
              </Field>
              <Field label="模板 ID">
                <Input value={notifyForm.mp_template_id} onChange={(e) => setNotifyForm({ ...notifyForm, mp_template_id: e.target.value })} />
              </Field>
              <Field label="接收 OpenID（多个用逗号分隔）">
                <Input value={notifyForm.mp_openids} onChange={(e) => setNotifyForm({ ...notifyForm, mp_openids: e.target.value })} placeholder="oXXXX, oYYYY" />
              </Field>
            </div>
            <div className="mt-3 border-t border-line-2 pt-3">
              <p className="label-base">触发事件</p>
              <div className="mt-1.5 flex flex-wrap gap-3 text-xs text-ink-2">
                {([
                  ['created', '新建工单'], ['appointment', '预约提醒'],
                  ['completed', '验收完成'], ['payment', '收款登记'],
                  ['reminder', '定时预约提醒'],
                ] as const).map(([key, label]) => (
                  <label key={key} className="inline-flex items-center gap-1.5">
                    <input
                      type="checkbox"
                      checked={notifyForm.events[key]}
                      onChange={(e) => setNotifyForm({ ...notifyForm, events: { ...notifyForm.events, [key]: e.target.checked } })}
                      className="h-3.5 w-3.5 rounded-md accent-brand-600"
                    />
                    {label}
                  </label>
                ))}
              </div>
            </div>
            {notifyForm.events.reminder && (
              <div className="mt-3 flex flex-wrap items-center gap-2 rounded-md bg-surface px-3.5 py-2.5 text-[11px] text-ink-2">
                <span className="font-medium text-ink">定时预约提醒</span>
                <span className="text-ink-3">每 5 分钟扫描一次，提前</span>
                <input
                  type="number"
                  min={5}
                  max={1440}
                  value={notifyForm.reminder_lead_minutes}
                  onChange={(e) => setNotifyForm({ ...notifyForm, reminder_lead_minutes: Number(e.target.value) || 60 })}
                  className="input-base w-20 px-2 py-1 text-center tabular"
                />
                <span className="text-ink-3">分钟推送即将上门的预约（同一预约只提醒一次，修改时间后重新提醒）</span>
                <Button
                  size="sm"
                  variant="secondary"
                  loading={reminderRunning}
                  onClick={async () => {
                    setReminderRunning(true)
                    try {
                      const r = await api.notify.runReminders()
                      toast(`扫描 ${r.scanned} 条待提醒预约，本次发送 ${r.sent} 条`)
                      reloadPushLogs()
                    } catch (err) { toast(errorMessage(err), 'error') } finally { setReminderRunning(false) }
                  }}
                >
                  立即检查
                </Button>
              </div>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-2">
              <Button size="sm" onClick={() => void saveNotify()} loading={notifySaving}>保存推送设置</Button>
              <Button size="sm" variant="secondary" onClick={() => void testNotify()} loading={notifyTesting}><Send size={13} /> 发送测试消息</Button>
            </div>
            {pushLogs && pushLogs.length > 0 && (
              <div className="mt-3 border-t border-line-2 pt-3">
                <div className="flex items-center justify-between">
                  <p className="text-[11.5px] font-semibold text-ink">最近推送记录</p>
                  <button type="button" onClick={reloadPushLogs} className="text-[11px] text-brand-600 hover:text-brand-700">刷新</button>
                </div>
                <div className="mt-1.5 space-y-1">
                  {pushLogs.slice(0, 6).map((log) => (
                    <div key={log.id} className="flex flex-wrap items-center gap-2 rounded-md bg-surface px-2.5 py-1.5 text-[10.5px]">
                      <span className={log.status === 'ok' ? 'text-emerald-600' : 'text-rose-600'}>{log.status === 'ok' ? '成功' : '失败'}</span>
                      <span className="font-medium text-ink-2">{log.channel}</span>
                      <span className="text-ink-3">{log.title}</span>
                      <span className="ml-auto text-ink-3 tabular">{log.created_at.replace('T', ' ').slice(0, 16)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>

          <section className="card p-4 sm:p-4">
            <div className="mb-4 flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-md bg-rose-50 text-rose-600"><Bell size={16} /></span>
              <div>
                <h2 className="text-sm font-semibold text-ink">桌面提醒</h2>
                <p className="text-[11px] text-ink-3">打开页面时，对临近上门、逾期未完成、待收款和回访到期主动弹出系统通知</p>
              </div>
            </div>
            <label className="flex items-start gap-2.5 rounded-md bg-surface px-3.5 py-3 text-xs text-ink-2">
              <input
                type="checkbox"
                checked={form.desktop_notify_enabled}
                onChange={async (e) => {
                  const checked = e.target.checked
                  setForm({ ...form, desktop_notify_enabled: checked })
                  if (!checked) return
                  if (!('Notification' in window)) {
                    toast('当前浏览器不支持系统通知', 'error')
                    setForm({ ...form, desktop_notify_enabled: false })
                    return
                  }
                  const permission = Notification.permission === 'granted' ? 'granted' : await Notification.requestPermission()
                  if (permission !== 'granted') {
                    toast('浏览器未授权通知，请在地址栏站点设置中允许通知', 'error')
                    setForm({ ...form, desktop_notify_enabled: false })
                  }
                }}
                className="mt-0.5 h-3.5 w-3.5 rounded-md accent-brand-600"
              />
              <span>
                启用桌面通知
                <span className="mt-0.5 block text-[10px] text-ink-3">需要浏览器授权；同一提醒只弹一次，可在系统通知中心查看历史</span>
              </span>
            </label>
          </section>

          <section className="card p-4 sm:p-4">
            <div className="mb-4 flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-md bg-amber-50 text-amber-600"><HardDrive size={16} /></span>
              <div>
                <h2 className="text-sm font-semibold text-ink">完整备份</h2>
                <p className="text-[11px] text-ink-3">数据库 + 现场照片/视频打包成 zip，支持每日自动备份</p>
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
              <a href="/api/backup" className="flex items-center gap-3 rounded-md border border-line bg-white px-4 py-3 transition hover:border-brand-200 hover:bg-brand-50/30">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-brand-50 text-brand-600"><Database size={16} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-ink">下载完整备份</span>
                  <span className="block text-[10px] text-ink-3">.zip 含数据库与媒体</span>
                </span>
                <Download size={15} className="text-ink-3" />
              </a>
              <button type="button" onClick={runBackup} disabled={backingUp} className="flex items-center gap-3 rounded-md border border-line bg-white px-4 py-3 text-left transition hover:border-brand-200 hover:bg-brand-50/30 disabled:opacity-60">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-amber-50 text-amber-600"><RefreshCw size={16} className={backingUp ? 'animate-spin' : ''} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-ink">{backingUp ? '正在备份…' : '立即备份到本机'}</span>
                  <span className="block text-[10px] text-ink-3">保存到 backups/auto</span>
                </span>
              </button>
              <a href="/api/export" className="flex items-center gap-3 rounded-md border border-line bg-white px-4 py-3 transition hover:border-brand-200 hover:bg-brand-50/30">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-[#e7edf1] text-ink-2"><FileJson size={16} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-ink">导出 JSON</span>
                  <span className="block text-[10px] text-ink-3">适合分析/迁移</span>
                </span>
                <Download size={15} className="text-ink-3" />
              </a>
              <input
                ref={importInput}
                type="file"
                accept="application/json,.json"
                className="hidden"
                onChange={(e) => { const file = e.target.files?.[0]; if (file) void importJson(file) }}
              />
              <button type="button" onClick={() => importInput.current?.click()} disabled={importing} className="flex items-center gap-3 rounded-md border border-line bg-white px-4 py-3 text-left transition hover:border-rose-200 hover:bg-rose-50/30 disabled:opacity-60">
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-rose-50 text-rose-500"><FileUp size={16} /></span>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-ink">{importing ? '正在导入…' : '导入 JSON'}</span>
                  <span className="block text-[10px] text-ink-3">从导出文件恢复（会覆盖当前数据）</span>
                </span>
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 rounded-md bg-surface px-3.5 py-3 sm:grid-cols-2">
              <label className="flex items-start gap-2 text-[11px] text-ink-2">
                <input type="checkbox" checked={form.auto_backup_enabled} onChange={(e) => setForm({ ...form, auto_backup_enabled: e.target.checked })} className="mt-0.5 h-3.5 w-3.5 rounded-md accent-brand-600" />
                <span>每天自动备份一次<div className="mt-0.5 text-[10px] text-ink-3">启动后检查，满 24 小时执行；保留最近 {form.auto_backup_retention} 份</div></span>
              </label>
              <div className="flex items-center gap-2 text-[11px] text-ink-3">
                <span className="shrink-0">保留份数</span>
                <Input type="number" min={1} max={60} value={form.auto_backup_retention} onChange={(e) => setForm({ ...form, auto_backup_retention: e.target.value })} className="h-8 w-20 py-0 text-xs" />
                <span className="ml-auto text-right text-[10px] text-ink-3">上次备份：{settings?.last_auto_backup_at ? settings.last_auto_backup_at.replace('T', ' ').slice(0, 16) : '尚未备份'}</span>
              </div>
            </div>

            <div className="mt-3 rounded-md bg-surface px-3.5 py-3 text-[11px] leading-relaxed text-ink-3">
              <p><span className="font-medium text-ink-2">恢复方式：</span>停止服务，执行 <code className="rounded-md bg-white px-1 py-0.5 text-ink-2">pnpm restore 备份.zip --yes</code>，再启动即可；系统会先自动备份当前数据。</p>
              {info && <p className="mt-1 break-all text-ink-3">数据目录：{info.data_dir} · 备份目录：{info.backup_dir}</p>}
            </div>
          </section>

          {auth?.account?.is_admin && (
            <section className="card p-4 sm:p-4">
              <div className="mb-4 flex items-center gap-2">
                <span className="flex h-8 w-8 items-center justify-center rounded-md bg-blue-50 text-blue-600"><Users size={16} /></span>
                <div>
                  <h2 className="text-sm font-semibold text-ink">账户管理</h2>
                  <p className="text-[11px] text-ink-3">每个账户独立客户、工单、照片和备份，互不可见</p>
                </div>
              </div>

              <div className="space-y-1.5">
                {accounts?.map((account) => (
                  <div key={account.id} className="flex flex-wrap items-center gap-2.5 rounded-md border border-line-2 px-3 py-2.5">
                    <UserAvatar name={account.nickname || account.username} src={api.accounts.avatarUrl(account)} size="xs" className="bg-[#e7edf1] text-ink-2 ring-0" />
                    <span className="min-w-0 flex-1 text-xs font-medium text-ink-2">
                      {account.nickname || account.username}
                      {account.nickname && <span className="ml-1.5 text-[10px] font-normal text-ink-3">@{account.username}</span>}
                      {account.role === 'engineer' && (
                        <span className="ml-1.5 text-[10px] font-normal text-ink-3">
                          员工{account.staff_name ? ` · ${account.staff_name}` : ''}
                        </span>
                      )}
                    </span>
                    {account.is_admin === 1 && <span className="rounded-md bg-brand-50 px-1.5 py-0.5 text-[9px] text-brand-600">主账户</span>}
                    {account.role === 'engineer' && <span className="rounded-md bg-amber-50 px-1.5 py-0.5 text-[9px] text-amber-600">仅限指派工单</span>}
                    <span className={`rounded-full px-2 py-0.5 text-[9px] ${account.status === 'active' ? 'bg-emerald-50 text-emerald-600' : 'bg-[#e7edf1] text-ink-3'}`}>{account.status === 'active' ? '启用' : '停用'}</span>
                    <button type="button" onClick={async () => {
                      const password = window.prompt(`重置「${account.nickname || account.username}」的密码（至少 6 位）`)
                      if (!password) return
                      try {
                        await api.accounts.resetPassword(account.id, password)
                        toast('密码已重置，该账户需要重新登录')
                      } catch (err) {
                        toast(errorMessage(err), 'error')
                      }
                    }} className="text-[10px] text-ink-3 hover:text-brand-600">改密</button>
                    <button type="button" onClick={() => openEditAccount(account)} className="text-[10px] text-ink-3 hover:text-brand-600">编辑资料</button>
                    {account.id !== auth.account?.id && (
                      <>
                        <button type="button" onClick={() => toggleAccount(account)} className="text-[10px] text-ink-3 hover:text-rose-500">{account.status === 'active' ? '停用' : '启用'}</button>
                        {account.is_admin === 0 && <button type="button" onClick={() => removeAccount(account)} className="text-[10px] text-[#c8d5dd] hover:text-rose-600">删除</button>}
                      </>
                    )}
                  </div>
                ))}
              </div>

              <div className="mt-4 space-y-2 border-t border-line-2 pt-4">
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  <Field label="新账户用户名"><Input value={newUsername} onChange={(e) => setNewUsername(e.target.value)} placeholder="例如：xiaoli" /></Field>
                  <Field label="显示昵称（选填）"><Input value={newNickname} onChange={(e) => setNewNickname(e.target.value)} maxLength={24} placeholder="例如：小李" /></Field>
                  <Field label="初始密码"><Input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="至少 6 位" /></Field>
                </div>
                <div className="flex flex-wrap items-end gap-2">
                  <Field label="账户类型" className="min-w-[140px] flex-1">
                    <Select value={newRole} onChange={(e) => setNewRole(e.target.value as AccountRole)} className="h-10 py-0 text-xs">
                      <option value="owner">独立主账户</option>
                      <option value="engineer">员工账户</option>
                    </Select>
                  </Field>
                  {newRole === 'engineer' && (
                    <Field label="绑定员工" className="min-w-[140px] flex-1">
                      <Select value={newStaffId} onChange={(e) => setNewStaffId(Number(e.target.value))} className="h-10 py-0 text-xs">
                        <option value={0}>请选择</option>
                        {staffList?.filter((s) => s.status === 'active').map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
                      </Select>
                    </Field>
                  )}
                  <Button onClick={addAccount} loading={accountSaving} className="w-full sm:w-auto"><UserPlus size={14} /> 创建账户</Button>
                </div>
              </div>
              <p className="mt-2 text-[10px] leading-relaxed text-ink-3">
                独立主账户从空库开始，数据互不可见；员工账户共享本店铺数据，只能查看和操作指派给自己的工单，不能进入设置、员工、采购和回收站。
              </p>
            </section>
          )}

          <section className="card p-4 sm:p-4">
            <div className="mb-3 flex items-center gap-2">
              <span className="flex h-8 w-8 items-center justify-center rounded-md bg-violet-50 text-violet-600"><ShieldCheck size={16} /></span>
              <div>
                <h2 className="text-sm font-semibold text-ink">隐私与安全</h2>
                <p className="text-[11px] text-ink-3">客户地址与现场照片只存在本机</p>
              </div>
            </div>
            <p className="text-xs leading-relaxed text-ink-3">
              系统默认仅监听 <code className="rounded-md bg-[#e7edf1] px-1 py-0.5">127.0.0.1</code>，局域网内其他设备无法访问。
              如果需要在手机上使用，可将启动参数 <code className="rounded-md bg-[#e7edf1] px-1 py-0.5">HOST</code> 设为
              <code className="rounded-md bg-[#e7edf1] px-1 py-0.5">0.0.0.0</code>，并使用账户登录。
            </p>
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface px-3.5 py-3">
              <p className="text-[11px] text-ink-3">
                当前登录：{auth?.account ? `${auth.account.nickname || auth.account.username}（@${auth.account.username}）` : '未登录'}。可在右上角头像菜单中修改昵称与密码。
              </p>
              <button type="button" onClick={async () => { await api.auth.logout(); window.location.reload() }} className="rounded-md border border-line bg-white px-2.5 py-1 text-[11px] text-ink-2 hover:bg-[#e7edf1]">退出登录</button>
            </div>
            <div className="mt-4 border-t border-line pt-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Monitor size={15} className="text-brand-600" />
                  <h3 className="text-[13px] font-semibold text-ink">登录设备</h3>
                  <span className="rounded-md bg-surface px-1.5 py-0.5 text-[10.5px] text-ink-3 tabular">{sessions?.length ?? 0} 台在线</span>
                </div>
                {sessions && sessions.filter((s) => !s.current).length > 0 && (
                  <Button size="sm" variant="secondary" onClick={() => void revokeOthers()}>退出其他设备</Button>
                )}
              </div>
              <div className="mt-2 space-y-1.5">
                {sessions?.map((device) => (
                  <div key={device.id} className="flex flex-wrap items-center gap-2 rounded-md border border-line bg-surface px-3 py-2 text-[11.5px]">
                    <Monitor size={13} className="shrink-0 text-ink-3" />
                    <span className="font-medium text-ink">{device.label}</span>
                    {device.current && <span className="rounded-md bg-brand-50 px-1.5 py-0.5 text-[10px] font-semibold text-brand-700">当前设备</span>}
                    <span className="text-ink-3 tabular">{device.ip}</span>
                    <span className="ml-auto text-[10.5px] text-ink-3 tabular">最近活动 {fmtShortDateTime(device.last_seen_at)}</span>
                    {!device.current && (
                      <button type="button" onClick={() => void revokeDevice(device)} className="rounded-md px-1.5 py-0.5 text-[11px] text-rose-600 hover:bg-rose-50">退出</button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          </section>
        </div>

        <aside className="space-y-4">
          <section className="card p-4 sm:p-4">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-ink">数据概览</h2>
              <button type="button" onClick={() => { reloadInfo(); reload() }} className="rounded-md p-1.5 text-[#c8d5dd] hover:bg-[#e7edf1] hover:text-ink-2" aria-label="刷新"><RefreshCw size={14} className={infoLoading ? 'animate-spin' : ''} /></button>
            </div>
            {infoLoading && !info ? <LoadingBlock label="读取中…" className="py-6" /> : info ? (
              <>
                <div className="mt-3 grid grid-cols-2 gap-2">
                  {[
                    ['客户', info.counts.customers], ['工单', info.counts.orders], ['配件', info.counts.parts], ['模板', info.counts.templates],
                    ['服务', info.counts.services], ['员工', info.counts.staff], ['媒体', info.counts.media],
                  ].map(([label, value]) => (
                    <div key={label} className="rounded-md bg-surface px-3 py-2">
                      <p className="text-[10px] text-ink-3">{label}</p>
                      <p className="tabular mt-0.5 text-lg font-semibold text-ink">{value}</p>
                    </div>
                  ))}
                </div>
                <div className="mt-3 space-y-1.5 text-[11px] text-ink-3">
                  <p className="flex justify-between"><span>数据库大小</span><span className="tabular text-ink-2">{formatBytes(info.db_size)}</span></p>
                  <p className="flex justify-between"><span>媒体文件</span><span className="tabular text-ink-2">{formatBytes(info.uploads_size)}</span></p>
                  <p className="flex justify-between"><span>Node.js</span><span className="tabular text-ink-2">{info.node}</span></p>
                  <p className="flex justify-between"><span>版本</span><span className="tabular text-ink-2">v{info.version}</span></p>
                </div>
              </>
            ) : <p className="mt-3 text-xs text-ink-3">暂无数据</p>}
          </section>

          <section className="card p-4 sm:p-4">
            <div className="mb-3 flex items-center gap-2"><Info size={15} className="text-ink-3" /><h2 className="text-sm font-semibold text-ink">关于装机管家</h2></div>
            <p className="text-xs leading-relaxed text-ink-3">面向个人上门装机的轻量业务系统。客户、配件、价格、配置、工单、现场记录和收款，一个系统全部管好。</p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              {['React 19', 'TypeScript', 'Vite', 'Tailwind CSS 4', 'Node.js 22', 'SQLite'].map((tech) => (
                <span key={tech} className="rounded-full bg-[#e7edf1] px-2 py-0.5 text-[10px] text-ink-3">{tech}</span>
              ))}
            </div>
            <p className="mt-3 text-[10px] leading-relaxed text-ink-3">所有代码与数据均在本地，无需登录第三方服务。每个账户使用独立数据库、照片目录与备份。</p>
          </section>
        </aside>
      </div>

      <Modal
        open={Boolean(editingAccount)}
        onClose={() => setEditingAccount(null)}
        title="编辑账户资料"
        description="登录用户名与显示昵称相互独立；昵称留空时显示用户名"
        size="sm"
        footer={
          <>
            <Button variant="secondary" onClick={() => setEditingAccount(null)}>取消</Button>
            <Button onClick={saveEditAccount} loading={editSaving}>保存修改</Button>
          </>
        }
      >
        <div className="space-y-3">
          <Field label="登录用户名" hint={editingAccount?.id === auth?.account?.id ? '主账户不能修改自己的登录用户名' : undefined}>
            <Input
              value={editUsername}
              onChange={(e) => setEditUsername(e.target.value)}
              readOnly={editingAccount?.id === auth?.account?.id}
              className={editingAccount?.id === auth?.account?.id ? 'bg-surface text-ink-3' : ''}
            />
          </Field>
          <Field label="显示昵称" hint="最多 24 个字符，留空时界面显示用户名">
            <Input value={editNickname} onChange={(e) => setEditNickname(e.target.value)} maxLength={24} placeholder="例如：小李" />
          </Field>
        </div>
      </Modal>
    </div>
  )
}

function WalletIcon() {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
      <path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h14a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5" />
      <path d="M16 12h.01" />
    </svg>
  )
}
