// ============================================================
// 30 秒海报视频渲染
//
// 这一版重排了合成顺序，也重做了版面：
//
// 快：旧流程「每幕各编一条 → 逐对 xfade 再编一条」，第 k 次拼接要把
//    前 k 幕整段重编，五幕加片头封底一共要编码约 140 秒的画面才能得到
//    30 秒成片。现在分两步：每幕用 ultrafast 出一条中间片（只为了把
//    大素材解码和取景、叠字做掉，编码本身很便宜），再用【一次】
//    filter_complex 把所有中间片 xfade 串起来、混音、出成片。编码量
//    从 ~140 秒降到 ~36 + 30 秒，而且仍然不会同时打开七个 4K 解码器 ——
//    这台 1 GB 内存上限的容器承受不了那种做法。
//
// 美：版面和图文海报（poster-series）同一套骨架 —— 刊头 logo ＋ 品牌名、
//    金线眉标、按品牌字体方案的大标题（中文走 typeset 的标点优先断行，
//    不再出现「慢一點，剛 / 剛好」）、底部关键词条。照片类素材加缓慢
//    推近，文字淡入上浮 0.6 秒 —— 静止的字压在静止的图上就是 PPT。
//
// 文字、logo 全部由程序叠加，和图文一样不让模型画。
// ============================================================
import satori from 'satori'
import { Resvg } from '@resvg/resvg-js'
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { getFonts, FAMILY, DISPLAY, type Lang, type FontScheme } from '../render/fonts'
import { box, txt, visualWidth, type El } from '../render/primitives'
import { layoutTitle } from '../render/typeset'
import { mediaCommand, type prepareMedia } from './media'
import { loopStart, type PosterScene, type PosterStyle } from './types'
import { normalizePosterOptions, posterTimeline, type PosterOptions } from './options'
import type { PosterCover } from './cover'

