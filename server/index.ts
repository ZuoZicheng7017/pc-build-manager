import http from 'node:http'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createReadStream } from 'node:fs'
import { db } from './db'
import { HttpError, Router, handleError, queryStr, readJson, sendJson, type Ctx } from './http'
import { addEventClient, emitDataChange, onlineClientCount, startEventHeartbeat } from './events'
import { registerOrderRoutes } from './routes/orders'
import { registerCustomerRoutes } from './routes/customers'
import { registerStaffRoutes } from './routes/staff'
import { registerPartRoutes } from './routes/parts'
import { registerTemplateRoutes } from './routes/templates'
import { registerDashboardRoutes } from './routes/dashboard'
import { registerSettingsRoutes } from './routes/settings'
import { registerServiceRoutes } from './routes/services'
import { registerReportRoutes } from './routes/reports'
import { registerPurchaseRoutes } from './routes/purchases'
import { registerInvoiceRoutes } from './routes/invoices'
import { registerNotifyRoutes } from './routes/notify'
import { startReminderLoop } from './notify'
import { startAutoBackupLoop } from './backup'
import {
  avatarFileFor, avatarUploadDir, changeOwnPassword, clearSessionCookie, createAccount, createSession, deleteAccount, deleteLoginAttempt,
  ensureOwnerAccount, getAccount, getAccountByUsername, getLastLoginAccount, getLoginAttempt, listAccounts, listSessions, logout, mediaAccountForPath,
  removeAccountAvatar, renameAccount, revokeOtherSessions, revokeSession, saveLoginAttempt, sessionAccount, sessionToken, sessionTokenOf, setAccountAvatar, setAccountNickname,
  setAccountPassword, setAccountStatus, setSessionCookie, sweepLoginAttempts, touchLastLogin,
  shareAccount, shareGrantsMedia, storageAccountId, tenantFor, verifyPassword,
} from './accounts'
import { runWithTenant } from './context'
import { resolveUpload, sniffMediaMime } from './helpers'
import { logDir, logLevel, logger, startLogRotation } from './logger'
import type { Account } from '../shared/types'

const PORT = Number(process.env.PORT || 8787)
const HOST = process.env.HOST || '127.0.0.1'
const startedAt = Date.now()
const distDir = path.join(process.cwd(), 'dist')

// 登录失败限流：同一来源 IP + 用户名，连续失败 8 次锁定 5 分钟（持久化，重启不清零）
const LOGIN_MAX_FAILURES = 8
const LOGIN_WINDOW_MS = 5 * 60 * 1000
const LOGIN_LOCK_MS = 5 * 60 * 1000
// 登录页品牌探测限流：防止通过用户名实时头像/昵称接口批量枚举账户
const BRAND_PROBE_MAX = 120
const BRAND_PROBE_WINDOW_MS = 60 * 1000

function loginKey(req: http.IncomingMessage, username: string): string {
  const ip = req.socket.remoteAddress || 'unknown'
  return `${ip}:${username.trim().toLowerCase()}`
}

function brandProbeAllowed(req: http.IncomingMessage, res: http.ServerResponse): boolean {
  const now = Date.now()
  sweepLoginAttempts(now)
  const key = `probe:${req.socket.remoteAddress || 'unknown'}`
  const attempt = getLoginAttempt(key)
  const active = attempt && attempt.resetAt > now
    ? attempt
    : { count: 0, resetAt: now + BRAND_PROBE_WINDOW_MS, lockedUntil: 0 }
  if (active.count >= BRAND_PROBE_MAX) {
    sendJson(res, { error: '请求过于频繁，请稍后再试' }, 429)
    return false
  }
  active.count += 1
  saveLoginAttempt(key, active)
  return true
}

const AVATAR_EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif',
}

function serveAccountAvatar(res: http.ServerResponse, account: Account | undefined): void {
  const file = account ? avatarFileFor(account) : undefined
  if (!account || !file) {
    sendJson(res, { error: '头像不存在' }, 404)
    return
  }
  res.writeHead(200, {
    'Content-Type': file.mime,
    'Cache-Control': 'private, max-age=3600',
    'X-Content-Type-Options': 'nosniff',
  })
  createReadStream(file.abs).pipe(res)
}

