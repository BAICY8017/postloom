// ============================================================
// 照片型系列海报
//
// 照片全幅，文字直接压在画面上，不用白卡片和字幕条。
// 这一版针对实际成品的反馈重做（截图逐条）：
//
//  · 标题断字 —— 改用 typeset.layoutTitle：标点优先、不拆词、
//    拆不干净宁可缩字号保两行（旧的 splitTitle 按宽度平均切，
//    切出过「车门一关，赶 / 路就到此为止」）
//  · 左上角不再出现 01 02 —— 刊头只留品牌，页码归到右下角
//  · 底部关键词条做成海报 tagline：词与词之间用细竖线分隔、
//    字距拉开、字号加大，上方压一条细线
//  · 标题改单色 —— 旧版按行换成品牌橙，浅色照片上第二行几乎看不见
//  · 版式不再写死一种：风格包（styles.ts）决定标题落点、对齐、
//    装饰、边框和压暗。风格按【整条内容】定一次，同一套图里不变，
//    变化只来自封面与内页的分工 —— 七页七个样子是乱，不是风格
//
// 层次靠字号、字重、字距和留白拉开，不靠加色块和换色。
// ============================================================
import satori from 'satori'
import { Resvg } from '@resvg/resvg-js'
import sharp from 'sharp'
import { DISPLAY, getFonts, type FontScheme } from './fonts'
import { box, txt, type El } from './primitives'
import { layoutTitle, clipText } from './typeset'
import { DEFAULT_STYLE, scrimAlpha, type StylePack } from './styles'
import type { StoryPageData } from './story-page'

/** 品牌强调色在照片上也必须可读；只向白/黑混合，不改变原有色相 */
function readableAccent(value: string, darkBackground: boolean): string {
  const match = /^#([0-9a-f]{6})$/i.exec(value)
  if (!match) return darkBackground ? '#e6c98a' : '#8b6b1f'
  const rgb = [0, 2, 4].map((i) => parseInt(match[1].slice(i, i + 2), 16))
  const target = darkBackground ? 255 : 0
  const amount = darkBackground ? 0.3 : 0.3
  const mixed = rgb.map((c) => Math.round(c * (1 - amount) + target * amount))
  return `#${mixed.map((c) => c.toString(16).padStart(2, '0')).join('')}`
}