const W = 1080, H = 1920
/** 版面单位：画面宽度的 1%。所有尺寸按它走，换分辨率不用重排 */
const U = W / 100
// 手机端会叠导航、右侧互动栏和展开前的正文；按两平台共用的保守区域排字，
// 不能再用导出画布的四边当作可阅读区域。
const SAFE = { left: 120, right: 240, top: 260, bottom: 560 }
const TEXT_W = W - SAFE.left - SAFE.right
/** 照片类素材的推近幅度与中间片质量 */
const PUSH_IN = 0.07
const INTERMEDIATE = ['-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '16', '-pix_fmt', 'yuv420p', '-r', '30', '-an']
/** 文字淡入时长（秒） */
const FADE = 0.6
// 照片常带 full-range 标记；只写 format=yuv420p 仍会编码成 yuvj420p。
// 真正转换像素范围再标记，避免照片/视频混剪时亮度跳变或平台兼容性不一致。
const OUTPUT_PIXELS = 'scale=in_range=auto:out_range=tv,format=yuv420p,setparams=range=limited'

export interface VideoBrand {
  /** 压在照片上的浅色 logo（已抠白底） */
  logo?: Buffer | null
  /** 纸面版式用的深色 logo */
  logoDark?: Buffer | null
  name?: string
  /** 底部关键词条：安全省心 | 资源整合 … */
  keywords?: string
  gold?: string
  website?: string
  fontScheme?: FontScheme
}

type Media = Awaited<ReturnType<typeof prepareMedia>>

const langOf = (language: string): Lang =>
  language === 'zh-TW' || language === 'zh-HK' ? 'zh-TW' : language.startsWith('zh') ? 'zh-CN' : language.startsWith('ja') ? 'ja' : 'en'
const isLatin = (s: string) => /\p{Script=Latin}/u.test(s) && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(s)

/** 品牌强调色压在照片上要可读：向白混 30%，不改色相 */
function readableGold(value: string | undefined, onDark: boolean): string {
  const m = /^#([0-9a-f]{6})$/i.exec(value ?? '')
  if (!m) return onDark ? '#e5cfab' : '#94774e'
  const rgb = [0, 2, 4].map((i) => parseInt(m[1].slice(i, i + 2), 16))
  const target = onDark ? 255 : 0
  return `#${rgb.map((c) => Math.round(c * 0.7 + target * 0.3).toString(16).padStart(2, '0')).join('')}`
}

/**
 * 段落排版：按字符宽度估算折行，装不下就缩字号。
 * 标题不用它 —— 标题要按标点和词边界断，见 fitTitle。
 */
function textLayout(text: string, width: number, height: number, base: number, minimum: number, lineHeight: number) {
  const units = (value: string) => [...value].reduce((n, c) => n + (/[^\x00-\x7F]/.test(c) ? 1 : /[MW@]/.test(c) ? 1 : /[A-Z]/.test(c) ? .8 : /[il.,!\s]/.test(c) ? .35 : .66), 0)
  const tokens = text.replace(/\s+/g, ' ').match(/[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*|[^\x00-\x7F]|\s+|./gu) ?? []
  for (let size = base; size >= minimum; size -= 2) {
    const max = width / size * .94, lines: string[] = []
    let line = ''
    for (const token of tokens) {
      if (line && units(line + token) > max) { lines.push(line.trim()); line = '' }
      for (const char of token) {
        if (units(line + char) > max && line) { lines.push(line.trim()); line = '' }
        line += char
      }
    }
    if (line.trim()) lines.push(line.trim())
    if (lines.length * size * lineHeight <= height) return { size, lines }
  }
  throw new Error('海报文字过长，请缩短标题或展开说明后重新合成')
}

/**
 * 标题：先按标点/词边界分行（typeset），再按可用宽度定字号。
 * 字号先定、行数后算的旧做法会把「海报大字」按小字号断行、按大字号渲染，直接顶破版心。
 */
function fitTitle(text: string, width: number, base: number, minimum: number, maxRows: number) {
  const t = text.trim()
  const layout = layoutTitle(t, width / base * 0.96, maxRows)
  let size = base * layout.scale
  const widest = Math.max(...layout.lines.map(visualWidth), 0.1)
  if (widest * size > width) size = width / widest
  size = Math.max(minimum, Math.floor(size))
  return { size, lines: layout.lines.length ? layout.lines : [t] }
}

/** 刊头：logo ＋ 竖发丝线 ＋ 品牌名。和图文海报同一套 */
function masthead(brand: VideoBrand, onDark: boolean, gold: string, centered = false): El {
  const logo = onDark ? brand.logo : (brand.logoDark ?? null)
  const ink = onDark ? '255,255,255' : '24,60,56'
  const shadow = onDark ? '0 2px 10px rgba(0,0,0,.5)' : 'none'
  return box({
    position: 'absolute', left: SAFE.left, top: SAFE.top, width: TEXT_W,
    alignItems: 'center', justifyContent: centered ? 'center' : 'flex-start',
  }, [
    ...(logo ? [{
      type: 'img',
      props: { src: `data:image/png;base64,${logo.toString('base64')}`, style: { height: 5.8 * U, objectFit: 'contain' } },
    } as El] : [box({ width: 4 * U, height: 4 * U, borderRadius: 99, background: gold }, [])]),
    ...(brand.name ? [
      box({ width: 1, height: 3.8 * U, marginLeft: 2 * U, marginRight: 2 * U, background: `rgba(${ink},0.36)` }, []),
      txt({ fontFamily: DISPLAY, fontWeight: 600, fontSize: 3 * U, letterSpacing: 0.34 * U, color: `rgba(${ink},0.94)`, textShadow: shadow }, brand.name),
    ] : []),
  ])
}

/** 眉标：金色短线 ＋ 宽字距小字 */
function eyebrow(text: string, onDark: boolean, gold: string, centered = false): El | null {
  const s = text.trim().slice(0, 40)
  if (!s) return null
  const ink = onDark ? 'rgba(255,255,255,.92)' : 'rgba(24,60,56,.82)'
  const size = Math.min(2.6 * U, (TEXT_W - (centered ? 0 : 9 * U)) / (visualWidth(s) + s.length * 0.12))
  return box({ alignItems: 'center', gap: 1.6 * U, marginBottom: 2.8 * U, justifyContent: centered ? 'center' : 'flex-start' }, [
    ...(centered ? [] : [box({ width: 6 * U, height: 0.34 * U, background: gold }, [])]),
    txt({ fontSize: size, letterSpacing: size * 0.12, fontWeight: 600, color: ink, textShadow: onDark ? '0 2px 10px rgba(0,0,0,.5)' : 'none', whiteSpace: 'pre' }, s),
  ])
}

/** 底栏关键词条：词与词之间细竖线，右侧幕序 */
function tagline(brand: VideoBrand, onDark: boolean, centered = false): El | null {
  const ink = onDark ? '255,255,255' : '24,60,56'
  if (!brand.website) return null
  return box({
    position: 'absolute', left: SAFE.left, width: TEXT_W, bottom: SAFE.bottom, flexDirection: 'column',
  }, [
    box({ height: 1, alignSelf: 'stretch', background: `rgba(${ink},${onDark ? 0.38 : 0.2})`, marginBottom: 2.4 * U }, []),
    box({ alignItems: 'center', justifyContent: centered ? 'center' : 'flex-start' }, [
      // 小屏微字关键词条既难读又挤占正文，保留一行联系网址即可。
      txt({ fontFamily: DISPLAY, fontWeight: 600, fontSize: 2.8 * U, letterSpacing: 0.14 * U, color: `rgba(${ink},0.88)` }, brand.website),
    ]),
  ])
}

async function rasterize(tree: El, language: string, scheme?: FontScheme): Promise<Buffer> {
  const t0 = Date.now()
  const svg = await satori(tree as never, { width: W, height: H, fonts: await getFonts(langOf(language), scheme ?? 'serif') as never })
  const t1 = Date.now()
  const png = Buffer.from(new Resvg(svg).render().asPng())
  if (process.env.VIDEO_PROFILE) console.log(`[video] overlay satori ${t1 - t0}ms resvg ${Date.now() - t1}ms`)
  return png
}

/** 压暗层：每幕在文字【下面】压，所以放在中间片阶段；放到最后一步会把文字一起压灰 */
export async function scrimOverlay(style: PosterStyle, language: string): Promise<Buffer> {
  const cinema = style === 'cinema'
  const tint = '7,14,16'
  const tree = box({ width: W, height: H, position: 'relative' }, style === 'frame' ? [] : [
    // 居中版式整幅轻压一层，否则标题落在画面最花的地方无处可躲
    ...(cinema ? [box({ position: 'absolute', left: 0, top: 0, width: W, height: H, background: `rgba(${tint},0.26)` }, [])] : []),
    box({ position: 'absolute', left: 0, top: 0, width: W, height: H * (cinema ? 0.46 : 0.58),
      background: `linear-gradient(180deg,rgba(${tint},${cinema ? 0.5 : 0.68}) 0%,rgba(${tint},${cinema ? 0.2 : 0.28}) 52%,rgba(${tint},0) 100%)` }, []),
    // 说明移到手机安全区后，旧底部渐变已够不到正文；直接跟随正文区域托住白字。
    box({ position: 'absolute', left: 0, top: H - SAFE.bottom - 90 - 340, width: W, height: 480,
      background: 'linear-gradient(180deg,rgba(6,12,13,0) 0%,rgba(6,12,13,0.62) 25%,rgba(6,12,13,0.62) 75%,rgba(6,12,13,0) 100%)' }, []),
    box({ position: 'absolute', left: 0, bottom: 0, width: W, height: H * 0.4,
      background: `linear-gradient(0deg,rgba(6,12,13,0.8) 0%,rgba(6,12,13,0.36) 58%,rgba(6,12,13,0) 100%)` }, []),
  ])
  return rasterize(tree, language)
}

/** 版式的静态部分：发丝框、刊头、关键词条。整条片子最后压一次，转场时不会跟着文字闪 */
export async function chromeOverlay(style: PosterStyle, language: string, brand: VideoBrand = {}): Promise<Buffer> {
  const paper = style === 'frame'
  const cinema = style === 'cinema'
  const onDark = !paper
  const gold = readableGold(brand.gold, onDark)
  const tree = box({ width: W, height: H, position: 'relative', fontFamily: FAMILY }, [
    // 装裱：杂志与纸面都有四边内缩的发丝框；电影版式靠留白
    ...(cinema ? [] : [box({
      position: 'absolute', left: 3 * U, top: 3 * U, width: W - 6 * U, height: H - 6 * U,
      borderWidth: 1, borderStyle: 'solid', borderColor: onDark ? 'rgba(255,255,255,.4)' : 'rgba(24,60,56,.28)',
    }, [])]),
    masthead(brand, onDark, gold, cinema),
    ...((t) => t ? [t] : [])(tagline(brand, onDark, cinema)),
  ])
  return rasterize(tree, language, brand.fontScheme)
}

/**
 * 分幕文字：眉标、标题、金线、说明。背景透明，由 ffmpeg 压在画面上，
 * 转场前淡出、转场后淡入 —— 两幕文字在交叉溶解里叠在一起是最难看的一瞬。
 */
export async function posterOverlay(
  scene: PosterScene, style: PosterStyle, language: string, _index: number,
  brand: VideoBrand = {}, _total = 0,
): Promise<Buffer> {
  const paper = style === 'frame'
  const cinema = style === 'cinema'
  const onDark = !paper
  const ink = paper ? '#183c38' : '#ffffff'
  const soft = paper ? 'rgba(24,60,56,.72)' : 'rgba(255,255,255,.86)'
  const gold = readableGold(brand.gold, onDark)
  const shadow = onDark ? '0 2px 14px rgba(0,0,0,.55)' : 'none'
  const latin = isLatin(scene.title)
  const titleFamily = latin ? DISPLAY : FAMILY

  // 标题字号：杂志 11u、电影 9.6u、纸面 7u；纸面下方空间有限，最多两行
  const title = fitTitle(scene.title, TEXT_W - 16, paper ? 6 * U : cinema ? 9 * U : 10 * U, 5 * U, paper ? 2 : 3)
  const body = textLayout(scene.body, TEXT_W - 16, 210, 4.2 * U, 3.4 * U, 1.5)
  const lineOf = (line: string) => txt({
    fontFamily: titleFamily, fontWeight: cinema ? 600 : 800, fontSize: title.size, lineHeight: 1.18,
    letterSpacing: (cinema ? 0.12 : 0.03) * U, color: ink, textShadow: shadow, whiteSpace: 'pre',
    ...(cinema ? { textAlign: 'center', alignSelf: 'center' } : {}),
  }, line)

  const titleBlock = box({
    position: 'absolute', left: SAFE.left, width: TEXT_W, flexDirection: 'column',
    alignItems: cinema ? 'center' : 'flex-start',
    ...(paper ? { top: 820 } : cinema ? { top: 490 } : { top: 390 }),
  }, [
    ...((e) => e ? [e] : [])(eyebrow(scene.subtitle, onDark, gold, cinema)),
    ...title.lines.map(lineOf),
    box({ width: 8 * U, height: 0.34 * U, background: gold, marginTop: 3 * U, ...(cinema ? { alignSelf: 'center' } : {}) }, []),
  ])

  const bodyBlock = box({
    position: 'absolute', left: SAFE.left, width: TEXT_W, flexDirection: 'column',
    alignItems: cinema ? 'center' : 'flex-start',
    bottom: SAFE.bottom + 90,
  }, body.lines.map((line) => txt({
    fontSize: body.size, lineHeight: 1.5, fontWeight: 400, color: soft, textShadow: shadow, whiteSpace: 'pre',
    ...(cinema ? { textAlign: 'center' } : {}),
  }, line)))

  const tree = box({ width: W, height: H, position: 'relative', fontFamily: FAMILY, color: ink }, [titleBlock, bodyBlock])
  return rasterize(tree, language, brand.fontScheme)
}

/** 封面（片头）文字：只有大标题与副标题，居中或靠上；压暗与刊头由 chrome 统一压 */
export async function coverOverlay(cover: PosterCover, style: PosterStyle, language: string, brand: VideoBrand = {}): Promise<Buffer> {
  const gold = readableGold(brand.gold, true)
  const latin = isLatin(cover.title)
  const center = cover.position === 'center'
  const title = fitTitle(cover.title, TEXT_W - 16, 11 * U, 5.6 * U, 3)
  const subtitle = cover.subtitle.trim() ? textLayout(cover.subtitle, TEXT_W - 16, 16 * U, 4 * U, 3.2 * U, 1.45) : null
  const tree = box({ width: W, height: H, position: 'relative', color: '#fff', fontFamily: FAMILY }, [
    box({
      position: 'absolute', left: SAFE.left, width: TEXT_W, flexDirection: 'column', alignItems: center ? 'center' : 'flex-start',
      ...(center ? { top: 380, height: 850, justifyContent: 'center' } : { top: 390 }),
    }, [
      ...title.lines.map((line) => txt({
        fontFamily: latin ? DISPLAY : FAMILY, fontWeight: 800, fontSize: title.size, lineHeight: 1.16,
        letterSpacing: 0.04 * U, textShadow: '0 3px 18px rgba(0,0,0,.55)', whiteSpace: 'pre',
        ...(center ? { textAlign: 'center' } : {}),
      }, line)),
      box({ width: 9 * U, height: 0.36 * U, background: gold, marginTop: 3.6 * U, marginBottom: 2.8 * U }, []),
      ...(subtitle ? subtitle.lines.map((line) => txt({
        fontSize: subtitle.size, fontWeight: 400, lineHeight: 1.45, color: 'rgba(255,255,255,.9)',
        textShadow: '0 2px 12px rgba(0,0,0,.5)', whiteSpace: 'pre', ...(center ? { textAlign: 'center' } : {}),
      }, line)) : []),
    ]),
  ])
  return rasterize(tree, language, brand.fontScheme)
}

// ---------- ffmpeg 片段 ----------

interface Segment {
  /** 素材 */
  source: Media[number]
  start: number
  focus: 'left' | 'center' | 'right'
  overlayPath: string
  /** 中间片时长（含转场重叠） */
  seconds: number
  frames: number
  paper: boolean
  /** 前一个转场的重叠：文字要等转场结束再淡入 */
  fadeInAt: number
  /** 后一个转场的重叠：文字要在转场开始前淡出；0 表示硬切，不淡出 */
  fadeOutBefore: number
  /** 压暗层 PNG；纸面版式没有 */
  scrimPath?: string
}

const cropX = (focus: Segment['focus']) => focus === 'left' ? '0' : focus === 'right' ? 'iw-ow' : '(iw-ow)/2'

/**
 * 一幕的输入与滤镜。照片推近、视频循环补足、文字淡入上浮。
 * 纸面版式画面放进 3:4 的窗口，其余用纸色填满。
 */
function segmentGraph(seg: Segment, animate: boolean) {
  const video = seg.source.asset.type.startsWith('video/')
  const w = seg.paper ? 840 : W, h = seg.paper ? 420 : H
  const pad = seg.paper ? `,pad=${W}:${H}:120:370:color=0xf6f1e7` : ''
  const total = Math.round(seg.seconds * 30)
  const input = video
    ? ['-stream_loop', '-1', '-ss', String(loopStart(seg.source.asset, seg.start)), '-i', seg.source.path]
    : animate
      ? ['-i', seg.source.path]
      : ['-loop', '1', '-t', String(seg.seconds + 1), '-i', seg.source.path]
  // 照片：先放大到 1.2 倍再 zoompan 推近，推近终点仍在原图内，不会糊
  const bg = video || !animate
    ? `[0:v]scale=${w}:${h}:force_original_aspect_ratio=increase,crop=${w}:${h}:${cropX(seg.focus)}:(ih-oh)/2,setsar=1,fps=30${pad}[bg]`
    : `[0:v]scale=${Math.round(w * 1.2)}:${Math.round(h * 1.2)}:force_original_aspect_ratio=increase,crop=${Math.round(w * 1.2)}:${Math.round(h * 1.2)}:${cropX(seg.focus)}:(ih-oh)/2,setsar=1,`
      + `zoompan=z='1+${PUSH_IN}*on/${total}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)':d=${total + 30}:s=${w}x${h}:fps=30${pad}[bg]`
  // 不用 shortest=1 和 -t 截断：两者都会少一帧（实测 180 帧要出 179）。
  // 输入多给一秒，输出按帧数精确截断，xfade 的 offset 才对得上
  const fadeIn = seg.fadeInAt
  const outAt = seg.seconds - seg.fadeOutBefore - 0.35
  const fades = `fade=t=in:st=${fadeIn.toFixed(3)}:d=${FADE}:alpha=1` + (seg.fadeOutBefore > 0 ? `,fade=t=out:st=${outAt.toFixed(3)}:d=0.35:alpha=1` : '')
  // 压暗在文字下面：bg → scrim → 文字
  const scrim = seg.scrimPath ? `;[2:v]format=rgba[scrim];[bg][scrim]overlay=0:0[base]` : ''
  const base = seg.scrimPath ? '[base]' : '[bg]'
  const ink = animate
    ? `[1:v]format=rgba,${fades}[ink];${base}[ink]overlay=x=0:y='-${Math.round(2.6 * U)}*max(0\\,1-(t-${fadeIn.toFixed(3)})/${FADE})'`
    : `[1:v]format=rgba[ink];${base}[ink]overlay=0:0`
  return {
    inputs: [...input, '-loop', '1', '-t', String(seg.seconds + 1), '-i', seg.overlayPath,
      ...(seg.scrimPath ? ['-loop', '1', '-t', String(seg.seconds + 1), '-i', seg.scrimPath] : [])],
    filter: `${bg}${scrim};${ink},format=yuv420p[out]`,
    frames: total,
  }
}

async function encodeSegment(seg: Segment, out: string, animate = true) {
  const g = segmentGraph(seg, animate)
  await mediaCommand('ffmpeg', ['-v', 'error', '-y', '-threads', '2', ...g.inputs,
    '-filter_complex_threads', '1', '-filter_complex', g.filter, '-map', '[out]', '-frames:v', String(g.frames), ...INTERMEDIATE, out], 300_000)
}

/** 片头的压暗比内页轻：标题居中时整幅匀一点，靠上时上重下轻 */
async function coverScrim(cover: PosterCover, language: string): Promise<Buffer> {
  const center = cover.position === 'center'
  const tree = box({ width: W, height: H, position: 'relative' }, [
    box({ position: 'absolute', left: 0, top: 0, width: W, height: H, background: center
      ? 'linear-gradient(180deg,rgba(5,18,19,.42) 0%,rgba(5,18,19,.36) 50%,rgba(5,18,19,.7) 100%)'
      : 'linear-gradient(180deg,rgba(5,18,19,.66) 0%,rgba(5,18,19,.22) 48%,rgba(5,18,19,.62) 100%)' }, []),
  ])
  return rasterize(tree, language)
}

async function coverSegment(args: { media: Media; cover: PosterCover; style: PosterStyle; language: string; work: string; brand?: VideoBrand }, seconds: number, frames: number, fadeOutBefore = 0): Promise<Segment> {
  const source = args.media.find((m) => m.asset.key === args.cover.source_key)
  if (!source) throw new Error('封面素材不可用，请重新选择')
  const overlayPath = join(args.work, 'cover-overlay.png')
  const scrimPath = join(args.work, 'cover-scrim.png')
  await writeFile(overlayPath, await coverOverlay(args.cover, args.style, args.language, args.brand))
  await writeFile(scrimPath, await coverScrim(args.cover, args.language))
  return { source, start: args.cover.start, focus: args.cover.focus, overlayPath, scrimPath, seconds, frames, paper: false, fadeInAt: 0, fadeOutBefore }
}

/** 封面预览：取景点的一帧压上标题，不带淡入（淡入的第 0 帧是空的） */
export async function renderPosterCover(args: { media: Media; cover: PosterCover; style: PosterStyle; language: string; work: string; brand?: VideoBrand }) {
  const seg = await coverSegment(args, 1, 30)
  const chromePath = join(args.work, 'chrome.png')
  await writeFile(chromePath, await chromeOverlay(args.style, args.language, args.brand))
  const g = segmentGraph(seg, false)
  const path = join(args.work, 'cover-preview.jpg')
  // 预览和成片同一层序：bg → 压暗 → 文字 → 刊头/关键词条
  const filter = g.filter.replace(',format=yuv420p[out]', '[txt];[3:v]format=rgba[chrome];[txt][chrome]overlay=0:0,format=yuv420p[out]')
  await mediaCommand('ffmpeg', ['-v', 'error', '-y', '-threads', '2', ...g.inputs, '-loop', '1', '-t', '2', '-i', chromePath,
    '-filter_complex_threads', '1', '-filter_complex', filter, '-map', '[out]', '-frames:v', '1', '-q:v', '2', path])
  return readFile(path)
}

export async function renderPosterVideo(args: {
  media: Media; scenes: PosterScene[]; style: PosterStyle; language: string; work: string; musicPath?: string
  options?: PosterOptions; endcardPath?: string; cover?: PosterCover; brand?: VideoBrand
}) {
  const options = normalizePosterOptions(args.options)
  const timeline = posterTimeline(args.scenes, options, !!args.cover)
  if (options.endcard !== 'off' && !args.endcardPath) throw new Error('封底图片不可用')
  const brand = args.brand ?? {}
  const paper = args.style === 'frame'
  const clips: string[] = []

  // 静态版式（压暗、刊头、关键词条）在最后一步整条压一次：转场时不会跟着文字闪，
  // 也不用每幕都画一遍
  const chromePath = join(args.work, 'chrome.png')
  await writeFile(chromePath, await chromeOverlay(args.style, args.language, brand))
  // 内页压暗层只画一次，五幕共用；纸面版式不压
  const scrimPath = paper ? undefined : join(args.work, 'scrim.png')
  if (scrimPath) await writeFile(scrimPath, await scrimOverlay(args.style, args.language))

  // ① 每幕一条中间片。文字等前一个转场结束再淡入、在下一个转场开始前淡出
  if (args.cover) {
    const seg = await coverSegment({ ...args, cover: args.cover }, timeline[0].clipDuration, timeline[0].frames, timeline[0].overlap)
    const clip = join(args.work, 'intro.mp4')
    await encodeSegment(seg, clip)
    clips.push(clip)
  }
  // 叠字（satori + resvg，走 JS 线程）和编码（ffmpeg，另一个进程）流水线并行：
  // 编第 i 幕时画第 i+1 幕的字。叠字一张要一两秒，五幕串行就是十来秒
  const overlayOf = async (index: number) => {
    const overlayPath = join(args.work, `overlay-${index}.png`)
    await writeFile(overlayPath, await posterOverlay(args.scenes[index], args.style, args.language, index, brand, args.scenes.length))
    return overlayPath
  }
  let pending = overlayOf(0)
  for (const [index, scene] of args.scenes.entries()) {
    const timing = timeline[index + (args.cover ? 1 : 0)]
    const source = args.media[scene.media_index]
    if (!source) throw new Error('镜头对应的素材不存在')
    const overlayPath = await pending
    if (index + 1 < args.scenes.length) pending = overlayOf(index + 1)
    const clip = join(args.work, `clip-${index}.mp4`)
    const slot = index + (args.cover ? 1 : 0)
    await encodeSegment({
      source, start: scene.start, focus: scene.focus, overlayPath, scrimPath, seconds: timing.clipDuration, frames: timing.frames, paper,
      fadeInAt: slot ? timeline[slot - 1].overlap : 0, fadeOutBefore: timing.overlap,
    }, clip)
    clips.push(clip)
  }
  if (args.endcardPath && options.endcard !== 'off') {
    const end = join(args.work, 'endcard.mp4')
    await mediaCommand('ffmpeg', ['-v', 'error', '-y', '-threads', '2', '-loop', '1', '-t', '4', '-i', args.endcardPath,
      '-vf', `scale=${W}:${H}:force_original_aspect_ratio=decrease,pad=${W}:${H}:(ow-iw)/2:(oh-ih)/2:color=0x102f2d,setsar=1,fps=30`,
      '-frames:v', '90', ...INTERMEDIATE, end])
    clips.push(end)
  }

  // ② 一次合成：xfade 串联 ＋ 配乐。中间片都是 1080×1920/30fps/yuv420p，直接串
  // 中间片解码各只给 1 线程：实测 6 路解码从 484MB 降到 333MB，而解码本来就不是瓶颈；
  // 编码器仍用 2 线程（约 300MB）。整条合成峰值要压在容器 1280m 以内
  const inputs = clips.flatMap((c) => ['-threads', '1', '-i', c])
  let chain = clips.map((_, i) => `[${i}:v]settb=1/30,setpts=PTS-STARTPTS[v${i}]`).join(';')
  let elapsed = timeline[0].duration, last = 'v0'
  for (let i = 1; i < clips.length; i++) {
    const boundary = timeline[i - 1], out = i === clips.length - 1 ? 'vmix' : `x${i}`
    // concat 出来的时基是 1/1000000，再接 xfade 会报「timebase do not match」，统一回 1/30
    chain += boundary.effect === 'cut'
      ? `;[${last}][v${i}]concat=n=2:v=1:a=0,settb=1/30,setpts=PTS-STARTPTS[${out}]`
      : `;[${last}][v${i}]xfade=transition=${boundary.effect}:duration=${boundary.overlap}:offset=${elapsed.toFixed(6)}[${out}]`
    last = out; elapsed += timeline[i].duration
  }
  if (clips.length === 1) chain += `;[v0]null[vmix]`
  // 封底自带版式，chrome 到封底转场开始就停
  const hasEnd = Boolean(args.endcardPath && options.endcard !== 'off')
  const chromeUntil = hasEnd ? (30 - timeline.at(-1)!.duration - timeline.at(-2)!.overlap).toFixed(3) : '31'
  chain += `;[${clips.length}:v]format=rgba[chrome];[vmix][chrome]overlay=0:0:enable='lt(t\\,${chromeUntil})',${OUTPUT_PIXELS}[vout]`
  const audioIn = args.musicPath ? ['-stream_loop', '-1', '-i', args.musicPath] : ['-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000']
  const audioFilter = `[${clips.length + 1}:a]volume=0.5,afade=t=in:d=1.2,afade=t=out:st=27.6:d=2.4[aout]`
  const output = join(args.work, 'poster.mp4')
  await mediaCommand('ffmpeg', ['-v', 'error', '-y', ...inputs, '-loop', '1', '-t', '31', '-i', chromePath, ...audioIn,
    '-filter_complex_threads', '1', '-filter_complex', `${chain};${audioFilter}`,
    '-map', '[vout]', '-map', '[aout]', '-r', '30', '-frames:v', '900', '-t', '30',
    // 封顶 9 Mbps：实拍素材 crf 20 会出到 15 Mbps、30 秒 56 MB，平台反正要重编，
    // 上传慢才是运营真实感受到的
    '-c:v', 'libx264', '-threads', '2', '-preset', 'veryfast', '-crf', '21', '-maxrate', '9M', '-bufsize', '18M',
    '-profile:v', 'high', '-level', '4.1', '-g', '60',
    '-c:a', 'aac', '-b:a', '160k', '-ar', '48000', '-movflags', '+faststart', output], 480_000)

  // 封面取 1.2 秒处：片头文字已淡入完成
  const cover = join(args.work, 'cover.jpg')
  await mediaCommand('ffmpeg', ['-v', 'error', '-y', '-ss', '1.2', '-i', output, '-frames:v', '1', '-q:v', '2', cover])
  const probe = JSON.parse(await mediaCommand('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', output]))
  const stream = probe.streams.find((s: { codec_type: string }) => s.codec_type === 'video')
  const audioStream = probe.streams.find((s: { codec_type: string }) => s.codec_type === 'audio')
  if (Math.abs(Number(probe.format.duration) - 30) > 0.15 || stream?.width !== W || stream?.height !== H
    || Number(stream?.nb_frames) !== 900 || stream?.codec_name !== 'h264' || stream?.pix_fmt !== 'yuv420p'
    || stream?.avg_frame_rate !== '30/1' || audioStream?.codec_name !== 'aac') throw new Error('成片规格校验失败，请重试')
  return { video: await readFile(output), cover: await readFile(cover) }
}
