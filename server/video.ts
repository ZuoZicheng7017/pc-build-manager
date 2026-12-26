import { spawn } from 'node:child_process'
import fs from 'node:fs'
import ffmpegInstaller from '@ffmpeg-installer/ffmpeg'
import { db, nowIso } from './db'
import type { Tenant } from './context'
import { runWithTenant } from './context'
import { removeUpload, resolveUpload } from './helpers'
import { logger } from './logger'

function binary(): string {
  const configured = process.env.FFMPEG_PATH
  if (configured && fs.existsSync(configured)) return configured
  return ffmpegInstaller.path
}

export function hasFfmpeg(): boolean {
  try {
    return fs.existsSync(binary())
  } catch {
    return false
  }
}

/**
 * 手机视频常见 HEVC/H.265、MOV、10-bit HDR，Chrome/Edge 往往只能播放声音。
 * 统一转成 H.264 + AAC 的 MP4，保证 Windows / Android / iPhone 都能播放。
 */
export function transcodeVideo(input: string, output: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const args = [
      '-y',
      '-loglevel', 'error',
      '-i', input,
      '-map', '0:v:0',
      '-map', '0:a:0?',
      '-vf', "scale=w='min(1920,iw)':h=-2",
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '23',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac',
      '-b:a', '128k',
      '-movflags', '+faststart',
      '-max_muxing_queue_size', '1024',
      output,
    ]
    const child = spawn(binary(), args, { windowsHide: true })
    let stderr = ''
    const timer = setTimeout(() => {
      child.kill()
      reject(new Error('视频转码超时（超过 10 分钟）'))
    }, 10 * 60 * 1000)
    child.stderr.on('data', (chunk) => { stderr += chunk.toString() })
    child.on('error', (err) => {
      clearTimeout(timer)
      reject(err)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code === 0) resolve()
      else reject(new Error(stderr.slice(-800) || `ffmpeg 退出码 ${code}`))
    })
  })
}

/**
 * 视频转码异步队列：上传请求立即返回，后台单并发顺序转码并更新媒体状态。
 * 保留请求时的租户上下文，避免异步任务丢失账户隔离。
 */
const queue: (() => Promise<void>)[] = []
const scheduled = new Set<number>()
let running = false

export interface VideoTranscodeJob {
  mediaId: number
  tenant: Tenant
  originalStored: string
  convertedStored: string
  originalFileName: string
}

export function queueVideoTranscode(job: VideoTranscodeJob): void {
  if (scheduled.has(job.mediaId)) return
  scheduled.add(job.mediaId)
  queue.push(async () => {
    try {
      const original = resolveUpload(job.originalStored)
      const converted = resolveUpload(job.convertedStored)
      runWithTenant(job.tenant, () => {
        db.prepare("UPDATE order_media SET transcode_status = 'processing' WHERE id = ?").run(job.mediaId)
      })
      await transcodeVideo(original, converted)
      runWithTenant(job.tenant, () => {
        const row = db.prepare('SELECT order_id FROM order_media WHERE id = ?').get(job.mediaId) as { order_id: number } | undefined
        if (!row) {
          removeUpload(job.convertedStored)
          return
        }
        const baseName = job.originalFileName.replace(/\.[^.]+$/, '') || 'video'
        db.prepare(`
          UPDATE order_media SET stored_name = ?, file_name = ?, mime = 'video/mp4', size = ?,
            transcode_status = 'done', transcode_error = '' WHERE id = ?
        `).run(job.convertedStored, `${baseName}.mp4`, fs.statSync(converted).size, job.mediaId)
        removeUpload(job.originalStored)
        db.prepare('INSERT INTO order_logs (order_id, action, detail, operator, created_at) VALUES (?, ?, ?, ?, ?)')
          .run(row.order_id, '视频转码完成', '已转换为 H.264 MP4', '系统', nowIso())
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : '转码失败'
      logger.error('[video transcode]', { error: err instanceof Error ? err.message : String(err) })
      try { removeUpload(job.convertedStored) } catch { /* ignore */ }
      runWithTenant(job.tenant, () => {
        db.prepare("UPDATE order_media SET transcode_status = 'failed', transcode_error = ? WHERE id = ?")
          .run(message.slice(0, 300), job.mediaId)
      })
    } finally {
      scheduled.delete(job.mediaId)
    }
  })
  void drainQueue()
}

async function drainQueue(): Promise<void> {
  if (running) return
  running = true
  while (queue.length > 0) {
    const task = queue.shift()!
    try { await task() } catch (err) { logger.error('[video queue]', { error: err instanceof Error ? err.message : String(err) }) }
  }
  running = false
}
