// ============================================================
// 品牌区精确排入
//
// 走过三版才定下来的做法，把踩过的坑记在这里：
//
//  v1 让模型自己画 logo → 画出来是「像但不是」的仿制品（运营：logo 不对）
//  v2 我们贴一条深色渐变带 → 压在浅色海报上，运营：「和画面完全割裂」
//  v3 让模型留白位、我们贴 → logo 仍由模型画，还是不准
//
// 现在：模型只负责【留出一条干净的空白区】（对模型来说最容易守住的
// 要求），品牌信息全部由我们精确排入。关键是【采样那条区域的真实底色】，
// 用它来决定文字颜色，不再自带深色底 —— 所以看上去是海报本来就有的
// 一块，不是贴上去的。
// ============================================================
import satori from 'satori'
import { Resvg } from '@resvg/resvg-js'
import sharp from 'sharp'
import { getFonts, type FontScheme } from './fonts'
import { box, txt, type El } from './primitives'

export interface PlateAssets {
  logo?: Buffer | null
  /** 老调用方：单个二维码 */
  qr?: Buffer | null
  /** 多个二维码，各带渠道标签（企业微信 / LINE / WhatsApp）。有它就忽略 qr */
  qrs?: { buf: Buffer; label: string }[]
  badge?: string
  slogan?: string
  website?: string
}

export interface PlateOptions {
  /** 海报版面区域（不是整张画布 —— 等比缩放后版面是内嵌的） */
  area: { left: number; top: number; width: number; height: number }
  lang?: string
  fontScheme?: FontScheme
}

export interface FloatingBrandOptions extends PlateOptions {
  position?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'
  style?: 'light' | 'dark' | 'glass'
}

/**
 * 品牌区占版面高度的比例。要和提示词里让模型留的那条一致。
 * 0.14 偏厚，运营要求压缩 —— 0.11 够放 logo 和二维码，又不抢画面
 */
export const PLATE_RATIO = 0.11

/** 采样一块区域的平均色，用来判断底是深是浅 */
async function sampleTone(
  img: Buffer, rect: { left: number; top: number; width: number; height: number },
): Promise<{ light: boolean; rgb: [number, number, number] }> {
  const { data } = await sharp(img)
    .extract(rect)
    .resize(1, 1, { fit: 'fill' })
    .raw()
    .toBuffer({ resolveWithObject: true })
  const [r, g, b] = [data[0], data[1], data[2]]
  // 感知亮度：绿色对人眼最亮，不能三通道简单平均
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255
  return { light: lum > 0.55, rgb: [r, g, b] }
}

/**
 * 把品牌信息排进模型留出的那条区域。
 * 不铺任何底色 —— 底就用海报自己的，采样只为决定文字深浅。
 */
