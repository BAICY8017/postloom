// ============================================================
// 页面构造器
//
// 这里是「一份数据 → 多平台自动重排」真正发生的地方。
// 不是裁剪：横版把上图下文改成左图右文、砍掉次要行、缩小字号，
// 竖版则保留完整层次。同一份 fields 喂进来，出来的是各平台各自
// 合适的版面，而不是同一张图裁四次。
// ============================================================
import { type StylePack, DEFAULT_STYLE, scrimAlpha } from './styles'
import {
  box, txt, lines, photo, chrome, chromeScrim, masthead, hairline, eyebrow,
  fitSize, fitParagraph, wrapLines,
  SCRIM, FALLBACK_A, FALLBACK_B,
  type El, type Brand,
} from './primitives'

export type LayoutMode = 'vertical' | 'square' | 'horizontal' | 'fullscreen'

/** 页面定义，来自 layout_template.spec.pages[mode] */
export interface PageDef {
  type: 'cover' | 'split' | 'overlay' | 'stat' | 'cta' | 'endcard'
  /** 封面样式：默认是底部压字，banner 是对标账号那种中部横条 */
  variant?: 'default' | 'banner'
  /** 取哪一段数据，支持 compares.0 这样的路径 */
  from?: string
  /** split 页是否显示「产品 vs 定制」对比块 */
  vs?: boolean
}

export interface RenderCtx {
  u: number
  /** 当前语言。影响标点选择等排版细节 */
  lang?: string
  /** 母题。品牌宣传帖和日常内容帖的品牌固定块详略不同 */
  topicType?: string
  /** 风格包。决定对齐/装饰/边框/压暗，见 styles.ts */
  style?: StylePack
  /** 固定封面图（data URI）。设了就不走自动选图 */
  fixedCover?: string | null
  /** 画布高度，同样以 u 为单位（u = 宽/100）。正文按它算纵向预算 */
  hU: number
  mode: LayoutMode
  brand: Brand
  data: Record<string, unknown>
  /** 依次取下一张素材图（data URI）；素材不够时返回 null，退回渐变 */
  nextPhoto: () => string | null
}

/** 按 compares.0 这样的路径取值 */
function pick(data: Record<string, unknown>, path?: string): Record<string, unknown> {
  if (!path) return {}
  let cur: unknown = data
  for (const seg of path.split('.')) {
    if (cur == null) return {}
    cur = Array.isArray(cur) ? cur[Number(seg)] : (cur as Record<string, unknown>)[seg]
  }
  return (cur as Record<string, unknown>) ?? {}
}

const S = (v: unknown, d = '') => (v == null ? d : String(v))
const A = (v: unknown): unknown[] => (Array.isArray(v) ? v : v == null ? [] : [v])

// ------------------------------------------------------------
// 封面
// ------------------------------------------------------------
function coverPage(c: RenderCtx, def: PageDef, page: number, total: number): El {
  const { u, brand, data } = c
  const horiz = c.mode === 'horizontal'
  const title = A(data.title)
  const subtitle = A(data.subtitle)

  // 对标账号那种：品牌名在顶、标题压在中上部的半透明横条里、
  // 底部是要点 + 大写水印 + 英文副标 + 关键词条。
  // 这些装饰文字不随内容变，全部来自品牌配置
  if (def.variant === 'banner') return coverBanner(c, page, total)

  return box(
    { width: '100%', height: '100%', position: 'relative', flexDirection: 'column' },
    [
      photo(c.nextPhoto(), FALLBACK_A),
      box({ position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, background: SCRIM }, []),
      insetFrame(u),
      ...chrome(u, brand, page, total),
      box(
        {
          position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
          padding: horiz ? `${7 * u}px ${8 * u}px` : 7 * u,
          flexDirection: 'column',
          justifyContent: horiz ? 'center' : 'flex-end',
          color: '#fff',
        },
        [
          txt(
            {
              fontSize: (horiz ? 2.6 : 3.6) * u, letterSpacing: 0.28 * u,
              color: brand.gold, marginBottom: (horiz ? 2 : 3) * u, fontWeight: 600,
            },
            S(data.kicker),
          ),
          // 横版空间有限：标题合成一行、字号压小
          lines(
            {
              // 文案长度不可控，字号让步以免折行顶乱整页
              fontSize: fitSize(
                horiz ? [title.join('')] : title,
                horiz ? 84 : 86, horiz ? 7 : 10.4,
              ) * u,
              fontWeight: 800, lineHeight: 1.24, letterSpacing: 0.01 * u,
            },
            horiz ? [title.join('')] : title,
          ),
          box(
            {
              width: 16 * u, height: 0.9 * u, background: brand.gold,
              marginTop: (horiz ? 3 : 4.5) * u, marginBottom: (horiz ? 2.4 : 3.4) * u,
            },
            [],
          ),
          lines(
            { fontSize: (horiz ? 2.9 : 4) * u, color: 'rgba(255,255,255,0.86)', lineHeight: 1.6 },
            horiz ? subtitle.slice(0, 1) : subtitle,
          ),
          ...(horiz || !data.foot
            ? []
            : [txt({ fontSize: 3.2 * u, color: 'rgba(255,255,255,0.6)', marginTop: 3.4 * u }, S(data.foot))]),
        ],
      ),
    ],
  )
}

