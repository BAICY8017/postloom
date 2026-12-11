// ============================================================
// 多页内容的海报版式
//
// 上一版把标题放到 9u、全部 800 字重、副标题和要点也是粗体白字，
// 一眼看过去是「照片上压了几行大字」，不是海报（真实反馈：字体不好看、
// 排版奇怪、不像海报）。这一版按杂志海报的骨架重排：
//
//   刊头（logo ＋ 竖线 ＋ 品牌名 …… 页码）
//   眉标（金色短线 ＋ 宽字距小字）
//   标题（衬线 800，两行均衡换行，不许孤字）
//   金色短规
//   副标题（常规字重，透明度略降）—— 层次靠字重和透明度拉开，不靠全粗
//   要点（金点 ＋ 常规字重）
//   底栏（发丝线 ＋ 关键词 …… 英文副标 / 网址），封面另加大字水印
//   四边内缩发丝框（装裱）
//
// 文字块落点和明暗仍由 analyze-layout 决定；这里只负责「排得像海报」。
// ============================================================
import satori from 'satori'
import { Resvg } from '@resvg/resvg-js'
import sharp from 'sharp'
import { getFonts, type FontScheme } from './fonts'
import { box, txt, visualWidth, type El } from './primitives'
import { DISPLAY } from './fonts'
import { renderPosterSeries } from './poster-series'
import type { StylePack } from './styles'
import type { StoryEditorSettings } from '../story-editor'

type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

export interface StoryBrand {
  logo?: Buffer | null
  /** 品牌名，刊头用 */
  name?: string
  /** 底栏关键词：安全省心 | 资源整合 … */
  keywords?: string
  /** 封面大字水印，通常是品牌英文名或品类词 */
  watermark?: string
  /** 英文副标，如 Design Studio */
  subtitleEn?: string
  website?: string
  gold?: string
}

export interface StoryPageData {
  editor?: StoryEditorSettings
  pageNo: number
  total?: number
  /** 眉标：3–6 字的栏目名，如「抵达当天」「雨天备案」 */
  role: string
  title: string
  subtitle?: string
  bullets?: string[]
  brandPosition?: Corner
  textPosition?: Corner
  textTone?: 'light' | 'dark'
  variant?: 'editorial' | 'minimal'
  brand?: StoryBrand
  /** 旧调用方传的署名，等价于 brand.logo / brand.name */
  signature?: { logo?: Buffer | null; name?: string }
}

/** 中文标点，行首不能出现 */
const NO_LEAD = /^[，。、：；！？」』）]/
/**
 * 可以断行的位置：标点之后；「的了与和及」之后；「也就再更还但却」之前
 * ——后一组是分句的起头词，断在它前面读起来才顺（「临时想吃蟹｜也能安排」）
 */
const SOFT_BREAK = /[，。、：；！？]|(?<=[的了与和及])|(?=[也就再更还但却])/g
/** 数量词后面不能断：「两｜小时」「三｜天」 */
const NUMERAL = /[一二两三四五六七八九十几百千万0-9]/
/**
 * 不能从中间拆开的双字词。没有分词器，只挡最常见的一批 ——
 * 「到了现场可｜以少操心」就是把「可以」拆了（真实样张）
 */
const GLUE = new Set([
  '可以', '不能', '不要', '不用', '没有', '就是', '也是', '还是', '但是', '因为', '所以', '如果',
  '已经', '一起', '一定', '什么', '怎么', '这样', '那样', '之后', '之前', '而且', '或者', '只要',
  // 各行业文案里都常见的名词；只对某一行业成立的词不放进来，词表越长误伤越多
  '品牌', '产品', '服务', '客户', '团队', '体验', '活动', '预约', '咨询', '优惠', '价格', '方案',
  '亲子', '老人', '孩子', '家人', '朋友', '我们', '自己', '时间', '选择', '安排',
  '小时', '分钟', '公里', '早上', '晚上', '下午', '上午',
])