export async function compositeBrand(
  image: Buffer, a: PlateAssets, o: PlateOptions,
): Promise<Buffer> {
  const qrs = (a.qrs && a.qrs.length ? a.qrs : a.qr ? [{ buf: a.qr, label: '' }] : [])
    .slice(0, 3)
  const hasAny = a.logo || qrs.length || a.badge?.trim() || a.slogan?.trim() || a.website?.trim()
  if (!hasAny) return image

  const { area } = o
  const H = Math.round(area.height * PLATE_RATIO)
  const W = area.width
  const top = area.top + area.height - H
  const u = W / 100

  const tone = await sampleTone(image, { left: area.left, top, width: W, height: H })
  const ink = tone.light ? '20,32,38' : '255,255,255'
  // 半透明底板：底下的画面要透出来一点，全白像是硬贴上去的一条（真实反馈）。
  // 浅底压白、深底压黑，都留 22% 让画面透出来
  const panel = tone.light ? 'rgba(255,255,255,0.78)' : 'rgba(12,18,22,0.72)'

  const padY = Math.round(H * 0.18)
  // 有标签时码要矮一点给标签让位；多个码并排，每个都同样大
  const withLabel = qrs.some((q) => q.label)
  const qrSide = qrs.length ? Math.max(24, Math.round((H - padY * 2) * (withLabel ? 0.8 : 1))) : 0
  const qrBlockW = qrs.length ? qrs.length * qrSide + (qrs.length - 1) * 2 * u : 0

  const left: El[] = []
  if (a.logo) {
    left.push({
      type: 'img',
      props: {
        src: `data:image/png;base64,${a.logo.toString('base64')}`,
        style: { height: H * 0.42, objectFit: 'contain' },
      },
    } as El)
  }

  const words: El[] = []
  if (a.badge?.trim()) {
    // 品牌名不需要抢戏：0.26 倍带高太大，显得憨。收到 0.2，
    // 靠【宽字距】拉出精致感，而不是靠字号大（真实反馈：字太大没设计感）
    words.push(txt({
      fontSize: Math.min(H * 0.2, 2.9 * u), fontWeight: 600,
      color: `rgba(${ink},0.92)`, letterSpacing: 0.22 * u,
    }, a.badge.trim()))
  }
  // 网站和口号并成一行小字：各占一行会把品牌区撑高、也显得散
  const subBits = [a.slogan?.trim(), a.website?.trim()].filter(Boolean) as string[]
  if (subBits.length) {
    const text = subBits.join('   ·   ')
    const avail = W - (a.logo ? H * 0.9 : 0) - (qrBlockW ? qrBlockW + 6 * u : 0) - 10 * u
    words.push(txt({
      fontSize: Math.max(1.7 * u, Math.min(H * 0.145, 2.1 * u, avail / Math.max(text.length, 1))),
      color: `rgba(${ink},0.58)`, letterSpacing: 0.06 * u,
      marginTop: H * 0.07, whiteSpace: 'nowrap',
    }, text))
  }

  const root = box(
    {
      width: '100%', height: '100%',
      alignItems: 'center', gap: 3 * u,
      padding: `${padY}px ${5 * u}px`,
      background: panel,
    },
    [
      ...left,
      ...(left.length && words.length
        ? [box({ width: 1, height: H * 0.36, background: `rgba(${ink},0.18)`,
                 marginLeft: 3 * u, marginRight: 3 * u }, [])]
        : []),
      box({ flexDirection: 'column', justifyContent: 'center', flex: 1 }, words),
      ...qrs.map((q, i) =>
        box({ flexDirection: 'column', alignItems: 'center', flexShrink: 0,
              marginLeft: i ? 2 * u : 0 }, [
          box({
            // 二维码永远垫白底：深色底上识别率会掉
            background: '#fff', padding: Math.round(qrSide * 0.05),
            width: qrSide, height: qrSide,
            alignItems: 'center', justifyContent: 'center',
          }, [{
            type: 'img',
            props: {
              src: `data:image/png;base64,${q.buf.toString('base64')}`,
              style: { width: qrSide * 0.9, height: qrSide * 0.9 },
            },
          } as El]),
          ...(q.label
            ? [txt({ fontSize: Math.max(1.4 * u, qrSide * 0.16), color: `rgba(${ink},0.7)`,
                     marginTop: Math.round(qrSide * 0.06), letterSpacing: 0.04 * u }, q.label)]
            : []),
        ])),
    ],
  )

  const svg = await satori(root as never, {
    width: W, height: H,
    fonts: await getFonts((o.lang ?? 'zh-CN') as never, (o.fontScheme ?? 'serif') as never) as never,
  })
  const layer = new Resvg(svg, {
    fitTo: { mode: 'width', value: W }, background: 'rgba(0,0,0,0)',
  }).render().asPng()

  return sharp(image)
    .composite([{ input: layer, top, left: area.left }])
    .png()
    .toBuffer()
}

/**
 * 多页内容不用统一底栏。策划模型决定卡片落点和明暗，程序只把真实
 * logo / 二维码 / 网站放进去：既保留每页的设计变化，也不会画出假码。
 */
