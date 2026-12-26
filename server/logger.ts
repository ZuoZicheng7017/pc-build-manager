import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR } from './db'

/** 按天切分 JSON Lines 日志，支持 LOG_LEVEL 级别开关与 LOG_RETENTION_DAYS 保留天数 */

export type LogLevel = 'error' | 'warn' | 'info' | 'debug'

const LEVELS: Record<LogLevel, number> = { error: 0, warn: 1, info: 2, debug: 3 }
const LOG_DIR = process.env.LOG_DIR || path.join(DATA_DIR, 'logs')
const RETENTION_DAYS = Math.max(1, Number(process.env.LOG_RETENTION_DAYS || 14) || 14)
const TO_FILE = process.env.LOG_TO_FILE !== '0'
const FILE_LIMIT = 10 * 1024 * 1024
let minLevel: LogLevel = readLevel(process.env.LOG_LEVEL || 'info')

function readLevel(value: string): LogLevel {
  const v = value.trim().toLowerCase()
  return v === 'error' || v === 'warn' || v === 'info' || v === 'debug' ? v : 'info'
}

export function setLogLevel(level: string): void {
  minLevel = readLevel(level)
}

export function logLevel(): LogLevel {
  return minLevel
}

export function logDir(): string {
  return LOG_DIR
}

function dayFile(date = new Date()): string {
  const day = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
  return path.join(LOG_DIR, `pcbm-${day}.log`)
}

function appendFile(line: string): void {
  if (!TO_FILE) return
  try {
    fs.mkdirSync(LOG_DIR, { recursive: true })
    const file = dayFile()
    let size = 0
    try { size = fs.statSync(file).size } catch { /* 新文件 */ }
    const suffix = size > FILE_LIMIT ? `.${Date.now()}` : ''
    fs.appendFile(`${file}${suffix}`, line + '\n', 'utf8', (err) => {
      if (err) console.error('[logger] 写入日志文件失败', err.message)
    })
  } catch (err) {
    console.error('[logger] 准备日志文件失败', err)
  }
}

export function log(level: LogLevel, message: string, meta?: Record<string, unknown>): void {
  if (LEVELS[level] > LEVELS[minLevel]) return
  const text = message.length > 2000 ? message.slice(0, 2000) + '…' : message
  const line = JSON.stringify({
    ts: new Date().toISOString(),
    level,
    message: text,
    ...(meta ? { meta } : {}),
  })
  if (level === 'error') console.error(`[${level}] ${text}`)
  else if (level === 'warn') console.warn(`[${level}] ${text}`)
  else if (level === 'debug') return // debug 仅写文件，避免刷屏
  else console.log(text)
  appendFile(line)
}

export const logger = {
  error: (message: string, meta?: Record<string, unknown>) => log('error', message, meta),
  warn: (message: string, meta?: Record<string, unknown>) => log('warn', message, meta),
  info: (message: string, meta?: Record<string, unknown>) => log('info', message, meta),
  debug: (message: string, meta?: Record<string, unknown>) => log('debug', message, meta),
}

/** 删除超过保留期（且非今天）的按天日志，启动时与每小时各执行一次 */
export function rotateLogs(): number {
  if (!TO_FILE || !fs.existsSync(LOG_DIR)) return 0
  const cutoff = Date.now() - RETENTION_DAYS * 24 * 60 * 60 * 1000
  let removed = 0
  try {
    for (const name of fs.readdirSync(LOG_DIR)) {
      if (!/^pcbm-\d{4}-\d{2}-\d{2}(\.\d+)?\.log$/.test(name)) continue
      const file = path.join(LOG_DIR, name)
      try {
        if (fs.statSync(file).mtimeMs < cutoff) {
          fs.unlinkSync(file)
          removed += 1
        }
      } catch { /* ignore */ }
    }
  } catch { /* ignore */ }
  return removed
}

export function startLogRotation(): void {
  rotateLogs()
  const timer = setInterval(rotateLogs, 60 * 60 * 1000)
  timer.unref()
}