ensureOwnerAccount()
const router = new Router()
router.get('/api/health', (ctx) => {
  sendJson(ctx.res, { ok: true, version: '1.3.0', uptime: Math.floor((Date.now() - startedAt) / 1000), time: new Date().toISOString() })
})
router.get('/api/auth/status', (ctx) => {
  const account = sessionAccount(ctx.req)
  sendJson(ctx.res, { enabled: true, authenticated: Boolean(account), account: account ?? null })
})
router.post('/api/auth/login', async (ctx) => {
  const body = await readJson<{ username?: string; password?: string }>(ctx.req)
  const username = String(body.username ?? '')
  const now = Date.now()
  sweepLoginAttempts(now)
  const key = loginKey(ctx.req, username)
  const attempt = getLoginAttempt(key)
  if (attempt && attempt.lockedUntil > now) {
    const waitMin = Math.ceil((attempt.lockedUntil - now) / 60000)
    sendJson(ctx.res, { error: `登录失败次数过多，请 ${waitMin} 分钟后再试` }, 429)
    return
  }
  const account = verifyPassword(username, String(body.password ?? ''))
  if (!account) {
    const active = attempt && attempt.resetAt > now ? attempt : { count: 0, resetAt: now + LOGIN_WINDOW_MS, lockedUntil: 0 }
    active.count += 1
    if (active.count >= LOGIN_MAX_FAILURES) {
      active.lockedUntil = now + LOGIN_LOCK_MS
      active.resetAt = active.lockedUntil
    }
    saveLoginAttempt(key, active)
    sendJson(ctx.res, { error: '用户名或密码不正确' }, 401)
    return
  }
  deleteLoginAttempt(key)
  touchLastLogin(account.id)
  setSessionCookie(ctx.res, createSession(account.id, ctx.req))
  sendJson(ctx.res, { ok: true, account })
})
/** 登录页品牌信息：未输入用户名时展示最近登录账户，输入后按用户名展示对应头像与昵称 */
router.get('/api/auth/login-brand', (ctx) => {
  if (!brandProbeAllowed(ctx.req, ctx.res)) return
  const username = String(ctx.url.searchParams.get('username') ?? '').trim()
  const account = username ? getAccountByUsername(username) : getLastLoginAccount()
  const active = account?.status === 'active' ? account : undefined
  sendJson(ctx.res, {
    username: active?.username ?? '',
    nickname: active?.nickname ?? '',
    hasAvatar: Boolean(active?.avatar),
    avatarUrl: active?.avatar
      ? `/api/auth/login-avatar?u=${encodeURIComponent(active.username)}&v=${encodeURIComponent(active.avatar)}`
      : '',
  })
})
router.get('/api/auth/login-avatar', (ctx) => {
  if (!brandProbeAllowed(ctx.req, ctx.res)) return
  const username = String(ctx.url.searchParams.get('u') ?? '').trim()
  const account = username ? getAccountByUsername(username) : getLastLoginAccount()
  serveAccountAvatar(ctx.res, account?.status === 'active' ? account : undefined)
})
router.post('/api/auth/logout', (ctx) => {
  logout(ctx.req)
  clearSessionCookie(ctx.res)
  sendJson(ctx.res, { ok: true })
})
router.patch('/api/auth/profile', async (ctx) => {
  const current = sessionAccount(ctx.req)
  if (!current) { sendJson(ctx.res, { error: '请先登录' }, 401); return }
  const body = await readJson<{ nickname?: string }>(ctx.req)
  try {
    const account = setAccountNickname(current.id, body.nickname)
    sendJson(ctx.res, { ok: true, account })
  } catch (err) {
    sendJson(ctx.res, { error: err instanceof Error ? err.message : '修改失败' }, 422)
  }
})
router.patch('/api/auth/password', async (ctx) => {
  const current = sessionAccount(ctx.req)
  if (!current) { sendJson(ctx.res, { error: '请先登录' }, 401); return }
  const body = await readJson<{ old_password?: string; new_password?: string }>(ctx.req)
  try {
    changeOwnPassword(current.id, sessionToken(ctx.req), String(body.old_password ?? ''), String(body.new_password ?? ''))
    sendJson(ctx.res, { ok: true })
  } catch (err) {
    sendJson(ctx.res, { error: err instanceof Error ? err.message : '修改失败' }, 422)
  }
})
router.get('/api/auth/sessions', (ctx) => {
  const current = sessionAccount(ctx.req)
  if (!current) { sendJson(ctx.res, { error: '请先登录' }, 401); return }
  sendJson(ctx.res, listSessions(current.id, sessionTokenOf(ctx.req)))
})
router.post('/api/auth/sessions/revoke-others', (ctx) => {
  const current = sessionAccount(ctx.req)
  if (!current) { sendJson(ctx.res, { error: '请先登录' }, 401); return }
  const revoked = revokeOtherSessions(current.id, sessionTokenOf(ctx.req))
  sendJson(ctx.res, { ok: true, revoked })
})
router.post('/api/auth/sessions/:id/revoke', (ctx) => {
  const current = sessionAccount(ctx.req)
  if (!current) { sendJson(ctx.res, { error: '请先登录' }, 401); return }
  const ok = revokeSession(current.id, sessionTokenOf(ctx.req), ctx.params.id)
  if (!ok) { sendJson(ctx.res, { error: '设备会话不存在或为当前设备' }, 404); return }
  sendJson(ctx.res, { ok: true })
})
router.get('/api/auth/avatar', (ctx) => {
  serveAccountAvatar(ctx.res, sessionAccount(ctx.req))
})
router.post('/api/auth/avatar', async (ctx) => {
  const current = sessionAccount(ctx.req)
  if (!current) { sendJson(ctx.res, { error: '请先登录' }, 401); return }
  const mime = String(ctx.req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
  if (!AVATAR_EXT[mime]) throw new HttpError(415, '仅支持 JPG / PNG / WebP / GIF 图片')
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of ctx.req) {
    const buf = chunk as Buffer
    size += buf.length
    if (size > 2 * 1024 * 1024) throw new HttpError(413, '头像图片不能超过 2MB')
    chunks.push(buf)
  }
  if (!size) throw new HttpError(400, '没有收到图片内容')
  const buffer = Buffer.concat(chunks)
  const actual = sniffMediaMime(buffer)
  if (!actual || !AVATAR_EXT[actual]) throw new HttpError(415, '图片内容与声明的格式不符')
  const filename = `avatar-${Date.now()}-${crypto.randomBytes(3).toString('hex')}.${AVATAR_EXT[actual]}`
  fs.writeFileSync(path.join(avatarUploadDir(current.id), filename), buffer)
  sendJson(ctx.res, { ok: true, account: setAccountAvatar(current.id, filename) })
})
router.delete('/api/auth/avatar', (ctx) => {
  const current = sessionAccount(ctx.req)
  if (!current) { sendJson(ctx.res, { error: '请先登录' }, 401); return }
  sendJson(ctx.res, { ok: true, account: removeAccountAvatar(current.id) })
})
router.get('/api/accounts', (ctx) => {
  const account = sessionAccount(ctx.req)
  if (!account?.is_admin) { sendJson(ctx.res, { error: '只有主账户可以管理账户' }, 403); return }
  sendJson(ctx.res, listAccounts())
})
router.get('/api/accounts/:id/avatar', (ctx) => {
  const account = sessionAccount(ctx.req)
  if (!account?.is_admin) { sendJson(ctx.res, { error: '只有主账户可以查看其他账户头像' }, 403); return }
  serveAccountAvatar(ctx.res, getAccount(Number(ctx.params.id)))
})
router.post('/api/accounts', async (ctx) => {
  const current = sessionAccount(ctx.req)
  if (!current?.is_admin) { sendJson(ctx.res, { error: '只有主账户可以创建账户' }, 403); return }
  const body = await readJson<{ username?: string; nickname?: string; password?: string; role?: string; staff_id?: number }>(ctx.req)
  try {
    const role = body.role === 'engineer' ? 'engineer' : 'owner'
    const account = createAccount(String(body.username ?? ''), String(body.password ?? ''), role, Number(body.staff_id ?? 0), body.nickname)
    sendJson(ctx.res, account, 201)
  } catch (err) {
    sendJson(ctx.res, { error: err instanceof Error ? err.message : '创建失败' }, 422)
  }
})
router.patch('/api/accounts/:id', async (ctx) => {
  const current = sessionAccount(ctx.req)
  if (!current?.is_admin) { sendJson(ctx.res, { error: '只有主账户可以修改账户' }, 403); return }
  const body = await readJson<{ username?: string; nickname?: string }>(ctx.req)
  try {
    const id = Number(ctx.params.id)
    if (body.nickname !== undefined) {
      setAccountNickname(id, body.nickname)
      sendJson(ctx.res, body.username !== undefined ? renameAccount(id, String(body.username)) : getAccount(id))
      return
    }
    sendJson(ctx.res, renameAccount(id, String(body.username ?? '')))
  } catch (err) {
    sendJson(ctx.res, { error: err instanceof Error ? err.message : '修改失败' }, 422)
  }
})
router.delete('/api/accounts/:id', (ctx) => {
  const current = sessionAccount(ctx.req)
  if (!current?.is_admin) { sendJson(ctx.res, { error: '只有主账户可以删除账户' }, 403); return }
  if (Number(ctx.params.id) === current.id) { sendJson(ctx.res, { error: '不能删除自己' }, 422); return }
  try {
    deleteAccount(Number(ctx.params.id))
    sendJson(ctx.res, { ok: true })
  } catch (err) {
    sendJson(ctx.res, { error: err instanceof Error ? err.message : '删除失败' }, 422)
  }
})
router.patch('/api/accounts/:id/password', async (ctx) => {
  const current = sessionAccount(ctx.req)
  if (!current?.is_admin) { sendJson(ctx.res, { error: '只有主账户可以重置密码' }, 403); return }
  const body = await readJson<{ password?: string }>(ctx.req)
  try {
    setAccountPassword(Number(ctx.params.id), String(body.password ?? ''))
    sendJson(ctx.res, { ok: true })
  } catch (err) {
    sendJson(ctx.res, { error: err instanceof Error ? err.message : '重置失败' }, 422)
  }
})
router.patch('/api/accounts/:id/status', async (ctx) => {
  const current = sessionAccount(ctx.req)
  if (!current?.is_admin) { sendJson(ctx.res, { error: '只有主账户可以停用账户' }, 403); return }
  const body = await readJson<{ status?: string }>(ctx.req)
  if (body.status !== 'active' && body.status !== 'inactive') { sendJson(ctx.res, { error: '无效状态' }, 422); return }
  if (Number(ctx.params.id) === current.id) { sendJson(ctx.res, { error: '不能停用自己' }, 422); return }
  setAccountStatus(Number(ctx.params.id), body.status)
  sendJson(ctx.res, getAccount(Number(ctx.params.id)))
})
registerDashboardRoutes(router)
registerOrderRoutes(router)
registerCustomerRoutes(router)
registerStaffRoutes(router)
registerPartRoutes(router)
registerServiceRoutes(router)
registerReportRoutes(router)
registerPurchaseRoutes(router)
registerInvoiceRoutes(router)
registerNotifyRoutes(router)
registerTemplateRoutes(router)
registerSettingsRoutes(router)