export async function renderPosterSeries(
  photo: Buffer,
  data: StoryPageData,
  o: {
    width: number; height: number
    area?: { left: number; top: number; width: number; height: number }
    gold?: string; lang?: string; fontScheme?: FontScheme
    /** 整条内容共用的风格包。不传就走默认「经典刊头」 */
    style?: StylePack
  },
): Promise<Buffer> {
  const edit = data.editor ?? {}
  const original = o.style ?? DEFAULT_STYLE
  const st = { ...original, anchor: edit.position ?? original.anchor,
    align: edit.align ?? original.align, scrim: edit.shade ?? original.scrim,
    fontScheme: edit.font ?? original.fontScheme,
    titleScale: original.titleScale * (edit.size ?? 1) }
  const W = o.width
  const H = o.height
  const area = o.area ?? { left: 0, top: 0, width: W, height: H }
  const u = Math.min(area.width, area.height) / 100
  const portrait = area.height > area.width
  const brand = data.brand ?? {}
  const isCover = data.pageNo === 1
  const total = data.total ?? 0

  // 文字压在照片顶部（顶部压一层深色渐变），所以正文一律走白字。
  // 只有整块区域亮到接近纯白时 analyze-layout 才会给 dark
  const customInk = edit.color?.match(/^#([0-9a-f]{6})$/i)?.[1]
  const darkText = customInk ? [0, 2, 4].reduce((sum, offset, i) =>
    sum + parseInt(customInk.slice(offset, offset + 2), 16) * [0.299, 0.587, 0.114][i], 0) < 128
    : data.textTone === 'dark'
  const ink = edit.color ?? (darkText ? '#15201f' : '#ffffff')
  const soft = edit.color ?? (darkText ? 'rgba(21,32,31,.72)' : 'rgba(255,255,255,.84)')
  const hair = darkText ? 'rgba(21,32,31,.3)' : 'rgba(255,255,255,.42)'
  const accent = readableAccent(brand.gold ?? o.gold ?? '#c9a227', !darkText)
  const shadow = edit.shadow === 'none' ? 'none' : edit.shadow === 'strong' ? '0 3px 16px rgba(0,0,0,.85)' : edit.shadow === 'soft' ? '0 2px 8px rgba(0,0,0,.4)' : darkText ? 'none' : '0 2px 12px rgba(0,0,0,.55)'

  const pad = 7 * u
  const innerW = area.width - pad * 2
  const textLeft = edit.x === undefined ? area.left + pad : W * edit.x / 100
  const textWidth = Math.min(edit.textWidth === undefined ? innerW : W * edit.textWidth / 100, W - textLeft)
  const separateSubtitle = edit.subtitleX !== undefined || edit.subtitleY !== undefined
  const separateBullets = edit.bulletsX !== undefined || edit.bulletsY !== undefined
  const logo = brand.logo ?? data.signature?.logo ?? null
  const name = brand.name ?? data.signature?.name ?? ''
  const latin = /^en(?:-|$)/i.test(o.lang || '')
  const eyebrow = clipText(String(data.role ?? '').trim(), latin ? 18 : 10)
  const bullets = (isCover && edit.showBullets !== true) || edit.showBullets === false ? [] : (data.bullets ?? []).filter(Boolean).slice(0, 3)
  const bulletsWithTitle = edit.bulletsPosition === 'with-title'

  // 标题：两行为主，拆不干净时自动缩字号而不是加行。
  // 字号先按风格包缩放，再据此反推每行能放几个字 —— 顺序反了的话
  // 「海报大字」那档会按小字号断行、按大字号渲染，直接溢出版心
  const maxRow = Math.max(1, (portrait ? 8.6 : 15) / st.titleScale * textWidth / innerW)
  const title = layoutTitle(String(data.title ?? ''), maxRow, 3)
  const titleSize = (isCover ? 8.6 : 7.8) * u * title.scale * st.titleScale

  const photoEl: El = {
    type: 'img',
    props: {
      src: `data:image/png;base64,${photo.toString('base64')}`,
      style: { position: 'absolute', width: W, height: H, objectFit: 'cover' },
    },
  }

  // ---------- 刊头：只有品牌，没有页码 ----------
  const masthead = box({
    position: 'absolute', left: area.left + pad, top: area.top + 5.4 * u,
    width: innerW, alignItems: 'center',
  }, [
    ...(logo ? [{
      type: 'img',
      props: {
        src: `data:image/png;base64,${logo.toString('base64')}`,
        style: { height: 5.6 * u, objectFit: 'contain' },
      },
    } as El] : [box({ width: 4 * u, height: 4 * u, borderRadius: 99, background: accent }, [])]),
    ...(name ? [
      box({ width: 1, height: 3.8 * u, marginLeft: 2 * u, marginRight: 2 * u, background: hair }, []),
      txt({
        fontFamily: DISPLAY, fontWeight: 600, fontSize: 3 * u,
        letterSpacing: 0.34 * u, color: ink, textShadow: shadow,
      }, name),
    ] : []),
  ])

  // ---------- 标题区 ----------
  // 落点由风格包决定。下沉和居中时要给底部的要点和关键词条留出空间，
  // 否则长标题会压到 tagline 上
  const bottomBase = H - area.top - area.height
  const anchorPos = edit.y !== undefined ? { top: H * edit.y / 100 } :
    st.anchor === 'top' ? { top: area.top + (isCover ? 17 : 15) * u }
    : st.anchor === 'center' ? { top: area.top + area.height * (isCover ? 0.34 : 0.3) }
    : { bottom: bottomBase + (bullets.length ? 38 : 22) * u }
  const centered = st.align === 'center'
  const textAlign = st.align
  const alignItems = st.align === 'right' ? 'flex-end' : centered ? 'center' : 'flex-start'

  // 眉标的三种装饰：金线在前 / 压实心色块 / 什么都不加
  const eyebrowEl = !eyebrow ? null
    : st.accent === 'block'
      ? box({
          background: accent, paddingLeft: 1.8 * u, paddingRight: 1.8 * u,
          paddingTop: 0.7 * u, paddingBottom: 0.7 * u, marginBottom: 3 * u,
        }, [txt({
          fontSize: 2.5 * u, letterSpacing: 0.42 * u, fontWeight: 700,
          color: darkText ? '#fff' : '#121b1a',
        }, eyebrow)])
      : box({ alignItems: 'center', gap: 1.7 * u, marginBottom: 3 * u }, [
          ...(st.accent === 'rule' ? [box({ width: 6.4 * u, height: 0.34 * u, background: accent }, [])] : []),
          txt({
            fontSize: 2.5 * u, letterSpacing: 0.42 * u, fontWeight: 600,
            color: ink, textShadow: shadow,
          }, eyebrow),
        ])

  // 单色标题。强调靠字号和留白，不靠换色 —— 换色那版在浅色照片上
  // 第二行几乎看不见（真实反馈：这种字体都看不清）
  const titleLines = title.lines.map((line, i) => txt({
    fontSize: titleSize, lineHeight: edit.lineHeight ?? st.leading * 0.86, letterSpacing: edit.letterSpacing === undefined ? 0.03 * u * st.track : edit.letterSpacing * W / 1080,
    fontWeight: 800, color: ink, textShadow: shadow, textAlign,
    alignSelf: st.align === 'right' ? 'flex-end' : centered ? 'center' : 'flex-start',
    ...(i ? {} : {}),
  }, line))

  // 方括号收边：只包标题，不包眉标和副标 —— 包全了就成了框，不是强调
  const titleGroup = st.accent === 'bracket'
    ? box({ alignItems: 'stretch', alignSelf: centered ? 'center' : 'flex-start' }, [
        box({
          width: 1.6 * u, marginRight: 2 * u,
          borderLeftWidth: 0.34 * u, borderTopWidth: 0.34 * u, borderBottomWidth: 0.34 * u,
          borderRightWidth: 0, borderStyle: 'solid', borderColor: accent,
        }, []),
        box({ flexDirection: 'column', alignItems: centered ? 'center' : 'flex-start' }, titleLines),
        box({
          width: 1.6 * u, marginLeft: 2 * u,
          borderRightWidth: 0.34 * u, borderTopWidth: 0.34 * u, borderBottomWidth: 0.34 * u,
          borderLeftWidth: 0, borderStyle: 'solid', borderColor: accent,
        }, []),
      ])
    : box({
        flexDirection: 'column', alignSelf: 'stretch',
        alignItems,
      }, titleLines)

  titleGroup.props.style = { ...titleGroup.props.style, opacity: edit.opacity ?? 1 }
  const subtitle = data.subtitle ? txt({
    width: textWidth * 0.86, fontSize: 3.2 * u * (edit.subtitleSize ?? 1), lineHeight: edit.subtitleLineHeight ?? 1.62, fontWeight: 400,
    ...(edit.subtitleFont ? { fontFamily: 'Subtitle' } : {}),
    letterSpacing: 0.03 * u, color: edit.subtitleColor ?? soft, opacity: edit.subtitleOpacity ?? 1, textShadow: shadow, textAlign,
  }, clipText(String(data.subtitle), latin ? 68 : 46)) : null

  const titleBlock = box({
    position: 'absolute', left: textLeft, ...anchorPos,
    width: textWidth, flexDirection: 'column', alignItems,
  }, [
    ...(eyebrowEl ? [eyebrowEl] : []),
    titleGroup,
    ...(subtitle && !separateSubtitle ? [
      ...(st.accent === 'none' ? [box({ height: 2.6 * u }, [])] : [box({
        width: 8 * u, height: 0.34 * u, background: accent,
        marginTop: 3.2 * u, marginBottom: 2.8 * u,
      }, [])]),
      subtitle,
    ] : []),
  ])

  // ---------- 内页要点：Playfair 序号 + 常规字重 ----------
  const bulletBlock = bullets.length ? box({
    flexDirection: 'column', alignSelf: 'stretch', marginBottom: 3.4 * u, opacity: edit.bulletsOpacity ?? 1,
    ...(!bulletsWithTitle && darkText && edit.color ? { background: 'rgba(247,244,238,.86)', padding: 1.8 * u, borderRadius: 1 * u } : {}),
  }, bullets.map((b, i) => box({
    alignItems: 'flex-start', gap: 1.8 * u,
    marginTop: i ? 1.5 * u : 0,
  }, [
    txt({
      fontFamily: DISPLAY, fontWeight: 600, fontSize: 2.2 * u,
      letterSpacing: 0.1 * u, color: accent, marginTop: 0.5 * u,
    }, String(i + 1).padStart(2, '0')),
    txt({ fontSize: 2.9 * u * (edit.bulletsSize ?? 1), lineHeight: edit.bulletsLineHeight ?? 1.44, fontWeight: 400,
      ...(edit.bulletsFont ? { fontFamily: 'Bullets' } : {}), color: edit.bulletsColor ?? edit.color ?? 'rgba(255,255,255,.94)' },
      clipText(String(b), latin ? 48 : 24)),
  ]))) : null

  // 全部要点塞进天空仍会盖住人脸；两组文字必须能独立选择落点。
  if (bulletsWithTitle && !separateBullets && bulletBlock && Array.isArray(titleBlock.props.children)) {
    bulletBlock.props.style = { ...bulletBlock.props.style, marginTop: 3 * u }
    titleBlock.props.children.push(bulletBlock)
  }

  // ---------- 底栏：关键词条做成 tagline ----------
  // 词与词之间用细竖线分隔、字距拉开 —— 旧版是一行挤在一起的小字，
  // 运营反馈「能不能醒目一点、海报形式一点」
  const words = String(brand.keywords ?? '').split(/[|｜·・]/).map((w) => w.trim()).filter(Boolean)
  const tagline = words.length
    ? box({ alignItems: 'center' }, words.flatMap((w, i) => [
        ...(i ? [box({
          width: 1, height: 2.6 * u, marginLeft: 2.2 * u, marginRight: 2.2 * u,
          background: 'rgba(255,255,255,.45)',
        }, [])] : []),
        txt({
          fontSize: 3 * u, fontWeight: 700, letterSpacing: 0.24 * u,
          color: '#fff', textShadow: '0 2px 10px rgba(0,0,0,.6)',
        }, w),
      ]))
    : null

  const bottom = box({
    position: 'absolute', left: area.left + pad, width: innerW,
    bottom: bottomBase + 5.6 * u, flexDirection: 'column',
  }, [
    ...(bulletBlock && !bulletsWithTitle && !separateBullets ? [bulletBlock] : []),
    ...(tagline ? [
      box({ height: 1, alignSelf: 'stretch', background: 'rgba(255,255,255,.4)', marginBottom: 2.6 * u }, []),
      tagline,
    ] : []),
    ...(brand.website || total ? [box({
      alignItems: 'center', alignSelf: 'stretch', marginTop: tagline ? 2 * u : 0,
    }, [
      ...(brand.website ? [txt({
        fontFamily: DISPLAY, fontWeight: 600, fontSize: 2.3 * u,
        letterSpacing: 0.14 * u, color: 'rgba(255,255,255,.8)',
      }, brand.website)] : []),
      box({ flex: 1 }, []),
      // 页码只留这一处，刊头不再出现
      ...(total ? [txt({
        fontFamily: DISPLAY, fontWeight: 600, fontSize: 2.3 * u,
        letterSpacing: 0.16 * u, color: 'rgba(255,255,255,.8)',
      }, `${String(data.pageNo).padStart(2, '0')} / ${String(total).padStart(2, '0')}`)] : []),
    ])] : []),
  ])

  // 压暗：标题在哪头就压哪头。风格包的 scrim 决定力度 ——
  // 亮照片配轻压暗，白字直接糊掉；这是上一版最常见的翻车方式
  const a = edit.shadeOpacity === undefined ? scrimAlpha(st.scrim) : edit.shadeOpacity * .45
  const tint = darkText ? '247,244,238' : '7,14,16'
  const topA = st.anchor === 'top' ? a * 2 : a * 0.75
  // 底部永远要压：关键词条和页码都在那儿
  const botA = edit.shadeOpacity === undefined ? Math.max(st.anchor === 'bottom' ? a * 2.1 : a * 1.6, 0.55) : a * 2
  const shade = (deg: number, peak: number) =>
    `linear-gradient(${deg}deg,rgba(${tint},${peak.toFixed(3)}) 0%,rgba(${tint},${(peak * 0.44).toFixed(3)}) 52%,rgba(${tint},0) 100%)`

  const root = box({ width: '100%', height: '100%', position: 'relative' }, [
    photoEl,
    // 居中落款时整幅轻压一层，否则标题落在照片最花的地方无处可躲
    ...(st.anchor === 'center' ? [box({
      position: 'absolute', left: area.left, top: area.top,
      width: area.width, height: area.height,
      background: `rgba(${tint},${(a * 0.72).toFixed(3)})`,
    }, [])] : []),
    box({
      position: 'absolute', left: area.left, top: area.top,
      width: area.width, height: area.height * (isCover ? 0.62 : 0.56),
      background: shade(180, Math.min(topA, 0.82)),
    }, []),
    box({
      position: 'absolute', left: area.left, bottom: bottomBase,
      width: area.width,
      height: area.height * (st.anchor === 'bottom' ? 0.56 : bullets.length ? 0.42 : 0.3),
      background: st.anchor === 'bottom' && darkText ? shade(0, Math.min(botA, 0.86))
        : `linear-gradient(0deg,rgba(6,12,13,${Math.min(botA, 0.86).toFixed(3)}) 0%,rgba(6,12,13,${(Math.min(botA, 0.86) * 0.42).toFixed(3)}) 58%,rgba(6,12,13,0) 100%)`,
    }, []),
    ...(st.anchor === 'bottom' && darkText ? [box({
      position: 'absolute', left: area.left, bottom: bottomBase,
      width: area.width, height: 14 * u,
      background: 'linear-gradient(0deg,rgba(6,12,13,.8) 0%,rgba(6,12,13,0) 100%)',
    }, [])] : []),
    // 装裱：四边内缩的发丝框，或只在底栏上方留一条
    ...(st.frame === 'inset' ? [box({
      position: 'absolute', left: area.left + 3 * u, top: area.top + 3 * u,
      width: area.width - 6 * u, height: area.height - 6 * u,
      borderWidth: 1, borderStyle: 'solid', borderColor: hair,
    }, [])] : []),
    ...(st.frame === 'baseline' ? [box({
      position: 'absolute', left: area.left + pad, bottom: bottomBase + 3.4 * u,
      width: innerW, height: 1, background: hair,
    }, [])] : []),
    masthead, titleBlock, bottom,
    ...(subtitle && separateSubtitle ? [box({position:'absolute',left:W * (edit.subtitleX ?? 7) / 100,top:H * (edit.subtitleY ?? 48) / 100,width:Math.min(textWidth,W * (100 - (edit.subtitleX ?? 7)) / 100),justifyContent:alignItems},[subtitle])] : []),
    ...(bulletBlock && separateBullets ? [box({position:'absolute',left:W * (edit.bulletsX ?? 7) / 100,top:H * (edit.bulletsY ?? 72) / 100,width:Math.min(textWidth,W * (100 - (edit.bulletsX ?? 7)) / 100)},[bulletBlock])] : []),
  ])

  const lang = (o.lang ?? 'zh-CN') as Parameters<typeof getFonts>[0]
  const fonts = await getFonts(lang, ((st.fontScheme ?? o.fontScheme ?? 'serif') as FontScheme))
  const extraFonts = (await Promise.all((['subtitleFont','bulletsFont'] as const).map(async (key) => {
    if (!edit[key]) return []
    const face = (await getFonts(lang,edit[key])).find(f=>f.name === 'Sans' && f.weight === 800)
    return face ? [{...face,name:key === 'subtitleFont' ? 'Subtitle' : 'Bullets',weight:400 as const}] : []
  }))).flat()

  const svg = await satori(root as never, {
    width: W, height: H,
    fonts: [...fonts,...extraFonts] as never,
  })
  return sharp(new Resvg(svg).render().asPng()).png().toBuffer()
}
