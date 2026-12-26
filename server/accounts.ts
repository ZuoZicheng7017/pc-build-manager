import { DatabaseSync } from 'node:sqlite'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { IncomingMessage, ServerResponse } from 'node:http'
import { DATA_DIR, UPLOAD_DIR, createAccountDatabase, getDefaultDb } from './db'
import type { Tenant } from './context'
import { DEFAULT_SERVICE_ITEMS, type Account, type AccountRole, type SessionDevice } from '../shared/types'

const CONTROL_DB = path.join(DATA_DIR, 'accounts.db')
fs.mkdirSync(DATA_DIR, { recursive: true })
const control = new DatabaseSync(CONTROL_DB)
control.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA foreign_keys = ON;
  CREATE TABLE IF NOT EXISTS accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    nickname TEXT NOT NULL DEFAULT '',
    avatar TEXT NOT NULL DEFAULT '',
    password_hash TEXT NOT NULL,
    salt TEXT NOT NULL,
    is_admin INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'active',
    role TEXT NOT NULL DEFAULT 'owner',
    staff_id INTEGER NOT NULL DEFAULT 0,
    data_dir TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    token TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_account ON sessions(account_id);
  CREATE TABLE IF NOT EXISTS shares (
    token TEXT PRIMARY KEY,
    account_id INTEGER NOT NULL,
    order_id INTEGER NOT NULL,
    expires_at TEXT NOT NULL DEFAULT '',
    max_views INTEGER NOT NULL DEFAULT 0,
    view_count INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS login_attempts (
    key TEXT PRIMARY KEY,
    count INTEGER NOT NULL,
    reset_at INTEGER NOT NULL,
    locked_until INTEGER NOT NULL
  );
`)
const shareCols = control.prepare('PRAGMA table_info(shares)').all() as { name: string }[]
if (!shareCols.some((column) => column.name === 'expires_at')) {
  control.exec("ALTER TABLE shares ADD COLUMN expires_at TEXT NOT NULL DEFAULT ''")
}
if (!shareCols.some((column) => column.name === 'max_views')) {
  control.exec('ALTER TABLE shares ADD COLUMN max_views INTEGER NOT NULL DEFAULT 0')
}
if (!shareCols.some((column) => column.name === 'view_count')) {
  control.exec('ALTER TABLE shares ADD COLUMN view_count INTEGER NOT NULL DEFAULT 0')
}
const accountCols = control.prepare('PRAGMA table_info(accounts)').all() as { name: string }[]
if (!accountCols.some((column) => column.name === 'nickname')) {
  control.exec("ALTER TABLE accounts ADD COLUMN nickname TEXT NOT NULL DEFAULT ''")
}
if (!accountCols.some((column) => column.name === 'avatar')) {
  control.exec("ALTER TABLE accounts ADD COLUMN avatar TEXT NOT NULL DEFAULT ''")
}
if (!accountCols.some((column) => column.name === 'role')) {
  control.exec("ALTER TABLE accounts ADD COLUMN role TEXT NOT NULL DEFAULT 'owner'")
}
if (!accountCols.some((column) => column.name === 'staff_id')) {
  control.exec('ALTER TABLE accounts ADD COLUMN staff_id INTEGER NOT NULL DEFAULT 0')
}
if (!accountCols.some((column) => column.name === 'last_login_at')) {
  control.exec("ALTER TABLE accounts ADD COLUMN last_login_at TEXT NOT NULL DEFAULT ''")
}
const sessionCols = control.prepare('PRAGMA table_info(sessions)').all() as { name: string }[]
for (const [name, definition] of [
  ['user_agent', "TEXT NOT NULL DEFAULT ''"],
  ['ip', "TEXT NOT NULL DEFAULT ''"],
  ['last_seen_at', "TEXT NOT NULL DEFAULT ''"],
] as const) {
  if (!sessionCols.some((column) => column.name === name)) {
    control.exec(`ALTER TABLE sessions ADD COLUMN ${name} ${definition}`)
  }
}

const COOKIE = 'pc_account_session'
const DAY = 24 * 60 * 60 * 1000
const dbCache = new Map<number, DatabaseSync>()

function hash(password: string, salt: string): string {
  return crypto.scryptSync(password, salt, 64).toString('hex')
}

function now(): string {
  return new Date().toISOString()
}

/** 昵称为空时展示回退到用户名；最长 24 字符，与登录用户名完全独立 */
function normalizeNickname(nickname: unknown): string {
  const value = String(nickname ?? '').trim()
  if ([...value].length > 24) throw new Error('昵称最多 24 个字符')
  return value
}

export function sessionToken(req: IncomingMessage): string {
  return parseCookies(req)[COOKIE] || ''
}

function rowToAccount(row: Record<string, unknown>): Account {
  const role: AccountRole = row.role === 'engineer' ? 'engineer' : 'owner'
  return {
    id: Number(row.id),
    username: String(row.username),
    nickname: String(row.nickname ?? ''),
    avatar: String(row.avatar ?? ''),
    is_admin: Number(row.is_admin),
    status: String(row.status),
    role,
    staff_id: role === 'engineer' ? Number(row.staff_id ?? 0) : 0,
    created_at: String(row.created_at),
  }
}

export function ensureOwnerAccount(): void {
  let owner = control.prepare("SELECT id FROM accounts WHERE is_admin = 1 ORDER BY id LIMIT 1").get() as { id: number } | undefined
  if (!owner) {
    const count = (control.prepare('SELECT COUNT(*) AS c FROM accounts').get() as { c: number }).c
    if (count > 0) return
    const salt = crypto.randomBytes(16).toString('hex')
    // 未配置 APP_PASSWORD 时随机生成初始密码并打印一次，避免使用硬编码默认密码
    const generated = !process.env.APP_PASSWORD
    const password = process.env.APP_PASSWORD || crypto.randomBytes(9).toString('base64url')
    if (generated) {
      console.log(`[账号] 未设置 APP_PASSWORD，已生成主账户 xiaozuozhuangji 的初始密码：${password}`)
      console.log('[账号] 请登录后在「设置 → 密码」中修改，或在 .env 中设置 APP_PASSWORD 后重新初始化')
    }
    control.prepare(`
      INSERT INTO accounts (username, nickname, password_hash, salt, is_admin, status, data_dir, created_at)
      VALUES (?, ?, ?, ?, 1, 'active', ?, ?)
    `).run('xiaozuozhuangji', '店主', hash(password, salt), salt, DATA_DIR, now())
    owner = control.prepare("SELECT id FROM accounts WHERE username = 'xiaozuozhuangji'").get() as { id: number }
  }
  // 迁移旧版本已有的分享 token，保证升级前的链接仍然可用
  try {
    const rows = getDefaultDb().prepare("SELECT id, share_token FROM orders WHERE share_token IS NOT NULL AND share_token <> ''").all() as { id: number; share_token: string }[]
    const insert = control.prepare('INSERT OR IGNORE INTO shares (token, account_id, order_id, created_at) VALUES (?, ?, ?, ?)')
    for (const row of rows) insert.run(row.share_token, owner.id, row.id, now())
  } catch { /* ignore */ }
}

function accountRow(id: number): Record<string, unknown> | undefined {
  return control.prepare('SELECT * FROM accounts WHERE id = ?').get(id) as Record<string, unknown> | undefined
}

export function getAccount(id: number): Account | undefined {
  const row = accountRow(id)
  return row ? rowToAccount(row) : undefined
}

export function listAccounts(): Account[] {
  const rows = control.prepare('SELECT * FROM accounts ORDER BY id').all() as Record<string, unknown>[]
  const staffNames = new Map<number, string>()
  try {
    const staffRows = getDefaultDb().prepare('SELECT id, name FROM staff').all() as { id: number; name: string }[]
    for (const staff of staffRows) staffNames.set(staff.id, staff.name)
  } catch { /* ignore */ }
  return rows.map((row) => {
    const account = rowToAccount(row)
    if (account.role === 'engineer' && account.staff_id) account.staff_name = staffNames.get(account.staff_id) ?? ''
    return account
  })
}

export function getAccountByUsername(username: string): Account | undefined {
  const row = control.prepare('SELECT * FROM accounts WHERE username = ?').get(username.trim()) as Record<string, unknown> | undefined
  return row ? rowToAccount(row) : undefined
}

/** 登录页默认展示最近成功登录的账户；从未登录过时回退到主账户 */
export function getLastLoginAccount(): Account | undefined {
  const row = control.prepare("SELECT * FROM accounts WHERE status = 'active' AND last_login_at <> '' ORDER BY last_login_at DESC, id LIMIT 1").get() as Record<string, unknown> | undefined
  if (row) return rowToAccount(row)
  const owner = control.prepare("SELECT * FROM accounts WHERE status = 'active' AND is_admin = 1 ORDER BY id LIMIT 1").get() as Record<string, unknown> | undefined
  return owner ? rowToAccount(owner) : undefined
}

export function touchLastLogin(id: number): void {
  control.prepare('UPDATE accounts SET last_login_at = ? WHERE id = ?').run(now(), id)
}

export function verifyPassword(username: string, password: string): Account | undefined {
  const row = control.prepare('SELECT * FROM accounts WHERE username = ?').get(username.trim()) as
    | { id: number; username: string; password_hash: string; salt: string; status: string; is_admin: number; created_at: string }
    | undefined
  if (!row || row.status !== 'active') return undefined
  const actual = Buffer.from(hash(password, row.salt), 'hex')
  const expected = Buffer.from(row.password_hash, 'hex')
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) return undefined
  return rowToAccount(row as unknown as Record<string, unknown>)
}

export function createAccount(username: string, password: string, role: AccountRole = 'owner', staffId = 0, nickname = ''): Account {
  const name = username.trim()
  if (name.length < 2) throw new Error('用户名至少 2 个字符')
  if (password.length < 6) throw new Error('密码至少 6 个字符')
  if (getAccountByUsername(name)) throw new Error('用户名已存在')
  const displayName = normalizeNickname(nickname)
  const normalizedRole: AccountRole = role === 'engineer' ? 'engineer' : 'owner'
  let boundStaff = 0
  if (normalizedRole === 'engineer') {
    boundStaff = Math.max(0, Math.floor(Number(staffId) || 0))
    if (!boundStaff) throw new Error('员工账号需要绑定一名员工')
    const staff = getDefaultDb().prepare('SELECT id FROM staff WHERE id = ?').get(boundStaff)
    if (!staff) throw new Error('绑定的员工不存在')
  }
  const salt = crypto.randomBytes(16).toString('hex')
  const initialDir = normalizedRole === 'engineer' ? DATA_DIR : ''
  const info = control.prepare(`
    INSERT INTO accounts (username, nickname, password_hash, salt, is_admin, status, role, staff_id, data_dir, created_at)
    VALUES (?, ?, ?, ?, 0, 'active', ?, ?, ?, ?)
  `).run(name, displayName, hash(password, salt), salt, normalizedRole, boundStaff, initialDir, now())
  const id = Number(info.lastInsertRowid)
  if (normalizedRole === 'owner') {
    const dir = path.join(DATA_DIR, 'accounts', String(id))
    control.prepare('UPDATE accounts SET data_dir = ? WHERE id = ?').run(dir, id)
    initializeAccountData(getAccount(id)!)
  }
  return getAccount(id)!
}

function initializeAccountData(account: Account): void {
  const tenant = tenantFor(account)
  const services = tenant.db.prepare('SELECT COUNT(*) AS c FROM service_items').get() as { c: number }
  if (services.c === 0) {
    const insert = tenant.db.prepare(`
      INSERT INTO service_items (name, category, price_cents, duration_minutes, description, active, sort_order, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, 'active', ?, ?, ?)
    `)
    DEFAULT_SERVICE_ITEMS.forEach((item, index) => {
      const at = now()
      insert.run(item.name, item.category, item.price_cents, item.duration_minutes, item.description, (index + 1) * 10, at, at)
    })
  }
  const staff = tenant.db.prepare('SELECT COUNT(*) AS c FROM staff').get() as { c: number }
  if (staff.c === 0) {
    tenant.db.prepare(`
      INSERT INTO staff (name, phone, role, color, status, commission_rate, hired_at, notes, created_at)
      VALUES (?, '', 'owner', '#4f46e5', 'active', 0, ?, '账户默认员工', ?)
    `).run(account.nickname || account.username, now().slice(0, 10), now())
  }
}

export function renameAccount(id: number, username: string, nickname?: string): Account {
  const name = username.trim()
  if (name.length < 2) throw new Error('用户名至少 2 个字符')
  const exists = getAccountByUsername(name)
  if (exists && exists.id !== id) throw new Error('用户名已存在')
  if (nickname !== undefined) {
    control.prepare('UPDATE accounts SET username = ?, nickname = ? WHERE id = ?').run(name, normalizeNickname(nickname), id)
  } else {
    control.prepare('UPDATE accounts SET username = ? WHERE id = ?').run(name, id)
  }
  return getAccount(id)!
}

export function setAccountNickname(id: number, nickname: unknown): Account {
  const displayName = normalizeNickname(nickname)
  control.prepare('UPDATE accounts SET nickname = ? WHERE id = ?').run(displayName, id)
  return getAccount(id)!
}

const AVATAR_MIME: Record<string, string> = {
  '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif',
}

function avatarDir(accountId: number): string {
  return path.join(UPLOAD_DIR, 'avatars', String(accountId))
}

export function avatarUploadDir(accountId: number): string {
  const dir = avatarDir(accountId)
  fs.mkdirSync(dir, { recursive: true })
  return dir
}

/** 返回账户头像文件与 MIME；文件名严格白名单，避免路径穿越 */
export function avatarFileFor(account: Account): { abs: string; mime: string } | undefined {
  const name = account.avatar
  if (!name || !/^[a-zA-Z0-9._-]+$/.test(name)) return undefined
  const mime = AVATAR_MIME[path.extname(name).toLowerCase()]
  if (!mime) return undefined
  const abs = path.join(avatarDir(account.id), name)
  try {
    if (!fs.statSync(abs).isFile()) return undefined
  } catch { return undefined }
  return { abs, mime }
}

export function setAccountAvatar(id: number, filename: string): Account {
  const old = getAccount(id)?.avatar
  control.prepare('UPDATE accounts SET avatar = ? WHERE id = ?').run(filename, id)
  if (old && old !== filename && /^[a-zA-Z0-9._-]+$/.test(old)) {
    try { fs.unlinkSync(path.join(avatarDir(id), old)) } catch { /* ignore */ }
  }
  return getAccount(id)!
}

export function removeAccountAvatar(id: number): Account {
  const old = getAccount(id)?.avatar
  control.prepare("UPDATE accounts SET avatar = '' WHERE id = ?").run(id)
  if (old && /^[a-zA-Z0-9._-]+$/.test(old)) {
    try { fs.unlinkSync(path.join(avatarDir(id), old)) } catch { /* ignore */ }
  }
  return getAccount(id)!
}

/** 自助修改密码：校验旧密码，保留当前会话，踢出该账户其他会话 */
export function changeOwnPassword(accountId: number, currentToken: string, oldPassword: string, newPassword: string): void {
  const row = accountRow(accountId)
  if (!row) throw new Error('账户不存在')
  if (row.status !== 'active') throw new Error('账户已停用')
  const actual = Buffer.from(hash(oldPassword, String(row.salt)), 'hex')
  const expected = Buffer.from(String(row.password_hash), 'hex')
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) throw new Error('当前密码不正确')
  if (newPassword.length < 6) throw new Error('新密码至少 6 个字符')
  const salt = crypto.randomBytes(16).toString('hex')
  control.prepare('UPDATE accounts SET password_hash = ?, salt = ? WHERE id = ?').run(hash(newPassword, salt), salt, accountId)
  if (currentToken) {
    control.prepare('DELETE FROM sessions WHERE account_id = ? AND token <> ?').run(accountId, currentToken)
  } else {
    control.prepare('DELETE FROM sessions WHERE account_id = ?').run(accountId)
  }
}

export function deleteAccount(id: number): void {
  const account = getAccount(id)
  if (!account) throw new Error('账户不存在')
  if (account.is_admin) throw new Error('不能删除主账户')
  if (account.role === 'engineer') {
    // 员工账号共享主账户数据库，只删除账号本身，不动业务数据
    control.prepare('DELETE FROM sessions WHERE account_id = ?').run(id)
    control.prepare('DELETE FROM accounts WHERE id = ?').run(id)
    return
  }
  const row = accountRow(id)!
  const dataDir = path.resolve(String(row.data_dir))
  dbCache.get(id)?.close()
  dbCache.delete(id)
  control.prepare('DELETE FROM sessions WHERE account_id = ?').run(id)
  control.prepare('DELETE FROM shares WHERE account_id = ?').run(id)
  control.prepare('DELETE FROM accounts WHERE id = ?').run(id)
  fs.rmSync(dataDir, { recursive: true, force: true })
  fs.rmSync(path.join(UPLOAD_DIR, 'accounts', String(id)), { recursive: true, force: true })
  const backupRoot = process.env.BACKUP_DIR || path.join(path.dirname(DATA_DIR), 'backups')
  fs.rmSync(path.join(backupRoot, 'accounts', String(id)), { recursive: true, force: true })
  fs.rmSync(avatarDir(id), { recursive: true, force: true })
}

export function checkpointAccounts(): void {
  try { control.exec('PRAGMA wal_checkpoint(TRUNCATE)') } catch { /* ignore */ }
}

export function setAccountPassword(id: number, password: string): void {
  if (password.length < 6) throw new Error('密码至少 6 个字符')
  const salt = crypto.randomBytes(16).toString('hex')
  control.prepare('UPDATE accounts SET password_hash = ?, salt = ? WHERE id = ?').run(hash(password, salt), salt, id)
  control.prepare('DELETE FROM sessions WHERE account_id = ?').run(id)
}

export function setAccountStatus(id: number, status: 'active' | 'inactive'): void {
  control.prepare('UPDATE accounts SET status = ? WHERE id = ?').run(status, id)
  if (status === 'inactive') control.prepare('DELETE FROM sessions WHERE account_id = ?').run(id)
}

export function sessionTokenOf(req: IncomingMessage): string {
  return parseCookies(req)[COOKIE] || ''
}

function deviceLabel(userAgent: string): string {
  const ua = userAgent || ''
  const os = /Windows/i.test(ua) ? 'Windows'
    : /Mac OS X|Macintosh/i.test(ua) ? 'macOS'
      : /Android/i.test(ua) ? 'Android'
        : /iPhone|iPad|iPod/i.test(ua) ? 'iOS'
          : /Linux/i.test(ua) ? 'Linux' : '未知系统'
  const browser = /Edg\//i.test(ua) ? 'Edge'
    : /OPR\/|Opera/i.test(ua) ? 'Opera'
      : /Chrome\//i.test(ua) ? 'Chrome'
        : /Safari\//i.test(ua) ? 'Safari'
          : /Firefox\//i.test(ua) ? 'Firefox'
            : /MicroMessenger/i.test(ua) ? '微信' : '浏览器'
  return `${browser} · ${os}`
}

function clientIp(req: IncomingMessage): string {
  const forwarded = String(req.headers['x-forwarded-for'] ?? '').split(',')[0].trim()
  return forwarded || String(req.socket.remoteAddress ?? '').replace(/^::ffff:/, '') || '本地'
}

function sessionDeviceId(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex').slice(0, 16)
}

export function createSession(accountId: number, req?: IncomingMessage): string {
  const token = crypto.randomUUID()
  const expires = new Date(Date.now() + 30 * DAY).toISOString()
  const at = now()
  control.prepare(`
    INSERT INTO sessions (token, account_id, expires_at, created_at, user_agent, ip, last_seen_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(token, accountId, expires, at, deviceLabel(req ? String(req.headers['user-agent'] ?? '') : ''), req ? clientIp(req) : '', at)
  // 清理该账户已过期会话，避免设备列表堆积
  control.prepare('DELETE FROM sessions WHERE account_id = ? AND expires_at <= ?').run(accountId, at)
  return token
}

export function listSessions(accountId: number, currentToken: string): SessionDevice[] {
  const rows = control.prepare(`
    SELECT token, user_agent, ip, created_at, last_seen_at, expires_at
    FROM sessions WHERE account_id = ? AND expires_at > ? ORDER BY created_at DESC
  `).all(accountId, now()) as {
    token: string; user_agent: string; ip: string; created_at: string; last_seen_at: string; expires_at: string
  }[]
  return rows.map((row) => ({
    id: sessionDeviceId(row.token),
    label: row.user_agent || '未知设备',
    ip: row.ip || '本地',
    created_at: row.created_at,
    last_seen_at: row.last_seen_at || row.created_at,
    current: row.token === currentToken,
  }))
}

export function revokeSession(accountId: number, currentToken: string, deviceId: string): boolean {
  const rows = control.prepare('SELECT token FROM sessions WHERE account_id = ?').all(accountId) as { token: string }[]
  const target = rows.find((row) => sessionDeviceId(row.token) === deviceId && row.token !== currentToken)
  if (!target) return false
  control.prepare('DELETE FROM sessions WHERE token = ?').run(target.token)
  return true
}

export function revokeOtherSessions(accountId: number, currentToken: string): number {
  const info = control.prepare('DELETE FROM sessions WHERE account_id = ? AND token <> ?').run(accountId, currentToken)
  return Number(info.changes)
}

function parseCookies(req: IncomingMessage): Record<string, string> {
  const raw = req.headers.cookie || ''
  const out: Record<string, string> = {}
  for (const part of raw.split(';')) {
    const index = part.indexOf('=')
    if (index < 0) continue
    out[part.slice(0, index).trim()] = decodeURIComponent(part.slice(index + 1).trim())
  }
  return out
}

export function sessionAccount(req: IncomingMessage): Account | undefined {
  const token = parseCookies(req)[COOKIE]
  if (!token) return undefined
  const row = control.prepare(`
    SELECT a.* FROM sessions s JOIN accounts a ON a.id = s.account_id
    WHERE s.token = ? AND s.expires_at > ?
  `).get(token, now()) as Record<string, unknown> | undefined
  if (row) {
    control.prepare('UPDATE sessions SET last_seen_at = ? WHERE token = ?').run(now(), token)
    return rowToAccount(row)
  }
  return undefined
}

export function setSessionCookie(res: ServerResponse, token: string): void {
  res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${30 * 24 * 60 * 60}`)
}

export function clearSessionCookie(res: ServerResponse): void {
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`)
}