/** 半透明深色卡片。文字压在照片上时靠它保证任何照片都读得清 */
const CARD = 'rgba(13,19,21,0.68)'

/**
 * 内嵌发丝边框 —— 杂志版式的惯用手法：
 * 距四边一小段处围一圈极细白线，画面立刻「装裱」起来。
 */
const insetFrame = (u: number, alpha = 0.32): El =>
  box({
    position: 'absolute', top: 2.8 * u, left: 2.8 * u, right: 2.8 * u, bottom: 2.8 * u,
    borderWidth: 1, borderStyle: 'solid', borderColor: `rgba(255,255,255,${alpha})`,
  }, [])

function coverBanner(c: RenderCtx, page: number, total: number): El {
  const { u, brand, data } = c
  const horiz = c.mode === 'horizontal'
  const title = A(data.title)
  const bullets = A(data.subtitle)
  const b = brand as Brand & { watermark?: string; subtitleEn?: string; keywords?: string }

  // 水印单行自适应：字距也占宽度，要一起算进预算 ——
  // 之前「Example Brand」折成两行就是漏算了字距
  // 品牌宣传帖 = 公司门面，固定块给足；日常内容帖只留水印和关键词条，
  // 把版面让给主题（用户选的 C 方案：分场景）
  const isBrandPost = c.topicType === 'brand'
  // 超宽画布（公众号头图 2.35:1 这类）纵向空间只有正常横版的一半，
  // 品牌固定块全塞进去就会「品牌名被金线穿过、水印和关键词条叠住」。
  // 这种画幅只保留刊头和标题，其余一律让路
  const ultraWide = c.hU < 48
  const st = c.style ?? DEFAULT_STYLE
  const left = st.align === 'left'
  const alignItems = left ? 'flex-start' : 'center'
  const wmText = b.watermark ? `- ${b.watermark} -` : ''
  const wmTrack = 1.1
  const wmMax = isBrandPost ? (horiz ? 5.6 : 8.6) : (horiz ? 3.6 : 5.4)
  const wmSize = wmText
    ? Math.min(fitSize([wmText], (horiz ? 80 : 86) - wmText.length * wmTrack, wmMax), wmMax)
    : 0

  // 白字压在夜景灯光上会糊掉（真实反馈：「字都看不清」）。
  // 对标账号靠的不是加框，是整图压暗 + 字自带投影 ——
  // 框会把画面切碎，投影只托住字本身
  const SH = '0 0.35em 1.1em rgba(0,0,0,0.9), 0 0 0.35em rgba(0,0,0,0.75)'

  return box(
    { width: '100%', height: '100%', position: 'relative', flexDirection: 'column' },
    [
      photo(c.fixedCover ?? c.nextPhoto(), FALLBACK_A),
      // 整幅压一层：夜景这类高对比照片，只压上下两头中间照样刺眼
      box({
        position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
        background: `rgba(8,12,14,${scrimAlpha(st.scrim)})`,
      }, []),
      box({
        position: 'absolute', top: 0, left: 0, right: 0, height: 30 * u,
        background: 'linear-gradient(180deg, rgba(8,12,14,0.72) 0%, rgba(8,12,14,0) 100%)',
      }, []),
      // 底部这一层要够高够深：要点、水印、英文副标、关键词全在这块里
      box({
        position: 'absolute', left: 0, right: 0, bottom: 0, height: (ultraWide ? 34 : 66) * u,
        background: 'linear-gradient(0deg, rgba(8,12,14,0.96) 0%, rgba(8,12,14,0.78) 34%, rgba(8,12,14,0.3) 70%, rgba(8,12,14,0) 100%)',
      }, []),
      ...(st.frame === 'inset' ? [insetFrame(u)] : []),
      ...(st.frame === 'baseline'
        ? [box({ position: 'absolute', left: 7 * u, right: 7 * u, bottom: 4.6 * u,
                 height: 1, background: 'rgba(255,255,255,0.34)' }, [])]
        : []),

      box(
        {
          position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
          padding: ultraWide
            ? `${4 * u}px ${6 * u}px ${4 * u}px`
            : `${6 * u}px ${7 * u}px ${7 * u}px`,
          flexDirection: 'column', color: '#fff',
        },
        [
          // 顶部刊头：logo 居中压在画面上，品牌名在它下面 ——
          // 同类品牌账号常见的做法：小、疏、居中，
          // 不带白底方块。logo 的白背景在 loadLogo 那步已经抠掉
          ...(brand.logoLight
            ? [{
                type: 'img',
                props: {
                  src: brand.logoLight as string,
                  style: {
                    height: (horiz ? 5.6 : 8.4) * u, objectFit: 'contain',
                    alignSelf: alignItems, marginBottom: 1.8 * u,
                  },
                },
              } as El]
            : []),
          txt(
            {
              fontSize: (horiz ? 2.4 : 3) * u, letterSpacing: 0.5 * u,
              fontWeight: 600, color: 'rgba(255,255,255,0.95)', alignSelf: alignItems,
              textShadow: SH,
            },
            b.badge,
          ),
          // 刊头下压一道金色发丝线，把 logo 和品牌名收成一个整体
          ...(ultraWide ? [] : [
            box({ width: 13 * u, height: 0.26 * u, background: brand.gold, opacity: 0.85,
                  alignSelf: alignItems, marginTop: 1.6 * u }, []),
          ]),

          // 标题：不套框，直接压在画面上（原来那个半透明灰框像占位控件）。
          // 上下的装饰按风格包切换 —— 金线 / 实心色块 / 方括号 / 不加
          box(
            {
              marginTop: (horiz ? 3 : 8) * u,
              flexDirection: 'column', alignItems,
              ...(st.accent === 'block'
                ? { borderLeftWidth: 0.9 * u, borderLeftStyle: 'solid',
                    borderLeftColor: brand.gold, paddingLeft: 3.4 * u }
                : {}),
            },
            [
              ...(st.accent === 'rule'
                ? [box({ width: 9 * u, height: 0.3 * u, background: brand.gold,
                         marginBottom: (horiz ? 2.4 : 3.4) * u }, [])]
                : []),
              lines(
                {
                  fontSize: fitSize(title, horiz ? 72 : 78, horiz ? 5.6 : 8.2) * u,
                  fontWeight: 800, lineHeight: st.leading,
                  textAlign: left ? 'left' : 'center',
                  letterSpacing: 0.1 * st.track * u, textShadow: SH,
                },
                st.accent === 'bracket'
                  ? title.map((t, i) =>
                      i === 0 ? `【${S(t)}` : i === title.length - 1 ? `${S(t)}】` : S(t))
                  : title,
              ),
              ...(st.accent === 'rule'
                ? [box({ width: 9 * u, height: 0.3 * u, background: brand.gold,
                         marginTop: (horiz ? 2.4 : 3.4) * u }, [])]
                : []),
            ],
          ),

          // 把下面的信息推到底部
          box({ flex: 1 }, []),

          // 要点：居中排在底纱最深处，金色小方块当项目符 ——
          // 原来左对齐、飘在渐变边缘的亮部上，正是糊掉的那几行
          ...(bullets.length && !horiz && !ultraWide
            ? [box({ flexDirection: 'column', alignItems, gap: 1.7 * u }, [
                ...bullets.map((t) => box({ alignItems: 'center', gap: 1.6 * u }, [
                  box({ width: 0.9 * u, height: 0.9 * u, background: brand.gold,
                        opacity: 0.95 }, []),
                  txt({
                    fontSize: 3.2 * u, color: '#fff',
                    letterSpacing: 0.06 * u, textShadow: SH,
                  }, S(t)),
                ])),
              ])]
            : []),

          // 大写水印：单行、宽字距
          ...(wmText && !ultraWide
            ? [txt(
                {
                  fontSize: wmSize * u, fontWeight: 800,
                  letterSpacing: wmTrack * u, color: 'rgba(255,255,255,0.95)',
                  marginTop: (horiz ? 1.6 : 3.6) * u, alignSelf: alignItems,
                  textShadow: SH,
                },
                wmText,
              )]
            : []),

          // 英文副标只在品牌宣传帖出现。日常内容帖三条并排看会显得
          // 「底下半张都一样」—— 品牌一致性只留水印和关键词条就够
          ...(b.subtitleEn && isBrandPost && !ultraWide
            ? [txt(
                {
                  fontSize: (horiz ? 2 : 2.7) * u, letterSpacing: 0.42 * u,
                  color: 'rgba(255,255,255,0.72)', marginTop: 1.2 * u, alignSelf: 'center',
                  textShadow: SH,
                },
                b.subtitleEn,
              )]
            : []),

          // 关键词条：上面衬一条极细的分隔线
          ...(b.keywords && !ultraWide
            ? [
                box({
                  height: 1, alignSelf: 'stretch',
                  marginTop: (horiz ? 1.8 : 3.4) * u, marginLeft: 10 * u, marginRight: 10 * u,
                  background: 'rgba(255,255,255,0.26)',
                }, []),
                txt(
                  {
                    fontSize: (horiz ? 2.3 : 3) * u, fontWeight: 600,
                    color: '#fff', marginTop: (horiz ? 1.6 : 2.6) * u,
                    alignSelf: 'center', letterSpacing: 0.16 * u, textShadow: SH,
                  },
                  b.keywords,
                ),
              ]
            : []),
        ],
      ),
      // 只要页码：品牌名在横幅里已经居中画过一次了
      txt(
        {
          position: 'absolute', top: 6 * u, right: 7 * u,
          fontSize: 3.1 * u, color: 'rgba(255,255,255,0.9)', textShadow: SH,
        },
        `${page} / ${total}`,
      ),
    ],
  )
}

