import { useEffect, useRef, useState } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { ChevronDown, ImagePlus, KeyRound, LogOut, Settings, Trash2, UserCog, UserRound } from 'lucide-react'
import type { Account } from '../../shared/types'
import { api, errorMessage } from '../lib/api'
import { useFeedback } from '../lib/feedback'
import { Button, Field, Input, Modal } from './ui'
import UserAvatar from './UserAvatar'

type Props = {
  account: Account | null
  shopName: string
  variant?: 'full' | 'icon'
  onUpdated?: () => void
}

let menuSeq = 0

export default function AccountMenu({ account, shopName, variant = 'full', onUpdated }: Props) {
  const { toast } = useFeedback()
  const location = useLocation()
  const [menuId] = useState(() => ++menuSeq)
  const [open, setOpen] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [passwordOpen, setPasswordOpen] = useState(false)
  const [nickname, setNickname] = useState('')
  const [oldPassword, setOldPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [saving, setSaving] = useState(false)
  const wrapRef = useRef<HTMLDivElement>(null)
  const fileInput = useRef<HTMLInputElement>(null)

  const displayName = account?.nickname || account?.username || shopName || '我的工作室'
  const username = account?.username || ''
  const isEngineer = account?.role === 'engineer'
  const avatarUrl = api.auth.avatarUrl(account)

  useEffect(() => setOpen(false), [location.pathname])

  useEffect(() => {
    if (!open) return
    const onPointerDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false) }
    const onOtherOpen = (e: Event) => {
      if ((e as CustomEvent<number>).detail !== menuId) setOpen(false)
    }
    document.addEventListener('mousedown', onPointerDown)
    window.addEventListener('keydown', onKey)
    window.addEventListener('account-menu-open', onOtherOpen)
    return () => {
      document.removeEventListener('mousedown', onPointerDown)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('account-menu-open', onOtherOpen)
    }
  }, [open, menuId])

  const toggle = () => {
    setOpen((prev) => {
      if (!prev) window.dispatchEvent(new CustomEvent('account-menu-open', { detail: menuId }))
      return !prev
    })
  }

  const openProfile = () => {
    setNickname(account?.nickname ?? '')
    setOpen(false)
    setProfileOpen(true)
  }

  const openPassword = () => {
    setOldPassword('')
    setNewPassword('')
    setConfirmPassword('')
    setOpen(false)
    setPasswordOpen(true)
  }

  const saveProfile = async () => {
    setSaving(true)
    try {
      const result = await api.auth.updateProfile(nickname.trim())
      onUpdated?.()
      window.dispatchEvent(new CustomEvent('account-updated', { detail: result.account }))
      toast(result.account.nickname ? `昵称已更新为「${result.account.nickname}」` : '昵称已清空，将显示用户名')
      setProfileOpen(false)
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setSaving(false)
    }
  }

  const savePassword = async () => {
    if (!oldPassword) { toast('请输入当前密码', 'error'); return }
    if (newPassword.length < 6) { toast('新密码至少 6 位', 'error'); return }
    if (newPassword !== confirmPassword) { toast('两次输入的新密码不一致', 'error'); return }
    setSaving(true)
    try {
      await api.auth.changePassword(oldPassword, newPassword)
      toast('密码已修改，其他设备需要重新登录')
      setPasswordOpen(false)
      setOldPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setSaving(false)
    }
  }

  const uploadAvatar = async (file: File) => {
    if (file.size > 2 * 1024 * 1024) { toast('头像图片不能超过 2MB', 'error'); return }
    if (!['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.type)) {
      toast('仅支持 JPG / PNG / WebP / GIF 图片', 'error')
      return
    }
    setSaving(true)
    try {
      const result = await api.auth.uploadAvatar(file)
      onUpdated?.()
      window.dispatchEvent(new CustomEvent('account-updated', { detail: result.account }))
      toast('头像已更新，装机管家图标与桌面图标同步生效')
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setSaving(false)
      if (fileInput.current) fileInput.current.value = ''
    }
  }

  const removeAvatar = async () => {
    setSaving(true)
    try {
      const result = await api.auth.removeAvatar()
      onUpdated?.()
      window.dispatchEvent(new CustomEvent('account-updated', { detail: result.account }))
      toast('已移除头像，恢复默认图标')
    } catch (err) {
      toast(errorMessage(err), 'error')
    } finally {
      setSaving(false)
    }
  }

  const logout = async () => {
    setOpen(false)
    try {
      await api.auth.logout()
      window.location.reload()
    } catch (err) {
      toast(errorMessage(err), 'error')
    }
  }

  return (
    <div ref={wrapRef} className="relative">
      <input
        ref={fileInput}
        type="file"
        accept="image/jpeg,image/png,image/webp,image/gif"
        className="hidden"
        aria-label="选择头像图片"
        onChange={(e) => { const file = e.target.files?.[0]; if (file) void uploadAvatar(file) }}
      />
      <button
        type="button"
        onClick={toggle}
        aria-haspopup="menu"
        aria-expanded={open}
        aria-label="账户菜单"
        className={
          variant === 'full'
            ? 'hidden items-center gap-2 rounded-full border border-slate-200 bg-white py-1 pl-1 pr-2.5 transition hover:border-slate-300 hover:bg-slate-50 lg:flex'
            : 'flex h-9 w-9 items-center justify-center rounded-full border border-slate-200 bg-white transition hover:bg-slate-50 lg:hidden'
        }
      >
        <UserAvatar name={displayName} src={avatarUrl} size="xs" className="ring-0" />
        {variant === 'full' && (
          <>
            <span className="max-w-[110px] truncate text-xs font-medium text-slate-600">{displayName}</span>
            {isEngineer && <span className="rounded bg-amber-50 px-1.5 py-0.5 text-[9px] font-medium text-amber-600">员工</span>}
            <ChevronDown size={13} className={open ? 'rotate-180 text-slate-500 transition' : 'text-slate-400 transition'} />
          </>
        )}
      </button>

      {open && (
        <div role="menu" className="animate-fade absolute right-0 top-full z-50 mt-2 w-64 overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xl shadow-slate-900/10">
          <div className="flex items-center gap-3 border-b border-slate-100 px-4 py-3.5">
            <UserAvatar name={displayName} src={avatarUrl} size="md" className="ring-0" />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 truncate text-[13px] font-semibold text-slate-900">
                <span className="truncate">{displayName}</span>
                {isEngineer && <span className="shrink-0 rounded bg-amber-50 px-1.5 py-0.5 text-[9px] font-medium text-amber-600">员工</span>}
              </p>
              <p className="truncate text-[11px] text-slate-400">@{username || '未登录'}</p>
            </div>
          </div>

          <div className="p-1.5">
            <button
              type="button"
              role="menuitem"
              onClick={() => { setOpen(false); fileInput.current?.click() }}
              className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[13px] text-slate-700 transition hover:bg-slate-50"
            >
              <ImagePlus size={15} className="text-slate-400" /> 更换头像
            </button>
            <button type="button" role="menuitem" onClick={openProfile} className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[13px] text-slate-700 transition hover:bg-slate-50">
              <UserCog size={15} className="text-slate-400" /> 编辑昵称与资料
            </button>
            <button type="button" role="menuitem" onClick={openPassword} className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[13px] text-slate-700 transition hover:bg-slate-50">
              <KeyRound size={15} className="text-slate-400" /> 修改登录密码
            </button>
            {!isEngineer && (
              <Link to="/settings" role="menuitem" onClick={() => setOpen(false)} className="flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-[13px] text-slate-700 transition hover:bg-slate-50">
                <Settings size={15} className="text-slate-400" /> 账户与系统设置
              </Link>
            )}
          </div>

          <div className="border-t border-slate-100 p-1.5">
            <button type="button" role="menuitem" onClick={logout} className="flex w-full items-center gap-2.5 rounded-xl px-3 py-2.5 text-left text-[13px] font-medium text-rose-600 transition hover:bg-rose-50">
              <LogOut size={15} /> 退出登录
            </button>
          </div>
        </div>
      )}

      <Modal
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        title="编辑账户资料"
        description="昵称用于界面展示，与登录用户名相互独立"
        size="sm"
      >
        <div className="space-y-3">
          <div className="flex items-center gap-3 rounded-xl bg-slate-50 p-3">
            <UserAvatar name={displayName} src={avatarUrl} size="lg" className="ring-0" />
            <div className="min-w-0 flex-1">
              <p className="text-[13px] font-medium text-slate-800">账户头像</p>
              <p className="mt-0.5 text-[11px] leading-relaxed text-slate-400">同步用于装机管家图标、浏览器标签与桌面图标（JPG/PNG/WebP/GIF ≤2MB）</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" variant="secondary" loading={saving} onClick={() => fileInput.current?.click()}>
                  <ImagePlus size={13} /> {avatarUrl ? '更换图片' : '上传头像'}
                </Button>
                {avatarUrl && (
                  <Button size="sm" variant="ghost" loading={saving} onClick={removeAvatar}>
                    <Trash2 size={13} /> 移除
                  </Button>
                )}
              </div>
            </div>
          </div>
          <Field label="登录用户名" hint="用于登录，不能在这里修改；主账户可在「设置 → 账户管理」中改名">
            <Input value={username} readOnly className="bg-slate-50 text-slate-500" />
          </Field>
          <Field label="显示昵称" hint="留空时界面显示登录用户名，最多 24 个字符">
            <Input
              value={nickname}
              onChange={(e) => setNickname(e.target.value)}
              maxLength={24}
              placeholder="例如：小左、我的装机店"
              autoFocus
            />
          </Field>
        </div>
        footer={
          <>
            <Button variant="secondary" onClick={() => setProfileOpen(false)}>取消</Button>
            <Button onClick={saveProfile} loading={saving}><UserRound size={14} /> 保存昵称</Button>
          </>
        }
      </Modal>

      <Modal
        open={passwordOpen}
        onClose={() => setPasswordOpen(false)}
        title="修改登录密码"
        description="修改后其他设备需要重新登录，当前设备保持在线"
        size="sm"
      >
        <div className="space-y-3">
          <Field label="当前密码" required>
            <Input type="password" value={oldPassword} onChange={(e) => setOldPassword(e.target.value)} placeholder="输入当前密码" autoFocus />
          </Field>
          <Field label="新密码" required hint="至少 6 位">
            <Input type="password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder="至少 6 位" />
          </Field>
          <Field label="确认新密码" required>
            <Input type="password" value={confirmPassword} onChange={(e) => setConfirmPassword(e.target.value)} placeholder="再次输入新密码" />
          </Field>
        </div>
        footer={
          <>
            <Button variant="secondary" onClick={() => setPasswordOpen(false)}>取消</Button>
            <Button onClick={savePassword} loading={saving}><KeyRound size={14} /> 确认修改</Button>
          </>
        }
      </Modal>
    </div>
  )
}