export function logout(req: IncomingMessage): void {
  const token = parseCookies(req)[COOKIE]
  if (token) control.prepare('DELETE FROM sessions WHERE token = ?').run(token)
}

export function tenantFor(account: Account): Tenant {
  const backupRoot = process.env.BACKUP_DIR || path.join(path.dirname(DATA_DIR), 'backups')
  if (account.role === 'engineer') {
    // 员工账号共享主账户数据库与媒体目录，但请求范围受 staffScope 限制
    return {
      accountId: account.id,
      username: account.username,
      isAdmin: false,
      db: getDefaultDb(),
      dataDir: DATA_DIR,
      uploadDir: UPLOAD_DIR,
      backupDir: backupRoot,
      staffScope: account.staff_id || null,
    }
  }
  const row = accountRow(account.id)!
  const dataDir = path.resolve(String(row.data_dir))
  const isOwner = dataDir === path.resolve(DATA_DIR)
  const db = isOwner ? getDefaultDb() : (dbCache.get(account.id) ?? createAccountDatabase(path.join(dataDir, 'app.db')))
  if (!isOwner) dbCache.set(account.id, db)
  const uploadDir = isOwner ? UPLOAD_DIR : path.join(UPLOAD_DIR, 'accounts', String(account.id))
  return {
    accountId: account.id,
    username: account.username,
    isAdmin: Boolean(account.is_admin),
    db,
    dataDir,
    uploadDir,
    backupDir: isOwner ? backupRoot : path.join(backupRoot, 'accounts', String(account.id)),
    staffScope: null,
  }
}

