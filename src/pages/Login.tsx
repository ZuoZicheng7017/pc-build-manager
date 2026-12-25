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
    <div
      className="flex min-h-dvh items-center justify-center bg-cover bg-center px-4 py-10"
      style={{ backgroundImage: "linear-gradient(90deg, rgba(243,246,246,.52) 0%, rgba(243,246,246,.18) 52%, rgba(243,246,246,.04) 100%), url('/login-bg.jpg')" }}
    >
      <div className="w-full max-w-[420px]">
        <div className="card overflow-hidden rounded-[20px] shadow-[0_24px_70px_-24px_rgba(14,61,56,.30)]">
          <div className="border-b border-slate-100 bg-gradient-to-b from-brand-50/60 to-white px-7 pb-7 pt-9 text-center">
            {brand?.avatarUrl ? (
              <UserAvatar
                name={displayName}
                src={brand.avatarUrl}
                size="lg"
                className="mx-auto h-20 w-20 rounded-[20px] text-2xl ring-4 ring-white shadow-lg shadow-brand-900/10"
              />
            ) : (
              <span className="mx-auto flex h-20 w-20 items-center justify-center rounded-[20px] bg-gradient-to-br from-brand-400 via-brand-500 to-brand-700 text-white shadow-lg shadow-brand-700/25">
                <Cpu size={34} strokeWidth={1.9} />
              </span>
            )}
            <h1 className="mt-5 text-xl font-bold tracking-tight text-slate-900">
              {brand?.nickname || brand?.username ? `欢迎回来，${displayName}` : '装机管家'}
            </h1>
            <p className="mt-1.5 text-xs text-slate-500">
              {brand?.username ? `@${brand.username} · 登录以继续管理装机业务` : '客户地址和现场照片已加密保护'}
            </p>
          </div>
          <form onSubmit={submit} className="p-7">
            <div className="mb-4 flex items-center gap-2 text-sm font-bold text-slate-900">
              <LockKeyhole size={16} className="text-brand-600" /> 登录账户
            </div>
            <div className="relative mb-3">
              <UserRound size={16} className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <Input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="用户名，例如：xiaozuozhuangji"
                autoFocus
                className="h-11 pl-10"
              />
            </div>
            <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="密码" className="h-11" />
            {error && <p className="mt-2.5 text-xs font-medium text-rose-500">{error}</p>}
            <Button type="submit" loading={loading} size="lg" className="mt-5 w-full"><ShieldCheck size={16} /> 进入系统</Button>
            <p className="mt-4 text-center text-[11px] leading-relaxed text-slate-400">不同账户的数据、照片和备份完全独立</p>
          </form>
        </div>
        <p className="mt-5 text-center text-xs font-medium text-slate-600/80">装机管家 · PC Build Manager</p>
      </div>
    </div>
  )
}