router.get('/api/events', (ctx) => {
  const account = sessionAccount(ctx.req)
  if (!account) { sendJson(ctx.res, { error: '请先登录', authRequired: true }, 401); return }
  const ownerId = storageAccountId(account)
  const clientId = (queryStr(ctx.url, 'clientId') || String(ctx.req.headers['x-client-id'] || '')).slice(0, 64)
  ctx.res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  ctx.res.flushHeaders()
  const remove = addEventClient({ res: ctx.res, clientId, accountId: ownerId })
  ctx.res.write(`event: hello\ndata: ${JSON.stringify({ online: onlineClientCount(ownerId) })}\n\n`)
  ctx.req.on('close', remove)
})

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.mkv': 'video/x-matroska',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
}

function contentType(file: string): string {
  return MIME[path.extname(file).toLowerCase()] ?? 'application/octet-stream'
}

function serveFile(req: http.IncomingMessage, res: http.ServerResponse, file: string, cache: string, csp?: string): void {
  let stat: fs.Stats
  try {
    stat = fs.statSync(file)
  } catch {
    sendJson(res, { error: '文件不存在' }, 404)
    return
  }
  if (!stat.isFile()) {
    sendJson(res, { error: '文件不存在' }, 404)
    return
  }
  const headers: http.OutgoingHttpHeaders = {
    'Content-Type': contentType(file),
    'Accept-Ranges': 'bytes',
    'Cache-Control': cache,
    'Last-Modified': stat.mtime.toUTCString(),
    'X-Content-Type-Options': 'nosniff',
  }
  if (csp) headers['Content-Security-Policy'] = csp
  const range = req.headers.range
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
    if (!match) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` })
      res.end()
      return
    }
    let start = match[1] === '' ? NaN : Number(match[1])
    let end = match[2] === '' ? NaN : Number(match[2])
    if (Number.isNaN(start)) {
      const suffix = Number.isNaN(end) ? 0 : end
      start = Math.max(0, stat.size - suffix)
      end = stat.size - 1
    } else {
      if (Number.isNaN(end)) end = stat.size - 1
      end = Math.min(end, stat.size - 1)
    }
    if (start < 0 || start > end || start >= stat.size) {
      res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` })
      res.end()
      return
    }
    headers['Content-Range'] = `bytes ${start}-${end}/${stat.size}`
    headers['Content-Length'] = end - start + 1
    res.writeHead(206, headers)
    if (req.method === 'HEAD') { res.end(); return }
    createReadStream(file, { start, end }).pipe(res)
    return
  }
  headers['Content-Length'] = stat.size
  res.writeHead(200, headers)
  if (req.method === 'HEAD') { res.end(); return }
  createReadStream(file).pipe(res)
}