/** 媒体与分享存储归属：员工账号共享主账户存储 */
export function storageAccountId(account: Account): number {
  return account.role === 'engineer' ? ownerAccountId() : account.id
}

export function registerShare(token: string, accountId: number, orderId: number, expiresAt = '', maxViews = 0): void {
  control.prepare(`
    INSERT INTO shares (token, account_id, order_id, expires_at, max_views, view_count, created_at)
    VALUES (?, ?, ?, ?, ?, 0, ?)
    ON CONFLICT(token) DO UPDATE SET
      account_id = excluded.account_id,
      order_id = excluded.order_id,
      expires_at = excluded.expires_at,
      max_views = excluded.max_views,
      view_count = 0
  `).run(token, accountId, orderId, expiresAt, Math.max(0, Math.floor(Number(maxViews) || 0)), now())
}

export function ownerAccountId(): number {
  const row = control.prepare('SELECT id FROM accounts WHERE is_admin = 1 ORDER BY id LIMIT 1').get() as { id: number } | undefined
  return row?.id ?? 1
}

export function mediaAccountForPath(pathname: string): number | undefined {
  if (!pathname.startsWith('/uploads/')) return undefined
  const match = pathname.match(/^\/uploads\/accounts\/(\d+)\//)
  if (match) return Number(match[1])
  return ownerAccountId()
}

export function unregisterShare(token: string): void {
  control.prepare('DELETE FROM shares WHERE token = ?').run(token)
}

export function shareAccount(token: string): { accountId: number; orderId: number; expiresAt: string; maxViews: number; viewCount: number } | undefined {
  const row = control.prepare('SELECT account_id, order_id, expires_at, max_views, view_count FROM shares WHERE token = ?').get(token) as
    | { account_id: number; order_id: number; expires_at: string; max_views: number; view_count: number }
    | undefined
  if (!row) return undefined
  if (row.expires_at && Date.parse(row.expires_at) <= Date.now()) return undefined
  if (row.max_views > 0 && row.view_count >= row.max_views) return undefined
  return { accountId: row.account_id, orderId: row.order_id, expiresAt: row.expires_at, maxViews: row.max_views, viewCount: row.view_count }
}

/** 分享页每次打开计数，用于访问次数限制 */
export function recordShareView(token: string): void {
  control.prepare('UPDATE shares SET view_count = view_count + 1 WHERE token = ?').run(token)
}

export interface LoginAttempt {
  count: number
  resetAt: number
  lockedUntil: number
}

/** 登录失败与登录页品牌探测限流持久化到控制库，重启服务后依然有效 */
export function getLoginAttempt(key: string): LoginAttempt | undefined {
  const row = control.prepare('SELECT count, reset_at, locked_until FROM login_attempts WHERE key = ?').get(key) as
    | { count: number; reset_at: number; locked_until: number }
    | undefined
  return row ? { count: row.count, resetAt: row.reset_at, lockedUntil: row.locked_until } : undefined
}

export function saveLoginAttempt(key: string, attempt: LoginAttempt): void {
  control.prepare(`
    INSERT INTO login_attempts (key, count, reset_at, locked_until) VALUES (?, ?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET count = excluded.count, reset_at = excluded.reset_at, locked_until = excluded.locked_until
  `).run(key, attempt.count, attempt.resetAt, attempt.lockedUntil)
}

export function deleteLoginAttempt(key: string): void {
  control.prepare('DELETE FROM login_attempts WHERE key = ?').run(key)
}

export function sweepLoginAttempts(now: number): void {
  control.prepare('DELETE FROM login_attempts WHERE locked_until <= ? AND reset_at <= ?').run(now, now)
}

export interface ShareExportRow {
  token: string
  order_id: number
  expires_at: string
  max_views: number
  view_count: number
  created_at: string
}

export function exportShares(accountId: number): ShareExportRow[] {
  return control.prepare('SELECT token, order_id, expires_at, max_views, view_count, created_at FROM shares WHERE account_id = ?')
    .all(accountId) as unknown as ShareExportRow[]
}

export function importShares(accountId: number, rows: ShareExportRow[]): number {
  control.prepare('DELETE FROM shares WHERE account_id = ?').run(accountId)
  const stmt = control.prepare(`
    INSERT OR REPLACE INTO shares (token, account_id, order_id, expires_at, max_views, view_count, created_at)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
  let count = 0
  for (const row of rows) {
    if (!row || typeof row.token !== 'string' || !row.token) continue
    stmt.run(row.token, accountId, Number(row.order_id) || 0, String(row.expires_at ?? ''), Number(row.max_views) || 0, Number(row.view_count) || 0, String(row.created_at ?? now()))
    count += 1
  }
  return count
}

/** 分享令牌只能访问其对应工单的媒体，不能跨工单读取同账户其他照片/签名 */
export function shareGrantsMedia(orderId: number, accountId: number, storedName: string): boolean {
  const account = getAccount(accountId)
  if (!account) return false
  const tenant = tenantFor(account)
  const row = tenant.db.prepare('SELECT 1 FROM order_media WHERE order_id = ? AND stored_name = ?').get(orderId, storedName)
  return Boolean(row)
}
