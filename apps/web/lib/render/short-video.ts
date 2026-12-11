import { spawn } from 'node:child_process'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { brandConfig } from '../refdata'
import { loadR2Config, presignDownload, putObject, renderKey } from '../r2'
import { downloadMedia } from '../video/media'
import type { VideoSegment } from '../ai/video-plan'

function run(args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    const child = spawn('ffmpeg', args, { stdio: ['ignore', 'ignore', 'pipe'] })
    let stderr = ''
    child.stderr.on('data', (chunk) => { stderr = `${stderr}${String(chunk)}`.slice(-3000) })
    child.once('error', reject)
    child.once('close', (code) => code === 0 ? resolve() : reject(new Error(`视频渲染失败（${code}）：${stderr.slice(-500)}`)))
  })
}

function assTime(seconds: number): string {
  const cs = Math.round(seconds * 100)
  return `${Math.floor(cs / 360000)}:${String(Math.floor(cs / 6000) % 60).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`
}

function assText(value: string): string {
  return value.replaceAll('\\', '／').replaceAll('{', '（').replaceAll('}', '）').replaceAll('\n', ' ')
}

function filterPath(value: string): string {
  return `'${value.replaceAll('\\', '/').replaceAll(':', '\\:').replaceAll("'", "\\'")}'`
}