function overlayPage(c: RenderCtx, def: PageDef, page: number, total: number): El {
  const { u, brand } = c
  const horiz = c.mode === 'horizontal'
  const d = pick(c.data, def.from)
  // 对标账号那里是【按需定制】这种短标签，取小标而不是整句标题 ——
  // 标题动辄十几个字，塞进方括号会折行、气质全变
  const heading = S(d.idx) || A(d.h).join('')
  const body = S(d.p)

  // 【】是 CJK 标点，拉丁字体里没有这两个字形，
  // 英文版直接渲成豆腐块。按语言换标点
  const cjk = !c.lang || c.lang.startsWith('zh') || c.lang === 'ja'
  const wrapped = heading ? (cjk ? `【${heading}】` : heading.toUpperCase()) : ''

  // 卡片宽度内的可用字宽，用来估正文占几行
  const availW = horiz ? 58 : 78
  const bodySize = fitParagraph(body, availW, horiz ? 22 : 30, horiz ? 2.6 : 3.5)

  return box(
    { width: '100%', height: '100%', position: 'relative', flexDirection: 'column' },
    [
      photo(c.nextPhoto(), page % 2 === 0 ? FALLBACK_B : FALLBACK_A),
      box({ position: 'absolute', top: 0, left: 0, right: 0, height: 20 * u,
            background: 'linear-gradient(180deg, rgba(12,18,20,0.58) 0%, rgba(12,18,20,0) 100%)' }, []),
      // 底部加一层长渐变：卡片压在它上面才像「长在画面里」，
      // 而不是一块贴上去的黑方块
      box({ position: 'absolute', left: 0, right: 0, bottom: 0, height: 62 * u,
            background: 'linear-gradient(0deg, rgba(10,15,17,0.9) 0%, rgba(10,15,17,0.45) 52%, rgba(10,15,17,0) 100%)' }, []),
      insetFrame(u, 0.22),
      ...chrome(u, brand, page, total),

      box(
        {
          position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
          padding: horiz ? `${7 * u}px ${7 * u}px` : `${7 * u}px ${6.4 * u}px ${8 * u}px`,
          flexDirection: 'column',
          // 内容压在下三分之一：原来整块居中，上下各留一大片死白，
          // 看着像没排完（真实反馈：版面不高级）
          justifyContent: 'flex-end',
        },
        [
          ...(wrapped ? [
            box({ marginBottom: 2.6 * u }, [eyebrow(u, brand, wrapped, true)]),
          ] : []),
          box(
            {
              flexDirection: 'column',
              background: 'rgba(10,15,17,0.52)',
              borderWidth: 1, borderStyle: 'solid', borderColor: 'rgba(255,255,255,0.22)',
              padding: horiz ? `${3.6 * u}px ${4.2 * u}px` : `${4.6 * u}px ${5 * u}px`,
            },
            [
              txt(
                {
                  fontSize: bodySize * u, lineHeight: 1.92,
                  letterSpacing: 0.04 * u, color: 'rgba(255,255,255,0.97)',
                },
                body,
              ),
            ],
          ),
        ],
      ),
    ],
  )
}