/**
 * 标题均衡换行。
 * 规则：能一行放下就一行；否则拆两行，优先在标点或虚词后面断，
 * 两行宽度尽量接近，末行至少 3 个字 —— 「在线能订不等于省 / 心」
 * 这种孤字断行就是上一版硬按宽度切出来的。
 */
export function balanceTitle(title: string, maxWidth: number): string[] {
  const t = title.trim()
  if (!t) return []
  if (visualWidth(t) <= maxWidth) return [t]

  const candidates: number[] = []
  for (const m of t.matchAll(SOFT_BREAK)) {
    const idx = m.index! + (m[0].length || 0)
    if (idx > 1 && idx < t.length - 1) candidates.push(idx)
  }
  // 中点永远是候选（带小惩罚）：「到了｜现场可以少操心」这种虚词断点
  // 虽然合法，但 2/7 比 4/5 难看得多
  const half = Math.round(t.length / 2)
  const pool = [...new Set([...candidates, half, half - 1, half + 1])].filter((i) => i > 2 && i < t.length - 2)

  let best: string[] | null = null
  let bestScore = Infinity
  for (const i of pool) {
    const a = t.slice(0, i).replace(/[，。、：；！？]$/, '')
    const b = t.slice(i).replace(NO_LEAD, '')
    if (a.length < 3 || b.length < 3) continue
    if (visualWidth(a) > maxWidth || visualWidth(b) > maxWidth) continue
    let score = Math.abs(visualWidth(a) - visualWidth(b)) + (candidates.includes(i) ? 0 : 0.6)
    // 拆了双字词重罚；两行差不多长时让上行短、下行长（「斜肩」更稳）
    if (GLUE.has(t.slice(i - 1, i + 1))) score += 3
    if (NUMERAL.test(t[i - 1])) score += 3
    if (a.length > b.length) score += 0.35
    if (score < bestScore) { bestScore = score; best = [a, b] }
  }
  if (best) return best

  // 太长两行也放不下：按宽度硬切，但仍保证末行 ≥3 字
  const out: string[] = []
  let cur = ''
  for (const ch of t) {
    if (visualWidth(cur + ch) > maxWidth && cur) { out.push(cur); cur = ch } else cur += ch
  }
  if (cur) out.push(cur)
  if (out.length >= 2 && out[out.length - 1].length < 3) {
    const last = out.pop()!
    const prev = out.pop()!
    const moved = prev.slice(-(3 - last.length))
    out.push(prev.slice(0, prev.length - moved.length), moved + last)
  }
  return out
}