export async function compositeFloatingBrand(
  image: Buffer, a: PlateAssets, o: FloatingBrandOptions,
): Promise<Buffer> {
  const qrs = (a.qrs && a.qrs.length ? a.qrs : a.qr ? [{ buf: a.qr, label: '' }] : []).slice(0, 3)
  const hasAny = a.logo || qrs.length || a.badge?.trim() || a.slogan?.trim() || a.website?.trim()
  if (!hasAny) return image

  const { area } = o
  const u = area.width / 100
  // 没有二维码时只是品牌签名，不该像信息卡一样占掉三分之一画面。
  // 有二维码才适度放大，优先保证扫码，不用同一套尺寸硬套所有页面。
  const cardW = Math.round(area.width * (qrs.length > 1 ? 0.48 : qrs.length ? 0.39 : 0.30))
  const cardH = Math.round(area.height * (qrs.length > 1 ? 0.16 : qrs.length ? 0.14 : 0.06))
  const margin = Math.round(area.width * 0.045)
  const right = o.position?.endsWith('right')
  const bottom = o.position?.startsWith('bottom')
  const left = area.left + (right ? area.width - cardW - margin : margin)
  const top = area.top + (bottom ? area.height - cardH - margin : margin)
  const dark = o.style === 'dark'
  const glass = o.style === 'glass'
  // 只有品牌签名时不再铺厚重黑条；二维码场景才保留高对比底板保证识别。
  const signatureOnly = qrs.length === 0
  const bg = signatureOnly
    ? dark ? 'rgba(12,18,22,0.28)' : 'rgba(255,255,255,0.30)'
    : dark ? 'rgba(12,18,22,0.82)' : glass ? 'rgba(255,255,255,0.70)' : 'rgba(255,255,255,0.90)'
  const ink = dark ? '#fff' : '#172329'
  const qrSide = Math.round(cardH * 0.58)

  const words: El[] = []
  if (a.badge?.trim()) words.push(txt({ fontSize: (qrs.length ? 2.05 : 1.75) * u, fontWeight: 700, color: ink, letterSpacing: 0.08 * u }, a.badge.trim()))
  const sub = [a.slogan?.trim(), a.website?.trim()].filter(Boolean).join(' · ')
  if (sub) words.push(txt({ fontSize: 1.4 * u, color: dark ? 'rgba(255,255,255,.72)' : 'rgba(23,35,41,.68)', marginTop: 0.7 * u }, sub))

  const root = box({
    width: '100%', height: '100%', alignItems: 'center', gap: 2 * u,
    padding: `${1.5 * u}px ${2 * u}px`, background: bg,
    borderRadius: signatureOnly ? 0 : 1.6 * u,
  }, [
    ...(a.logo ? [{
      type: 'img', props: { src: `data:image/png;base64,${a.logo.toString('base64')}`,
        style: { width: cardH * 0.24, height: cardH * 0.24, objectFit: 'contain' } },
    } as El] : []),
    box({ flexDirection: 'column', flex: 1, justifyContent: 'center' }, words),
    ...qrs.map((q) => box({ flexDirection: 'column', alignItems: 'center' }, [
      box({ width: qrSide, height: qrSide, background: '#fff', padding: Math.max(2, Math.round(qrSide * .05)) }, [{
        type: 'img', props: { src: `data:image/png;base64,${q.buf.toString('base64')}`,
          style: { width: '100%', height: '100%' } },
      } as El]),
      ...(q.label ? [txt({ fontSize: 1.1 * u, color: ink, marginTop: .3 * u }, q.label)] : []),
    ])),
  ])
  const svg = await satori(root as never, {
    width: cardW, height: cardH,
    fonts: await getFonts((o.lang ?? 'zh-CN') as never, (o.fontScheme ?? 'serif') as never) as never,
  })
  const layer = new Resvg(svg, { fitTo: { mode: 'width', value: cardW }, background: 'rgba(0,0,0,0)' }).render().asPng()
  return sharp(image).composite([{ input: layer, left, top }]).png().toBuffer()
}