/** 封底：固定的一张图铺满，不叠任何内容文字 */
function endcardPage(c: RenderCtx, _d: PageDef, _p: number, _t: number): El {
  return box(
    { width: '100%', height: '100%', position: 'relative' },
    [photo(c.nextPhoto(), FALLBACK_A)],
  )
}

// ------------------------------------------------------------
// 图文页：竖版上图下文，横版左图右文
// ------------------------------------------------------------
function splitPage(c: RenderCtx, def: PageDef, page: number, total: number): El {
  const { u, brand } = c
  const horiz = c.mode === 'horizontal'
  const d = pick(c.data, def.from)
  const withVs = def.vs !== false && Boolean(d.bad)

  // 有对比块的页文字量大得多，图片区让出高度 ——
  // 版式该按内容多少调整比例，而不是所有页一刀切
  const imgPane = box(
    { flex: horiz ? 1 : withVs ? 0.8 : 1.15, position: 'relative' },
    [
      photo(c.nextPhoto(), page % 2 === 0 ? FALLBACK_B : FALLBACK_A),
      ...(horiz ? [] : [chromeScrim(u), ...chrome(u, brand, page, total)]),
    ],
  )

  // 对比块的字号也自适应：它和正文抢同一块高度，
  // 两边都固定就一定有一边溢出
  const vsSize = (horiz ? 2.4 : 3.2)
  const vsBoxW = horiz ? 32 : 35            // 单个对比框的内容宽度
  const vsTextLines = withVs
    ? Math.max(wrapLines(S(d.bad), vsBoxW, vsSize), wrapLines(S(d.good), vsBoxW, vsSize))
    : 0

  // 正文的纵向预算 = 文字面高度 − 内边距 − 小标 − 标题 − 对比块。
  // 对比块的高度必须按实际文字算：拍个固定值的话，
  // AI 多写一行就把正文预算吃光，正文被切掉（踩过一次）
  const vsH = withVs
    ? (horiz ? 2.4 : 3.4)                    // 与正文的间距
      + 2.8 * 2                              // 上下内边距
      + 2.7 + 1                              // 「产品 / 定制」标签
      + vsTextLines * vsSize * 1.5
      + (horiz ? vsTextLines * vsSize * 1.5 + 8.2 : 0)  // 横版上下堆叠，占两份
    : 2

  const paneH = horiz ? c.hU : c.hU / (withVs ? 1.8 : 2.15)
  const titleLines = Math.max(A(d.h).length, 1)
  const bodyH = paneH
    - (horiz ? 12 : 13)                        // 上下内边距
    - (horiz ? 4.1 : 5.6)                      // 小标 + 间距
    - titleLines * (horiz ? 5 : 6.6) * 1.32 - (horiz ? 2 : 3)
    - vsH

  // 对比块自己也不许无限长：超过 4 行就收字号
  const vsFit = vsTextLines > 4 ? vsSize * (4 / vsTextLines) : vsSize

  const txtPane = box(
    {
      flex: 1, background: '#fff', color: '#16211f',
      padding: horiz ? `${6 * u}px ${6 * u}px` : `${6.5 * u}px ${7 * u}px`,
      flexDirection: 'column', position: 'relative',
    },
    [
      ...(horiz ? chrome(u, brand, page, total, false) : []),
      txt(
        {
          fontSize: (horiz ? 2.3 : 3) * u, letterSpacing: 0.24 * u,
          color: brand.main, fontWeight: 700, marginBottom: (horiz ? 1.8 : 2.6) * u,
        },
        S(d.idx),
      ),
      lines(
        {
          fontSize: fitSize(A(d.h), horiz ? 38 : 86, horiz ? 5 : 6.6) * u,
          fontWeight: 800, lineHeight: 1.32, marginBottom: (horiz ? 2 : 3) * u,
        },
        A(d.h),
      ),
      // 用 flex:1 占住剩余空间，对比块排在它后面。
      // 若改回 marginTop:'auto'，正文超长时会被对比块盖住
      box({ flex: 1, flexDirection: 'column', overflow: 'hidden' }, [
        txt(
          {
            fontSize: fitParagraph(
              S(d.p), horiz ? 38 : 86, Math.max(bodyH, 6), horiz ? 2.6 : 3.7,
            ) * u,
            lineHeight: 1.72, color: '#4a5a58',
          },
          S(d.p),
        ),
      ]),
      ...(withVs
        ? [
            box(
              {
                flexShrink: 0, gap: 2.6 * u, paddingTop: (horiz ? 2.4 : 3.4) * u,
                flexDirection: horiz ? 'column' : 'row',
              },
              [
                box(
                  {
                    flex: 1, borderRadius: 1.6 * u, padding: `${2.8 * u}px ${3 * u}px`,
                    background: '#f6f1ee', flexDirection: 'column',
                  },
                  [
                    txt(
                      { fontSize: 2.7 * u, letterSpacing: 0.14 * u, color: '#8b6b5c', fontWeight: 600, marginBottom: u, opacity: 0.75 },
                      '产品',
                    ),
                    lines({ fontSize: vsFit * u, color: '#8b6b5c', lineHeight: 1.5 }, S(d.bad)),
                  ],
                ),
                box(
                  {
                    flex: 1, borderRadius: 1.6 * u, padding: `${2.8 * u}px ${3 * u}px`,
                    background: brand.light, flexDirection: 'column',
                  },
                  [
                    txt(
                      { fontSize: 2.7 * u, letterSpacing: 0.14 * u, color: '#0d4a44', fontWeight: 600, marginBottom: u, opacity: 0.75 },
                      '定制',
                    ),
                    lines({ fontSize: vsFit * u, color: '#0d4a44', fontWeight: 600, lineHeight: 1.5 }, S(d.good)),
                  ],
                ),
              ],
            ),
          ]
        : []),
    ],
  )

  return box({ width: '100%', height: '100%', flexDirection: horiz ? 'row' : 'column' }, [imgPane, txtPane])
}