function serveUploads(req: http.IncomingMessage, res: http.ServerResponse, pathname: string, shared: boolean): void {
  const rel = decodeURIComponent(pathname.replace(/^\/uploads\/?/, ''))
  if (!rel) { sendJson(res, { error: '文件不存在' }, 404); return }
  let file: string
  try {
    file = resolveUpload(rel)
  } catch {
    sendJson(res, { error: '非法的文件路径' }, 400)
    return
  }
  // 媒体受登录态或分享 token 授权，禁止代理/公共缓存；分享链接撤销或次数用尽后立即失效
  res.setHeader('Vary', 'Cookie')
  serveFile(
    req, res, file,
    shared ? 'private, no-store' : 'private, max-age=3600',
    "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'",
  )
}

const APP_CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "media-src 'self' blob:",
  "connect-src 'self'",
  "font-src 'self' data:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'self'",
].join('; ')

function serveSpa(req: http.IncomingMessage, res: http.ServerResponse, pathname: string): void {
  if (!fs.existsSync(distDir)) {
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' })
    res.end(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>装机管家 API</title>
      <body style="font-family:system-ui;padding:40px;line-height:1.8">
      <h2>装机管家 API 已启动</h2>
      <p>开发模式请访问前端地址 <a href="http://localhost:5173">http://localhost:5173</a>。</p>
      <p>生产模式请先执行 <code>pnpm build</code>，再访问本地址。</p>
      <p>健康检查：<a href="/api/health">/api/health</a></p></body></html>`)
    return
  }
  const safePath = path.normalize(pathname).replace(/^(\.\.[/\\])+/, '')
  let file = path.join(distDir, safePath)
  if (!file.startsWith(distDir)) file = path.join(distDir, 'index.html')
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) {
    file = path.join(distDir, 'index.html')
  }
  const isHtml = file.endsWith('.html')
  // 只有带内容哈希的 /assets/* 可以长缓存；根目录图标、登录背景等无哈希文件短缓存，便于更新立即生效
  const isHashed = pathname.startsWith('/assets/')
  const cache = isHtml ? 'no-cache' : isHashed ? 'public, max-age=31536000, immutable' : 'public, max-age=3600'
  serveFile(req, res, file, cache, isHtml ? APP_CSP : undefined)
}

// ─── 员工账号（role=engineer）权限范围 ────────────────────────────────
const ENGINEER_ALLOWED: { method: string; pattern: RegExp }[] = [
  { method: 'GET', pattern: /^\/api\/auth\/status$/ },
  { method: 'GET', pattern: /^\/api\/auth\/avatar$/ },
  { method: 'POST', pattern: /^\/api\/auth\/avatar$/ },
  { method: 'DELETE', pattern: /^\/api\/auth\/avatar$/ },
  { method: 'PATCH', pattern: /^\/api\/auth\/(profile|password)$/ },
  { method: 'GET', pattern: /^\/api\/auth\/sessions$/ },
  { method: 'POST', pattern: /^\/api\/auth\/sessions(\/revoke-others|\/[a-f0-9]+\/revoke)$/ },
  { method: 'GET', pattern: /^\/api\/dashboard$/ },
  { method: 'GET', pattern: /^\/api\/orders$/ },
  { method: 'POST', pattern: /^\/api\/orders$/ },
  { method: 'GET', pattern: /^\/api\/orders\/\d+$/ },
  { method: 'PUT', pattern: /^\/api\/orders\/\d+$/ },
  { method: 'PATCH', pattern: /^\/api\/orders\/\d+\/(status|checklist|payment|precheck|followup)$/ },
  { method: 'POST', pattern: /^\/api\/orders\/\d+\/(payments|media|share)$/ },
  { method: 'DELETE', pattern: /^\/api\/orders\/\d+\/share$/ },
  { method: 'DELETE', pattern: /^\/api\/payments\/\d+$/ },
  { method: 'DELETE', pattern: /^\/api\/media\/\d+$/ },
  { method: 'GET', pattern: /^\/api\/orders\/\d+\/(media\.zip|quote\.pdf|print\.docx|acceptance\.pdf)$/ },
  { method: 'GET', pattern: /^\/api\/customers(\/\d+)?(\/addresses)?$/ },
  { method: 'GET', pattern: /^\/api\/parts(\/\d+\/(prices|movements))?$/ },
  { method: 'GET', pattern: /^\/api\/prices$/ },
  { method: 'GET', pattern: /^\/api\/service-items$/ },
  { method: 'GET', pattern: /^\/api\/templates(\/\d+)?$/ },
  { method: 'POST', pattern: /^\/api\/templates\/\d+\/create-order$/ },
  { method: 'GET', pattern: /^\/api\/settings$/ },
  { method: 'GET', pattern: /^\/api\/staff$/ },
]

function engineerForbidden(account: { role: string; staff_id: number }, method: string, pathname: string): string | null {
  if (account.role !== 'engineer') return null
  if (!ENGINEER_ALLOWED.some((rule) => rule.method === method && rule.pattern.test(pathname))) {
    return '当前为员工账号，无权执行该操作'
  }
  const staffId = Number(account.staff_id) || 0
  if (!staffId) return '员工账号未绑定员工，请联系管理员'
  const tenant = tenantFor(account as Parameters<typeof tenantFor>[0])
  let orderId = 0
  const orderMatch = /^\/api\/orders\/(\d+)(?:\/|$)/.exec(pathname)
  if (orderMatch) orderId = Number(orderMatch[1])
  if (orderId) {
    const row = tenant.db.prepare('SELECT staff_id FROM orders WHERE id = ?').get(orderId) as { staff_id: number | null } | undefined
    if (row && row.staff_id !== staffId) return '只能访问指派给自己的工单'
    return null
  }
  const payMatch = /^\/api\/payments\/(\d+)$/.exec(pathname)
  if (payMatch) {
    const row = tenant.db.prepare('SELECT o.staff_id AS staff_id FROM order_payments p JOIN orders o ON o.id = p.order_id WHERE p.id = ?')
      .get(Number(payMatch[1])) as { staff_id: number | null } | undefined
    if (row && row.staff_id !== staffId) return '只能操作指派给自己的工单'
    return null
  }
  const mediaMatch = /^\/api\/media\/(\d+)$/.exec(pathname)
  if (mediaMatch) {
    const row = tenant.db.prepare('SELECT o.staff_id AS staff_id FROM order_media m JOIN orders o ON o.id = m.order_id WHERE m.id = ?')
      .get(Number(mediaMatch[1])) as { staff_id: number | null } | undefined
    if (row && row.staff_id !== staffId) return '只能操作指派给自己的工单'
    return null
  }
  return null
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff')
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  res.setHeader('X-Frame-Options', 'SAMEORIGIN')
  const started = Date.now()
  const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`)
  const pathname = decodeURIComponent(url.pathname)

  res.on('finish', () => {
    if (!pathname.startsWith('/assets') && !pathname.startsWith('/uploads')) {
      logger.info(`${req.method} ${pathname} ${res.statusCode} ${Date.now() - started}ms`)
    }
  })

  try {
    if (req.method === 'OPTIONS') {
      res.writeHead(204, {
        'Access-Control-Allow-Methods': 'GET,POST,PUT,PATCH,DELETE,OPTIONS',
        'Access-Control-Allow-Headers': 'Content-Type,X-File-Name',
      })
      res.end()
      return
    }

    const account = sessionAccount(req)
    const publicApi = /^\/api\/auth\/(status|login|logout|login-brand|login-avatar)$/.test(pathname) || pathname === '/api/health' || pathname.startsWith('/api/share/')
    if (pathname.startsWith('/api/') && !publicApi && !account) {
      sendJson(res, { error: '请先登录', authRequired: true }, 401)
      return
    }

    if (account) {
      const forbidden = engineerForbidden(account, req.method || 'GET', pathname)
      if (forbidden) { sendJson(res, { error: forbidden }, 403); return }
    }

    const matched = router.match(req.method || 'GET', pathname)
    if (matched) {
      const ctx: Ctx = { req, res, url, params: matched.params }
      if (account && req.method !== 'GET' && req.method !== 'HEAD' && pathname.startsWith('/api/') && !pathname.startsWith('/api/auth/')) {
        const ownerId = storageAccountId(account)
        const scope = pathname.split('/')[2] || 'api'
        const origin = queryStr(url, 'clientId') || String(req.headers['x-client-id'] || '')
        res.on('finish', () => {
          if (res.statusCode < 400) emitDataChange(ownerId, scope, origin)
        })
      }
      if (account) {
        await runWithTenant(tenantFor(account), () => matched.handler(ctx))
      } else {
        await matched.handler(ctx)
      }
      return
    }

    if (pathname.startsWith('/api/')) {
      sendJson(res, { error: '接口不存在' }, 404)
      return
    }

    if (req.method !== 'GET' && req.method !== 'HEAD') {
      sendJson(res, { error: '方法不允许' }, 405)
      return
    }

    if (pathname.startsWith('/uploads/')) {
      const mediaAccount = mediaAccountForPath(pathname)
      const current = sessionAccount(req)
      const shared = shareAccount(url.searchParams.get('share') || '')
      const rel = decodeURIComponent(pathname.replace(/^\/uploads\/?/, ''))
      const ownerAllowed = Boolean(mediaAccount && current && storageAccountId(current) === mediaAccount)
      const shareAllowed = Boolean(
        shared && mediaAccount && shared.accountId === mediaAccount && shareGrantsMedia(shared.orderId, shared.accountId, rel),
      )
      if (!ownerAllowed && !shareAllowed) {
        sendJson(res, { error: '无权访问该媒体文件' }, 403)
        return
      }
      serveUploads(req, res, pathname, Boolean(shared))
      return
    }

    // PWA manifest 按当前登录账户动态生成图标，使桌面图标跟随用户头像
    if (pathname === '/manifest.webmanifest') {
      let manifest: Record<string, unknown>
      try {
        manifest = JSON.parse(fs.readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8'))
      } catch {
        manifest = {
          name: '装机管家 · 上门装机管理', short_name: '装机管家', start_url: '/', display: 'standalone',
          background_color: '#eef2f5', theme_color: '#1199c4', lang: 'zh-CN', icons: [],
        }
      }
      const file = account ? avatarFileFor(account) : undefined
      if (account && file) {
        const origin = `${req.headers['x-forwarded-proto'] || 'http'}://${req.headers.host || `127.0.0.1:${PORT}`}`
        manifest.icons = [{
          src: `${origin}/api/auth/avatar?v=${encodeURIComponent(account.avatar)}`,
          sizes: '512x512', type: file.mime, purpose: 'any maskable',
        }]
        manifest.short_name = account.nickname || account.username || '装机管家'
      }
      res.writeHead(200, { 'Content-Type': 'application/manifest+json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify(manifest))
      return
    }

    serveSpa(req, res, pathname)
  } catch (err) {
    handleError(err, res)
  }
})

server.listen(PORT, HOST, () => {
  console.log(`\n  装机管家 API  →  http://${HOST}:${PORT}`)
  if (HOST === '0.0.0.0') {
    const addresses = Object.values(os.networkInterfaces()).flat()
      .filter((item): item is os.NetworkInterfaceInfo => Boolean(item) && item!.family === 'IPv4' && !item!.internal)
      .map((item) => item.address)
    for (const address of addresses) console.log(`  局域网访问    →  http://${address}:${PORT}`)
    console.log('  账户登录      →  已启用（每账户独立数据）')
  }
  console.log(`  数据目录      →  ${process.env.DATA_DIR || path.join(process.cwd(), 'data')}`)
  console.log(`  运行日志      →  ${logDir()}（级别 ${logLevel()}，保留 ${process.env.LOG_RETENTION_DAYS || 14} 天）`)
  startLogRotation()
  if (fs.existsSync(distDir)) console.log(`  前端静态资源  →  ${distDir}\n`)
  else console.log(`  开发模式请另开终端运行 pnpm dev:web（http://localhost:5173）\n`)
  startAutoBackupLoop()
  startReminderLoop()
  startEventHeartbeat()
})

async function shutdown(): Promise<void> {
  console.log('\n正在关闭服务...')
  server.close()
  try { db.close() } catch { /* ignore */ }
  setTimeout(() => process.exit(0), 300)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
