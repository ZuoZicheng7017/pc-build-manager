import fs from 'node:fs'
import path from 'node:path'
import { UPLOAD_DIR } from './db'
import { currentTenant } from './context'
import { HttpError } from './http'
import { logger } from './logger'

export function resolveUpload(storedName: string): string {
  const root = path.resolve(UPLOAD_DIR)
  const target = path.resolve(root, storedName)
  if (target !== root && !target.startsWith(root + path.sep)) {
    throw new HttpError(400, '非法的文件路径')
  }
  return target
}

export function removeUpload(storedName: string): void {
  try {
    fs.unlinkSync(resolveUpload(storedName))
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') logger.warn('[media] 删除文件失败', { storedName, error: String(err) })
  }
}

export function ensureMonthDir(): { month: string; dir: string } {
  const d = new Date()
  const tenant = currentTenant()
  const localMonth = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`
  const accountPrefix = tenant && path.resolve(tenant.uploadDir) !== path.resolve(UPLOAD_DIR)
    ? `accounts/${tenant.accountId}`
    : ''
  const month = accountPrefix ? `${accountPrefix}/${localMonth}` : localMonth
  const dir = path.join(UPLOAD_DIR, month)
  fs.mkdirSync(dir, { recursive: true })
  return { month, dir }
}

export const MIME_EXT: Record<string, string> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/heic': 'heic',
  'image/heif': 'heif',
  'video/mp4': 'mp4',
  'video/quicktime': 'mov',
  'video/webm': 'webm',
  'video/x-matroska': 'mkv',
  'video/x-m4v': 'm4v',
}

export function mimeFromName(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? ''
  const entry = Object.entries(MIME_EXT).find(([, e]) => e === ext)
  return entry ? entry[0] : ''
}

export function extFromMime(mime: string): string {
  return MIME_EXT[mime] ?? ''
}

/** 通过文件头魔数识别真实媒体类型，防止伪造 Content-Type 上传脚本或 SVG */
export function sniffMediaMime(head: Buffer): string | null {
  if (head.length < 12) return null
  if (head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff) return 'image/jpeg'
  if (head.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png'
  const ascii = (start: number, end: number) => head.subarray(start, end).toString('latin1')
  if (ascii(0, 6) === 'GIF87a' || ascii(0, 6) === 'GIF89a') return 'image/gif'
  if (ascii(0, 4) === 'RIFF' && ascii(8, 12) === 'WEBP') return 'image/webp'
  if (head.subarray(0, 4).equals(Buffer.from([0x1a, 0x45, 0xdf, 0xa3]))) return 'video/webm'
  if (ascii(4, 8) === 'ftyp') {
    const brand = ascii(8, 12)
    if (/^(heic|heix|hevc|heim|heis|heif|mif1|msf1)/.test(brand)) return 'image/heic'
    if (brand.startsWith('qt')) return 'video/quicktime'
    if (brand.startsWith('M4V')) return 'video/x-m4v'
    return 'video/mp4'
  }
  return null
}

export function fmtCents(cents: number): string {
  return (cents / 100).toFixed(2)
}