// ------------------------------------------------------------
// 数据页
// ------------------------------------------------------------
function statPage(c: RenderCtx, def: PageDef, page: number, total: number): El {
  const { u, brand } = c
  const horiz = c.mode === 'horizontal'
  const s = pick(c.data, def.from ?? 'stat')
  const rows = A(s.rows) as Record<string, unknown>[]
  const title = A(s.title)

  return box(
    {
      width: '100%', height: '100%', position: 'relative',
      background: `linear-gradient(160deg, ${brand.deep}, #0a2a2a)`,
      // 角标是绝对定位的，横版内容区必须把它的高度让出来
      padding: horiz ? `${13 * u}px ${8 * u}px ${6 * u}px` : `${8 * u}px ${7 * u}px`,
      flexDirection: 'column', color: '#fff', justifyContent: 'center',
    },
    [
      ...chrome(u, brand, page, total),
      lines(
        {
          fontSize: fitSize(horiz ? [title.join(' · ')] : title, horiz ? 84 : 86, horiz ? 4.6 : 6.4) * u,
          fontWeight: 800, lineHeight: 1.3,
        },
        horiz ? [title.join(' · ')] : title),
      txt(
        { fontSize: (horiz ? 2.6 : 3.5) * u, color: 'rgba(255,255,255,0.66)', marginTop: 1.6 * u, marginBottom: (horiz ? 3 : 6) * u },
        S(s.sub),
      ),
      box(
        { flexDirection: horiz ? 'row' : 'column', gap: (horiz ? 4 : 3.4) * u },
        rows.map((r, i) =>
          box(
            {
              ...(horiz ? { flex: 1 } : {}),
              alignItems: horiz ? 'flex-start' : 'baseline',
              flexDirection: horiz ? 'column' : 'row',
              gap: horiz ? u : 3 * u,
              ...(!horiz && i < rows.length - 1
                ? {
                    borderBottomWidth: 1, borderBottomStyle: 'solid',
                    borderBottomColor: 'rgba(255,255,255,0.14)', paddingBottom: 3 * u,
                  }
                : {}),
            },
            [
              box({ alignItems: 'baseline', ...(horiz ? {} : { minWidth: 22 * u }) }, [
                txt({ fontSize: (horiz ? 8 : 11) * u, fontWeight: 800, color: brand.gold, lineHeight: 1 }, S(r.n)),
                txt({ fontSize: (horiz ? 3 : 4) * u, color: brand.gold, marginLeft: u }, S(r.unit)),
              ]),
              box({ flexDirection: 'column' }, [
                txt({ fontSize: (horiz ? 2.8 : 3.7) * u, color: 'rgba(255,255,255,0.9)', lineHeight: 1.5 }, S(r.l)),
                txt({ fontSize: (horiz ? 2.2 : 3) * u, color: 'rgba(255,255,255,0.5)', marginTop: 0.6 * u }, S(r.s)),
              ]),
            ],
          ),
        ),
      ),
    ],
  )
}

