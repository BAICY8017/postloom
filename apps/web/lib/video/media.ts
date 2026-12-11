import { spawn } from 'node:child_process'
import { createWriteStream } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { join } from 'node:path'
import { loadR2Config, presignDownload } from '../r2'
import type { VideoAsset } from './types'

export function mediaCommand(binary: 'ffmpeg' | 'ffprobe', args: string[], timeout = 180_000): Promise<string> {
  return new Promise((resolve, reject) => {
    // VIDEO_PROFILE=1 时记每条命令耗时，排「为什么这么慢」用；只打印输出文件名，不打印签名地址
    const started = Date.now()
    const label = process.env.VIDEO_PROFILE ? `${binary} … ${String(args.at(-1)).split('/').pop()}` : ''
    const child = spawn(binary, args, { stdio: ['ignore', 'pipe', 'pipe'] })
    let output = ''
    const timer = setTimeout(() => { child.kill('SIGKILL'); reject(new Error('视频处理超时，请换较短的素材重试')) }, timeout)
    child.stdout.on('data', (part) => { output = (output + String(part)).slice(-100000) })
    // 不回传命令输出，避免签名地址或本机路径进入错误页面；排障时（VIDEO_PROFILE）只打到日志
    let errTail = ''
    if (label) child.stderr.on('data', (part) => { errTail = (errTail + String(part)).slice(-3000) })
    else child.stderr.resume()
    child.once('error', () => { clearTimeout(timer); reject(new Error('视频处理工具不可用')) })
    child.once('close', (code) => {
      clearTimeout(timer)
      if (label) console.log(`[video] ${label} ${((Date.now() - started) / 1000).toFixed(1)}s${code ? ` exit=${code}\n${errTail}` : ''}`)
      code === 0 ? resolve(output) : reject(new Error('无法处理该媒体文件，请确认视频可以正常播放'))
    })
  })
}

export async function downloadMedia(url: string, path: string, maxBytes = 500 * 1024 * 1024) {
  const response = await fetch(url, { signal: AbortSignal.timeout(180_000) })
  if (!response.ok || !response.body) throw new Error('读取素材失败，请稍后重试')
  let bytes = 0
  await pipeline(Readable.fromWeb(response.body as never), new Transform({
    transform(chunk, _encoding, callback) {
      bytes += chunk.length
      callback(bytes > maxBytes ? new Error('素材文件过大') : null, chunk)
    },
  }), createWriteStream(path))
}

export async function prepareMedia(tenantId: string, assets: VideoAsset[], work: string) {
  const cfg = await loadR2Config(tenantId)
  const prepared: { asset: VideoAsset; path: string; frames: { at: number; base64: string }[] }[] = []
  for (const [index, asset] of assets.entries()) {
    const path = join(work, `source-${index}`)
    await downloadMedia(await presignDownload(cfg, asset.key, 900), path)
    const info = JSON.parse(await mediaCommand('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', path]))
    const stream = info.streams?.find((s: { codec_type: string }) => s.codec_type === 'video')
    if (!stream) throw new Error(`第 ${index + 1} 个素材没有可用画面`)
    const duration = asset.type.startsWith('video/') ? Number(info.format?.duration) : 30
    if (!Number.isFinite(duration) || duration < 0.5 || duration > 36000) throw new Error('素材时长无效，请使用 0.5 秒至 10 小时内的视频')
    const frames: { at: number; base64: string }[] = []
    for (const [frame, fraction] of [0.12, 0.42, 0.72].entries()) {
      const at = asset.type.startsWith('video/') ? Math.max(0, (duration - 0.5) * fraction) : 0
      const thumbnail = join(work, `frame-${index}-${frame}.jpg`)
      await mediaCommand('ffmpeg', ['-v', 'error', '-ss', String(at), '-i', path, '-frames:v', '1', '-vf', 'scale=448:-2', '-y', thumbnail])
      frames.push({ at, base64: (await readFile(thumbnail)).toString('base64') })
      if (!asset.type.startsWith('video/')) break
    }
    prepared.push({ asset: { ...asset, duration, width: Number(stream.width), height: Number(stream.height) }, path, frames })
  }
  return prepared
}