export async function renderLegacyStoryPage(
  photo: Buffer, data: StoryPageData,
  o: {
    width: number; height: number
    area?: { left: number; top: number; width: number; height: number }
    gold?: string; lang?: string; fontScheme?: FontScheme
  },
): Promise<Buffer> {
  const { width: W, height: H } = o
  const area = o.area ?? { left: 0, top: 0, width: W, height: H }
  const u = Math.min(area.width, area.height) / 100
  const portrait = area.height > area.width
  const atTop = !data.textPosition?.startsWith('bottom')
  const light = data.textTone !== 'dark'
  const ink = light ? '255,255,255' : '19,43,49'
  const gold = data.brand?.gold ?? o.gold ?? '#c9a227'
  const brand = data.brand ?? {}
  const logo = brand.logo ?? data.signature?.logo ?? null
  const name = brand.name ?? data.signature?.name
  const isCover = data.pageNo === 1
  const total = data.total ?? 0

  const title = String(data.title ?? '').trim().slice(0, 24)
  // 标题：封面 7.4u、内页 6.6u，最多两行；每行最多 8 个字宽（竖版）
  const maxW = portrait ? 8.5 : 14
  const lines = balanceTitle(title, maxW)
  const size = (isCover ? 7.4 : 6.6) * u * (lines.length > 2 ? 0.86 : 1)

  const pad = 7 * u
  const num = (n: number) => String(n).padStart(2, '0')

  // ---------- 刊头 ----------
  const masthead = box({
    position: 'absolute', top: area.top + 5.2 * u, left: area.left + pad, right: W - area.left - area.width + pad,
    alignItems: 'center',
  }, [
    ...(logo ? [{
      type: 'img',
      props: { src: `data:image/png;base64,${logo.toString('base64')}`, style: { height: 6.4 * u, objectFit: 'contain' } },
    } as El] : [box({ width: 4.6 * u, height: 4.6 * u, borderRadius: 99, background: gold }, [])]),
    ...(name ? [
      box({ width: 1, height: 4.2 * u, marginLeft: 2.2 * u, marginRight: 2.2 * u, background: `rgba(${ink},0.34)` }, []),
      txt({ fontFamily: DISPLAY, fontSize: 3.4 * u, letterSpacing: 0.36 * u, fontWeight: 600, color: `rgba(${ink},0.94)` }, name),
    ] : []),
    box({ flex: 1 }, []),
    ...(total ? [txt({ fontFamily: DISPLAY, fontWeight: 600, fontSize: 3 * u, letterSpacing: 0.18 * u, color: `rgba(${ink},0.8)` }, `${num(data.pageNo)} / ${num(total)}`)] : []),
  ])

  // ---------- 文字块 ----------
  const eyebrowText = String(data.role ?? '').trim().slice(0, 8)
  const textBlock = box({
    position: 'absolute', left: area.left + pad, width: area.width - pad * 2,
    ...(atTop ? { top: area.top + 16 * u } : { bottom: H - area.top - area.height + (isCover ? 19 : 12) * u }),
    flexDirection: 'column', alignItems: 'flex-start',
  }, [
    ...(eyebrowText ? [box({ alignItems: 'center', gap: 1.6 * u, marginBottom: 2.6 * u }, [
      box({ width: 4.6 * u, height: 0.28 * u, background: gold }, []),
      txt({ fontSize: 2.7 * u, letterSpacing: 0.36 * u, fontWeight: 600, color: `rgba(${ink},0.9)` }, eyebrowText),
    ])] : []),
    ...lines.map((line) => txt({
      color: `rgb(${ink})`, fontWeight: 800, fontSize: size, lineHeight: 1.26, letterSpacing: 0.06 * u,
    }, line)),
    box({ width: 9 * u, height: 0.3 * u, background: gold, marginTop: 2.8 * u, marginBottom: 2.6 * u, opacity: 0.95 }, []),
    ...(data.subtitle ? [txt({
      color: `rgba(${ink},0.9)`, fontWeight: 400, fontSize: 3.5 * u, lineHeight: 1.6,
      letterSpacing: 0.04 * u, width: '100%',
    }, data.subtitle.slice(0, 42))] : []),
    ...(!isCover && data.bullets?.length ? [box({ flexDirection: 'column', gap: 1.3 * u, marginTop: 3 * u },
      data.bullets.slice(0, 3).map((s) => box({ alignItems: 'center', gap: 1.4 * u }, [
        box({ width: 1.1 * u, height: 1.1 * u, borderRadius: 99, background: gold }, []),
        txt({ color: `rgba(${ink},0.86)`, fontSize: 3.1 * u, lineHeight: 1.5 }, s.slice(0, 24)),
      ])))] : []),
  ])

  // ---------- 底栏（文字在上时才有；封面多一行大字水印）----------
  // 底栏永远白字压深色渐变：它落在照片下缘，草地、路面这些杂底上深字读不出来
  const fInk = '255,255,255'
  const footer = atTop ? box({
    position: 'absolute', left: area.left + pad, width: area.width - pad * 2,
    bottom: H - area.top - area.height + 5.6 * u, flexDirection: 'column', alignItems: 'center',
  }, [
    ...(isCover && brand.watermark ? [txt({
      fontFamily: DISPLAY, fontSize: 8.2 * u, fontWeight: 800, letterSpacing: 1.1 * u, color: `rgba(${fInk},0.5)`, marginBottom: 1.4 * u,
    }, `- ${brand.watermark} -`)] : []),
    ...(brand.subtitleEn ? [txt({
      fontFamily: DISPLAY, fontWeight: 600, fontSize: 2.5 * u, letterSpacing: 0.44 * u, color: `rgba(${fInk},0.74)`, marginBottom: 2.2 * u,
    }, brand.subtitleEn)] : []),
    ...(brand.keywords || brand.website ? [
      box({ height: 1, alignSelf: 'stretch', marginLeft: 6 * u, marginRight: 6 * u, background: `rgba(${fInk},0.28)` }, []),
      box({ alignItems: 'center', justifyContent: 'space-between', alignSelf: 'stretch', marginTop: 2 * u }, [
        txt({ fontSize: 2.5 * u, fontWeight: 600, letterSpacing: 0.14 * u, color: `rgba(${fInk},0.94)` }, brand.keywords ?? ''),
        txt({ fontFamily: DISPLAY, fontWeight: 600, fontSize: 2.5 * u, letterSpacing: 0.12 * u, color: `rgba(${fInk},0.74)` }, brand.website ?? ''),
      ]),
    ] : []),
  ]) : null

  const shade = light ? '5,18,25' : '255,255,255'
  const scrimH = area.height * (portrait ? (isCover ? 0.66 : 0.6) : 1)
  const root = box({ width: '100%', height: '100%', position: 'relative' }, [
    { type: 'img', props: {
      src: `data:image/png;base64,${photo.toString('base64')}`,
      style: { position: 'absolute', width: W, height: H, objectFit: 'cover' },
    } } as El,
    // 文字侧的渐变压暗；底栏那一侧再压一层短的
    box({
      position: 'absolute', left: area.left, width: area.width,
      ...(atTop ? { top: area.top } : { bottom: H - area.top - area.height }),
      height: scrimH,
      background: `linear-gradient(${atTop ? 180 : 0}deg, rgba(${shade},.82) 0%, rgba(${shade},.55) 40%, rgba(${shade},0) 100%)`,
    }, []),
    ...(atTop ? [box({
      position: 'absolute', left: area.left, width: area.width, bottom: H - area.top - area.height,
      height: area.height * (isCover ? 0.34 : 0.26),
      background: `linear-gradient(0deg, rgba(5,18,25,.78) 0%, rgba(5,18,25,.45) 55%, rgba(5,18,25,0) 100%)`,
    }, [])] : []),
    // 装裱：四边内缩的发丝框
    box({
      position: 'absolute', top: area.top + 2.8 * u, left: area.left + 2.8 * u,
      width: area.width - 5.6 * u, height: area.height - 5.6 * u,
      borderWidth: 1, borderStyle: 'solid', borderColor: `rgba(${ink},0.28)`,
    }, []),
    masthead, textBlock, ...(footer ? [footer] : []),
  ])

  const svg = await satori(root as never, {
    width: W, height: H,
    fonts: await getFonts((o.lang ?? 'zh-CN') as never, o.fontScheme ?? 'serif') as never,
  })
  return sharp(new Resvg(svg).render().asPng()).png().toBuffer()
}

/** 线上默认使用实际样张验收通过的全幅系列海报；旧版只保留给回归对照脚本。 */
export async function renderStoryPage(
  photo: Buffer, data: StoryPageData,
  o: {
    width: number; height: number
    area?: { left: number; top: number; width: number; height: number }
    gold?: string; lang?: string; fontScheme?: FontScheme
    style?: StylePack
  },
): Promise<Buffer> {
  return renderPosterSeries(photo, data, o)
}
