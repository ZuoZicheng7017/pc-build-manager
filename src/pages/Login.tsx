import { useEffect, useRef, useState } from 'react'
import { Cpu, LockKeyhole, ShieldCheck, UserRound } from 'lucide-react'
import { api, errorMessage } from '../lib/api'
import { Button, Input } from '../components/ui'
import UserAvatar from '../components/UserAvatar'
import { applyBrandIcon } from '../lib/branding'

type LoginBrand = { username: string; nickname: string; hasAvatar: boolean; avatarUrl: string }

export default function Login({ onSuccess }: { onSuccess: () => void }) {
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [brand, setBrand] = useState<LoginBrand | null>(null)
  const brandSeq = useRef(0)

  // 首次进入带入最近登录的用户名，头像由下面的防抖逻辑统一加载
  useEffect(() => {
    let alive = true
    api.auth.loginBrand().then((data) => {
      if (alive) setUsername((prev) => prev || data.username)
    }).catch(() => { /* 忽略，使用默认品牌图标 */ })
    return () => { alive = false }
  }, [])

  // 输入用户名时实时匹配对应账户的头像与昵称
  useEffect(() => {
    const seq = ++brandSeq.current
    const timer = setTimeout(() => {
      api.auth.loginBrand(username.trim()).then((data) => {
        if (seq !== brandSeq.current) return
        setBrand(data)
        const name = data.nickname || data.username || '装机管家'
        applyBrandIcon(data.avatarUrl, name)
      }).catch(() => {
        if (seq === brandSeq.current) setBrand({ username: '', nickname: '', hasAvatar: false, avatarUrl: '' })
      })
    }, 160)
    return () => clearTimeout(timer)
  }, [username])

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!username.trim() || !password) {
      setError('请输入用户名和密码')
      return
    }
    setLoading(true)
    setError('')
    try {
      await api.auth.login(username.trim(), password)
      onSuccess()
    } catch (err) {
      setError(errorMessage(err))
    } finally {
      setLoading(false)
    }
  }

  const displayName = brand?.nickname || brand?.username || '装机管家'

  return (
    <div className="relative flex min-h-dvh items-center justify-center bg-[#eef2f5] px-4 py-8">
      <div className="pointer-events-none absolute inset-0 bg-cover bg-center" style={{ backgroundImage: "url('/login-bg.jpg')" }} />
      <div className="pointer-events-none absolute inset-0 bg-[#eef1f6]/62" />
      <div className="relative w-full max-w-[380px]">
        <div className="overflow-hidden rounded-lg border border-[#e6ecf0] bg-white shadow-[0_6px_24px_rgba(18,24,36,0.08)]">
          <div className="h-[3px] bg-brand-600" />
          <div className="flex items-center gap-3 border-b border-[#eff3f6] px-5 py-4">
            {brand?.avatarUrl ? (
              <UserAvatar name={displayName} src={brand.avatarUrl} size="lg" className="h-11 w-11 rounded-md" />
            ) : (
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-md bg-brand-600 text-white">
                <Cpu size={20} strokeWidth={2} />
              </span>
            )}
            <div className="min-w-0">
              <h1 className="truncate text-[16px] font-semibold text-[#1f2a30]">
                {brand?.nickname || brand?.username ? displayName : '装机管家'}
              </h1>
              <p className="mt-0.5 truncate text-[11px] text-[#93a2ac]">
                {brand?.username ? `@${brand.username} · 登录以继续` : 'PC Build Manager · 本地数据独立'}
              </p>
            </div>
          </div>
          <form onSubmit={submit} className="p-4">
            <p className="mb-3 flex items-center gap-1.5 text-xs font-semibold text-[#1f2a30]">
              <LockKeyhole size={14} className="text-brand-600" /> 登录账户
            </p>
            <div className="relative mb-2.5">
              <UserRound size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[#93a2ac]" />
              <Input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="用户名，例如：xiaozuozhuangji"
                autoFocus
                className="pl-8"
              />
            </div>
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="密码" />
            {error && <p className="mt-2 text-[11px] font-medium text-rose-600">{error}</p>}
            <Button type="submit" loading={loading} size="lg" className="mt-4 w-full"><ShieldCheck size={14} /> 进入系统</Button>
            <p className="mt-3 text-center text-[11px] text-[#93a2ac]">不同账户的数据、照片和备份完全独立</p>
          </form>
        </div>
        <p className="mt-4 text-center text-[11px] text-[#93a2ac]">装机管家 · PC Build Manager</p>
      </div>
    </div>
  )
}
