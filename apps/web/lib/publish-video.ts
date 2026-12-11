import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadR2Config, presignDownload, publicUrl, putObject, renderKey } from './r2'

function runFfmpeg(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] })
    let error = ''
    child.stderr.on('data', (chunk) => { error = `${error}${String(chunk)}`.slice(-4000) })
    child.once('error', reject)
    child.once('close', (code) => code === 0 ? resolve() : reject(new Error(`视频合成失败（ffmpeg ${code}）：${error.slice(-600)}`)))
  })
}

/**
 * 成品图轮播：每页 3.5 秒、页间 0.5 秒淡化、轻微推近。
 * 旧版是 concat demuxer 硬切 + 黑边，TikTok 上看就是一摞幻灯片。
 * 底色用品牌深色而不是纯黑，横图/方图放进竖版画布时边框才不突兀。
 */
export async function buildSlideshow(images: string[], output: string, width: number, height: number): Promise<void> {
  const hold = 3.5, fade = 0.5
  const frames = Math.round(hold * 30)
  const inputs = images.flatMap((p) => ['-i', p])
  const fit = `scale=${Math.round(width * 1.2)}:${Math.round(height * 1.2)}:force_original_aspect_ratio=decrease,pad=${Math.round(width * 1.2)}:${Math.round(height * 1.2)}:(ow-iw)/2:(oh-ih)/2:color=0x0d3b3b,setsar=1`
  const push = `zoompan=z='1+0.05*on/${frames + 15}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${frames + 15}:s=${width}x${height}:fps=30`
  let chain = images.map((_, i) => `[${i}:v]${fit},${push},format=yuv420p,settb=1/30,setpts=PTS-STARTPTS[v${i}]`).join(';')
  let last = 'v0'
  for (let i = 1; i < images.length; i++) {
    const out = i === images.length - 1 ? 'vout' : `x${i}`
    chain += `;[${last}][v${i}]xfade=transition=fade:duration=${fade}:offset=${(i * hold - (i - 1) * fade - fade).toFixed(3)}[${out}]`
    last = out
  }
  if (images.length === 1) chain += ';[v0]null[vout]'
  const total = images.length * hold - (images.length - 1) * fade
  await runFfmpeg([
    '-hide_banner', '-loglevel', 'error', '-y', ...inputs, '-filter_complex', chain, '-map', '[vout]',
    '-t', total.toFixed(3), '-r', '30', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '20', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', output,
  ])
}

/** 把已审核的成品图做成无声轮播视频；不改图中文字，也不让视频模型重新生成画面。 */
export async function ensurePublishVideo(args: {
  tenantId: string
  contentId: string
  accountId: string
  imageKeys: string[]
  width: number
  height: number
}): Promise<string> {
  const cfg = await loadR2Config(args.tenantId)
  const key = renderKey(args.tenantId, args.contentId, `${args.accountId}-postiz.mp4`)
  const work = await mkdtemp(join(tmpdir(), 'workbench-video-'))
  try {
    const localImages: string[] = []
    for (let index = 0; index < args.imageKeys.length; index += 1) {
      // 审核中的成品仍在私有桶；短时签名只供本次服务器下载，不提前公开草稿。
      const source = await presignDownload(cfg, args.imageKeys[index], 600)
      const response = await fetch(source, { signal: AbortSignal.timeout(60_000) })
      if (!response.ok) throw new Error(`读取第 ${index + 1} 张成品图失败`)
      const path = join(work, `page-${String(index + 1).padStart(2, '0')}.img`)
      await writeFile(path, Buffer.from(await response.arrayBuffer()))
      localImages.push(path)
    }
    const outputPath = join(work, 'publish.mp4')
    await buildSlideshow(localImages, outputPath, args.width, args.height)
    await putObject(cfg, key, await readFile(outputPath), 'video/mp4', true)
    const url = publicUrl(cfg, key)
    if (!url) throw new Error('发布视频已生成，但公开地址未配置')
    return url
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {})
  }
}