// ------------------------------------------------------------
// 引导页 —— 私域转化的落点，横版砍掉列表只留引导框
// ------------------------------------------------------------
function ctaPage(c: RenderCtx, def: PageDef, page: number, total: number): El {
  const { u, brand } = c
  const horiz = c.mode === 'horizontal'
  const t = pick(c.data, def.from ?? 'cta')
  const items = A(t.items)
  const head = A(t.h)

  const titleSize = fitSize(head, horiz ? 84 : 85, horiz ? 5.4 : 7.4)
  const boxTitleSize = horiz ? 3.4 : 4.3
  const boxSubSize = horiz ? 2.4 : 3.1
  const bodyW = horiz ? 80 : 78

  // 行动框的实际高度要按文字算 —— 拍固定值的话，AI 多写一行
  // 就会把要点挤到框底下（这一版就踩了：第 4 条被压住了）
  const boxH = 10                                    // 上下内边距
    + boxTitleSize * 1.3 + 1.8
    + wrapLines(S(t.boxSub), bodyW - 10, boxSubSize) * boxSubSize * 1.72

  const fixed = (horiz ? 12 : 13)                    // 页面上下内边距
    + 7 + (horiz ? 3 : 4.6) + 1                      // 刊头 + 间距 + 分隔线
    + (t.kicker ? 2.7 * 1.6 + (horiz ? 2 : 3) : 0)   // 小标
    + head.length * titleSize * 1.3
    + 0.4 + (horiz ? 2.2 : 3.2) + (horiz ? 2.4 : 3.6) // 金线及其上下间距
    + boxH + (horiz ? 2 : 3)
    + (t.sign ? 3.4 + 1 + 2.2 + 2.8 * 1.6 : 0)

  const budget = Math.max(c.hU - fixed, 8)

  // 要点在剩余高度里自适应：字号从大往小试，配合行距和条目间距一起收
  let itemSize = horiz ? 2.6 : 3.5
  let pad = 2.4
  const measure = (size: number, p: number) =>
    items.reduce<number>((sum, line) =>
      sum + wrapLines(S(line), bodyW - 6, size) * size * 1.68 + p * 2 + 1, 0)
  while (itemSize > 2.3 && measure(itemSize, pad) > budget) {
    itemSize -= 0.12
    pad = Math.max(1.2, pad - 0.06)
  }

  return box(
    {
      width: '100%', height: '100%', position: 'relative', background: '#fff', color: '#16211f',
      padding: horiz ? `${6 * u}px ${8 * u}px` : `${6 * u}px ${7.5 * u}px ${7 * u}px`,
      flexDirection: 'column',
    },
    [
      // 刊头排在文档流里，不再绝对定位 ——
      // 之前正文垂直居中后会顶上去，和角标叠成一团（真实反馈）
      box({ alignItems: 'center', marginBottom: (horiz ? 3 : 4.6) * u },
        masthead(u, brand, page, total, false)),
      hairline(u, false, 0.14),

      box({ flex: 1, flexDirection: 'column', justifyContent: 'center', overflow: 'hidden' }, [
        ...(t.kicker
          ? [box({ marginBottom: (horiz ? 2 : 3) * u }, [eyebrow(u, brand, S(t.kicker), false)])]
          : []),
        lines(
          { fontSize: titleSize * u, fontWeight: 800, lineHeight: 1.3, letterSpacing: 0.02 * u },
          head,
        ),
        // 标题下的金色短横：整页唯一的强调色，收住上半部分
        box({ width: 11 * u, height: 0.4 * u, background: brand.gold,
              marginTop: (horiz ? 2.2 : 3.2) * u, marginBottom: (horiz ? 2.4 : 3.6) * u }, []),

        // 要点之间用发丝线分节，比一列圆点利落
        ...(horiz ? [] : items.flatMap((line, i) => [
          ...(i ? [hairline(u, false, 0.1)] : []),
          box({ paddingTop: pad * u, paddingBottom: pad * u,
                alignItems: 'flex-start', gap: 2.4 * u }, [
            txt({ fontSize: itemSize * 0.7 * u, color: brand.gold, fontWeight: 800,
                  lineHeight: 2.3 }, String(i + 1).padStart(2, '0')),
            txt({ fontSize: itemSize * u, color: '#33403e', lineHeight: 1.68, flex: 1 }, S(line)),
          ]),
        ])),
      ]),

      // 行动框：细边框 + 极浅底，左上角一道金线压住。
      // 原来是一整块浅灰圆角，像表单控件不像版面
      box(
        {
          marginTop: (horiz ? 2 : 3) * u, flexShrink: 0,
          borderWidth: 1, borderStyle: 'solid', borderColor: 'rgba(18,112,126,0.28)',
          background: 'rgba(238,243,244,0.55)', position: 'relative',
          padding: horiz ? `${3.4 * u}px ${4 * u}px` : `${5 * u}px ${5 * u}px`,
          flexDirection: 'column', alignItems: 'center',
        },
        [
          box({ position: 'absolute', top: 0, left: 0, width: 9 * u, height: 0.4 * u,
                background: brand.gold }, []),
          txt({ fontSize: boxTitleSize * u, fontWeight: 800, color: '#0d4a44',
                letterSpacing: 0.04 * u, marginBottom: 1.8 * u }, S(t.boxTitle)),
          lines({ fontSize: boxSubSize * u, color: '#4d6b66', lineHeight: 1.72,
                  textAlign: 'center' }, S(t.boxSub)),
        ],
      ),

      ...(horiz || !t.sign
        ? []
        : [
            box({ marginTop: 3.4 * u, marginBottom: 2.2 * u }, [hairline(u, false, 0.12)]),
            txt({ fontSize: 2.8 * u, color: '#8a9a97', letterSpacing: 0.14 * u,
                  textAlign: 'center', alignSelf: 'center' }, S(t.sign)),
          ]),
    ],
  )
}

const BUILDERS = {
  cover: coverPage,
  split: splitPage,
  overlay: overlayPage,
  stat: statPage,
  cta: ctaPage,
  endcard: endcardPage,
} as const

/** 哪些页型要吃掉一张素材图 —— 用于预估需要几张图 */
export const PHOTO_PAGES = new Set(['cover', 'split', 'overlay', 'endcard'])

export function buildPage(c: RenderCtx, def: PageDef, page: number, total: number): El {
  const fn = BUILDERS[def.type]
  if (!fn) throw new Error(`未知页型：${def.type}`)
  return fn(c, def, page, total)
}
