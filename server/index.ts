import http from 'node:http'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createReadStream } from 'node:fs'
import { db } from './db'
import { Router, handleError, readJson, sendJson, type Ctx } from './http'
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
import { startAutoBackupLoop } from './backup'
import {
  changeOwnPassword, clearSessionCookie, createAccount, createSession, deleteAccount, ensureOwnerAccount, getAccount, listAccounts,
  logout, mediaAccountForPath, renameAccount, sessionAccount, sessionToken, setAccountNickname, setAccountPassword, setAccountStatus, setSessionCookie,
  shareAccount, shareGrantsMedia, storageAccountId, tenantFor, verifyPassword,
} from './accounts'
import { runWithTenant } from './context'
import { resolveUpload } from './helpers'

const PORT = Number(process.env.PORT || 8787)
const HOST = process.env.HOST || '127.0.0.1'
const startedAt = Date.now()
const distDir = path.join(process.cwd(), 'dist')

// 登录失败限流：同一来源 IP + 用户名，连续失败 8 次锁定 5 分钟
const LOGIN_MAX_FAILURES = 8
const LOGIN_WINDOW_MS = 5 * 60 * 1000
const LOGIN_LOCK_MS = 5 * 60 * 1000
const loginAttempts = new Map<string, { count: number; resetAt: number; lockedUntil: number }>()

function loginKey(req: http.IncomingMessage, username: string): string {
  const ip = req.socket.remoteAddress || 'unknown'
  return `${ip}:${username.trim().toLowerCase()}`
}

function sweepLoginAttempts(now: number): void {
  for (const [key, item] of loginAttempts) {
    if (item.lockedUntil <= now && item.resetAt <= now) loginAttempts.delete(key)
  }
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
  const attempt = loginAttempts.get(key)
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
    loginAttempts.set(key, active)
    sendJson(ctx.res, { error: '用户名或密码不正确' }, 401)
    return
  }
  loginAttempts.delete(key)
  setSessionCookie(ctx.res, createSession(account.id))
  sendJson(ctx.res, { ok: true, account })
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
router.get('/api/accounts', (ctx) => {
  const account = sessionAccount(ctx.req)
  if (!account?.is_admin) { sendJson(ctx.res, { error: '只有主账户可以管理账户' }, 403); return }
  sendJson(ctx.res, listAccounts())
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
registerTemplateRoutes(router)
registerSettingsRoutes(router)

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

function serveUploads(req: http.IncomingMessage, res: http.ServerResponse, pathname: string): void {
  const rel = decodeURIComponent(pathname.replace(/^\/uploads\/?/, ''))
  if (!rel) { sendJson(res, { error: '文件不存在' }, 404); return }
  let file: string
  try {
    file = resolveUpload(rel)
  } catch {
    sendJson(res, { error: '非法的文件路径' }, 400)
    return
  }
  serveFile(req, res, file, 'public, max-age=31536000, immutable', "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'")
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
  serveFile(req, res, file, isHtml ? 'no-cache' : 'public, max-age=31536000, immutable', isHtml ? APP_CSP : undefined)
}

// ─── 员工账号（role=engineer）权限范围 ────────────────────────────────
const ENGINEER_ALLOWED: { method: string; pattern: RegExp }[] = [
  { method: 'GET', pattern: /^\/api\/auth\/status$/ },
  { method: 'PATCH', pattern: /^\/api\/auth\/(profile|password)$/ },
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
      console.log(`${req.method} ${pathname} ${res.statusCode} ${Date.now() - started}ms`)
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
    const publicApi = /^\/api\/auth\/(status|login|logout)$/.test(pathname) || pathname === '/api/health' || pathname.startsWith('/api/share/')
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
      serveUploads(req, res, pathname)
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
  if (fs.existsSync(distDir)) console.log(`  前端静态资源  →  ${distDir}\n`)
  else console.log(`  开发模式请另开终端运行 pnpm dev:web（http://localhost:5173）\n`)
  startAutoBackupLoop()
})

async function shutdown(): Promise<void> {
  console.log('\n正在关闭服务...')
  server.close()
  try { db.close() } catch { /* ignore */ }
  setTimeout(() => process.exit(0), 300)
}
process.on('SIGINT', shutdown)
process.on('SIGTERM', shutdown)