export async function renderShortVideo(args: {
  tenantId: string; projectId: string; assets: { key: string; type: string }[]
  plan: VideoSegment[]; language: string; format?: 'vertical' | 'landscape'; coverSegment?: number; musicKey?: string
}): Promise<{ outputKey: string; coverKey: string }> {
  const cfg = await loadR2Config(args.tenantId)
  const work = await mkdtemp(join(tmpdir(), 'workbench-short-'))
  try {
    const landscape = args.format === 'landscape'
    const width = landscape ? 1920 : 1080
    const height = landscape ? 1080 : 1920
    const sources: string[] = []
    for (let index = 0; index < args.assets.length; index += 1) {
      const asset = args.assets[index]
      const response = await fetch(await presignDownload(cfg, asset.key, 900), { signal: AbortSignal.timeout(120_000) })
      if (!response.ok) throw new Error(`读取第 ${index + 1} 个素材失败`)
      const ext = asset.type.startsWith('video/') ? '.mp4' : '.jpg'
      const path = join(work, `source-${index}${ext}`)
      await writeFile(path, Buffer.from(await response.arrayBuffer()))
      sources.push(path)
    }

    const clips: string[] = []
    for (let index = 0; index < args.plan.length; index += 1) {
      const segment = args.plan[index]
      const asset = args.assets[segment.media_index]
      const source = sources[segment.media_index]
      if (!asset || !source) throw new Error(`第 ${index + 1} 段没有对应素材`)
      const clip = join(work, `clip-${String(index).padStart(2, '0')}.mp4`)
      const input = asset.type.startsWith('video/')
        ? ['-stream_loop', '-1', '-i', source]
        : ['-loop', '1', '-i', source]
      await run(['-hide_banner', '-loglevel', 'error', '-y', ...input, '-t', String(segment.seconds),
        '-vf', `scale=${width}:${height}:force_original_aspect_ratio=increase,crop=${width}:${height},setsar=1,fps=30`,
        '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '22', '-pix_fmt', 'yuv420p', clip])
      clips.push(clip)
    }
    const concatPath = join(work, 'clips.txt')
    await writeFile(concatPath, clips.map((clip) => `file '${clip}'`).join('\n'))
    const basePath = join(work, 'base.mp4')
    await run(['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', concatPath, '-c', 'copy', basePath])

    const font = args.language.toLowerCase().startsWith('ja') ? 'Noto Sans JP' : args.language.toLowerCase().startsWith('zh') ? 'Noto Sans SC' : 'Noto Sans'
    let cursor = 0
    const events = args.plan.flatMap((segment) => {
      const start = cursor; cursor += segment.seconds
      return [
        `Dialogue: 0,${assTime(start)},${assTime(cursor)},Title,,0,0,0,,${assText(segment.title)}`,
        `Dialogue: 0,${assTime(start)},${assTime(cursor)},Subtitle,,0,0,0,,${assText(segment.subtitle)}`,
        `Dialogue: 0,${assTime(start)},${assTime(cursor)},Body,,0,0,0,,${assText(segment.body || segment.subtitle)}`,
      ]
    })
    const assPath = join(work, 'captions.ass')
    const titleSize = landscape ? 76 : 84
    const subtitleSize = landscape ? 38 : 44
    const bodySize = landscape ? 34 : 40
    const side = landscape ? 110 : 72
    await writeFile(assPath, `[Script Info]\nScriptType: v4.00+\nPlayResX: ${width}\nPlayResY: ${height}\nWrapStyle: 2\n\n[V4+ Styles]\nFormat: Name,Fontname,Fontsize,PrimaryColour,SecondaryColour,OutlineColour,BackColour,Bold,Italic,Underline,StrikeOut,ScaleX,ScaleY,Spacing,Angle,BorderStyle,Outline,Shadow,Alignment,MarginL,MarginR,MarginV,Encoding\nStyle: Title,${font},${titleSize},&H00FFFFFF,&H00FFFFFF,&H99000000,&H44000000,-1,0,0,0,100,100,1,0,1,3,1,7,${side},${side},${landscape ? 82 : 170},1\nStyle: Subtitle,${font},${subtitleSize},&H00E8D8BD,&H00E8D8BD,&H99000000,&H44000000,0,0,0,0,100,100,1,0,1,2,0,7,${side},${side},${landscape ? 180 : 290},1\nStyle: Body,${font},${bodySize},&H00FFFFFF,&H00FFFFFF,&H99000000,&H99000000,0,0,0,0,100,100,0,0,3,1,0,2,${side},${side},${landscape ? 86 : 230},1\n\n[Events]\nFormat: Layer,Start,End,Style,Name,MarginL,MarginR,MarginV,Effect,Text\n${events.join('\n')}\n`)

    const bc = await brandConfig(args.tenantId)
    let logoPath: string | null = null
    if (bc.logoLight) {
      const response = await fetch(await presignDownload(cfg, bc.logoLight, 600))
      if (response.ok) { logoPath = join(work, 'logo.png'); await writeFile(logoPath, Buffer.from(await response.arrayBuffer())) }
    }
    const outputPath = join(work, 'final.mp4')
    if (logoPath) {
      await run(['-hide_banner', '-loglevel', 'error', '-y', '-i', basePath, '-i', logoPath,
        '-filter_complex', `[1:v]scale=${landscape ? 190 : 170}:-1[logo];[0:v][logo]overlay=W-w-${landscape ? 54 : 42}:${landscape ? 38 : 42},ass=${filterPath(assPath)}:fontsdir=${filterPath(join(process.cwd(), 'assets/fonts'))}`,
        '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', outputPath])
    } else {
      await run(['-hide_banner', '-loglevel', 'error', '-y', '-i', basePath,
        '-vf', `ass=${filterPath(assPath)}:fontsdir=${filterPath(join(process.cwd(), 'assets/fonts'))}`,
        '-an', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '21', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', outputPath])
    }
    const finalPath = join(work, 'with-music.mp4')
    let musicPath: string | undefined
    if (args.musicKey) {
      musicPath = join(work, 'music')
      await downloadMedia(await presignDownload(cfg, args.musicKey, 900), musicPath, 50 * 1024 * 1024)
    }
    const audioInput = musicPath ? ['-stream_loop', '-1', '-i', musicPath] : ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000']
    await run(['-hide_banner', '-loglevel', 'error', '-y', '-i', outputPath, ...audioInput,
      '-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-af', `volume=0.5,afade=t=in:d=1.2,afade=t=out:st=${Math.max(0, cursor - 2.4)}:d=2.4`,
      '-c:a', 'aac', '-ar', '48000', '-ac', '2', '-t', String(cursor), '-movflags', '+faststart', finalPath])
    const coverPath = join(work, 'cover.jpg')
    const coverIndex = Math.min(Math.max(args.coverSegment ?? 0, 0), args.plan.length - 1)
    const coverAt = args.plan.slice(0, coverIndex).reduce((sum, segment) => sum + segment.seconds, 0) + 0.5
    await run(['-hide_banner', '-loglevel', 'error', '-y', '-ss', String(coverAt), '-i', outputPath, '-frames:v', '1', '-q:v', '2', coverPath])
    const outputKey = renderKey(args.tenantId, args.projectId, landscape ? 'youtube-landscape.mp4' : 'social-vertical.mp4')
    const coverKey = renderKey(args.tenantId, args.projectId, landscape ? 'youtube-landscape-cover.jpg' : 'social-vertical-cover.jpg')
    await Promise.all([
      putObject(cfg, outputKey, await readFile(finalPath), 'video/mp4'),
      putObject(cfg, coverKey, await readFile(coverPath), 'image/jpeg'),
    ])
    return { outputKey, coverKey }
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => {})
  }
}
