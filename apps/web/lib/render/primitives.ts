// ============================================================
// Satori 渲染原语
//
// 三条硬性约束（实验阶段踩出来的，改动时不要绕开）：
//  ① 多子节点的容器必须显式 display:flex，否则 Satori 直接报错
//  ② 不支持 cqw 等容器查询单位 —— 一律按画布宽度换算成 px（u = width/100），
//     这样同一套版式在 1080 和 1200 宽下比例完全一致
//  ③ 不处理字符串里的 \n —— 多行文本必须拆成多个块
// ============================================================

export type Style = Record<string, unknown>

export interface El {
  type: string
  props: {
    style?: Style
    children?: El[] | string
    [k: string]: unknown
  }
}

/** 容器。Satori 要求显式 flex，这里统一带上 */
export const box = (style: Style, children: El[]): El => ({
  type: 'div',
  props: { style: { display: 'flex', ...style }, children },
})

// 所有文字统一走这个族名 —— 具体加载哪套字由语言决定（见 fonts.ts）
export const FONT_FAMILY = 'Sans'

export const txt = (style: Style, content: unknown): El => ({
  type: 'div',
  props: {
    style: { display: 'flex', fontFamily: FONT_FAMILY, ...style },
    children: String(content ?? ''),
  },
})

/** 多行文本：Satori 不认 \n，拆成多个块自己排 */
export const lines = (style: Style, arr: unknown, gap = 0): El =>
  box(
    { flexDirection: 'column', gap },
    (Array.isArray(arr) ? arr : String(arr ?? '').split('\n'))
      .filter((t) => String(t).length > 0)
      .map((t) => txt(style, t)),
  )

/** 背景照片。没有真实素材时退回渐变色块，版式照样成立 */
export const photo = (src: string | null, fallback: string): El =>
  src
    ? {
        type: 'img',
        props: {
          src,
          style: {
            position: 'absolute', top: 0, left: 0, width: '100%', height: '100%',
            objectFit: 'cover',
          },
        },
      }
    : box(
        { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0, background: fallback },
        [],
      )

/**
 * 按最长一行自动收字号。
 *
 * 版面字号是按「标题大概几个字」定的，但文案由 AI 生成、也可能人工改，
 * 多一个字就会折行把整页顶乱。与其反复叮嘱模型数字数，不如让版面自己让步：
 * 算出最长行的视觉宽度，超了就等比缩到放得下为止，缩到下限就不再缩。
 *
 * CJK 按 1 个字宽算，拉丁字母和数字约 0.55，标点约 0.5。
 */
export function fitSize(
  content: unknown, availableU: number, baseU: number, minRatio = 0.62,
): number {
  const rows = (Array.isArray(content) ? content : String(content ?? '').split('\n'))
    .map((s) => String(s ?? ''))
  let widest = 0
  for (const row of rows) {
    let w = 0
    for (const ch of row) {
      if (/[　-鿿＀-￯]/.test(ch)) w += 1
      else if (/[a-zA-Z0-9]/.test(ch)) w += 0.55
      else w += 0.5
    }
    widest = Math.max(widest, w)
  }
  if (widest === 0) return baseU
  // 留 6% 余量：字距、字形实际前进宽度、像素取整都会让实测比估算略宽，
  // 不留余量就会正好卡在边界上折行（踩过一次）
  return Math.max(Math.min(baseU, (availableU * 0.94) / widest), baseU * minRatio)
}

/** 文字的视觉宽度，以「一个汉字」为单位 */
export function visualWidth(text: unknown): number {
  let w = 0
  for (const ch of String(text ?? '')) {
    if (/[　-鿿＀-￯]/.test(ch)) w += 1
    else if (/[a-zA-Z0-9]/.test(ch)) w += 0.55
    else w += 0.5
  }
  return w
}

/**
 * 估算一段文字在给定宽度下会折成几行。
 *
 * 用来算「这块内容会占多高」—— 版面里凡是高度取决于文字量的
 * 区块（对比块、要点列表），都必须这么算，不能拍个固定值：
 * 拍固定值的后果是 AI 多写一行，正文预算就被吃光、被切掉。
 */
export function wrapLines(text: unknown, availWU: number, sizeU: number): number {
  const rows = String(text ?? '').split('\n').filter(Boolean)
  if (!rows.length) return 0
  const perLine = Math.max((availWU * 0.97) / sizeU, 1)
  return rows.reduce((n, r) => n + Math.max(Math.ceil(visualWidth(r) / perLine), 1), 0)
}

/**
 * 段落按可用高度收字号。
 *
 * 跟 fitSize 是两回事：标题怕横向撑破，正文怕纵向溢出 ——
 * 字数一多就顶到画面底边被切掉。这里估算折行后的总高度，
 * 超出预算就缩字号，缩到下限为止。
 */
export function fitParagraph(
  text: unknown, availWU: number, availHU: number, baseU: number, lh = 1.72, minRatio = 0.46,
): number {
  const s = String(text ?? '')
  if (!s) return baseU
  let w = 0
  for (const ch of s) {
    if (/[　-鿿＀-￯]/.test(ch)) w += 1
    else if (/[a-zA-Z0-9]/.test(ch)) w += 0.55
    else w += 0.5
  }
  let size = baseU
  // 下限放得很低：正文小一点还能读，被裁掉半行就是废图
  for (let i = 0; i < 24; i++) {
    const perLine = Math.max((availWU * 0.97) / size, 1)
    if (Math.ceil(w / perLine) * size * lh <= availHU) break
    size *= 0.94
    if (size < baseU * minRatio) return baseU * minRatio
  }
  return size
}

export interface Brand {
  deep: string
  main: string
  light: string
  gold: string
  badge: string
  /** 压在照片上的浅色 logo（data URI）。没有就画金色圆点 */
  logoLight?: string | null
  /** 用在白底文字面上的深色 logo */
  logoDark?: string | null
}

export const DEFAULT_BRAND: Brand = {
  deep: '#0d3b3b',
  main: '#0b6b6b',
  light: '#e8f3f1',
  gold: '#c9a227',
  badge: '',
}

// 压在照片上的暗色渐变，保证白字在任何照片上都读得清
export const SCRIM =
  'linear-gradient(180deg, rgba(6,20,20,0.15) 0%, rgba(6,20,20,0.35) 46%, rgba(6,20,20,0.86) 100%)'
export const FALLBACK_A = 'linear-gradient(135deg, #1f4f4f 0%, #0d3b3b 45%, #123b52 100%)'
export const FALLBACK_B = 'linear-gradient(135deg, #2b4a63 0%, #0f2b3d 100%)'

/**
 * 角标区的顶部压暗层。
 * 角标是白字，压在照片上时如果那块是亮天空就完全看不见 ——
 * 真实照片一进来立刻暴露（踩过一次）。加一层很淡的渐变即可，
 * 不影响画面，但保证任何照片上都读得出。
 */
export const chromeScrim = (u: number): El =>
  box(
    {
      position: 'absolute', top: 0, left: 0, right: 0, height: 16 * u,
      background: 'linear-gradient(180deg, rgba(6,20,20,0.42) 0%, rgba(6,20,20,0) 100%)',
    },
    [],
  )

/**
 * 角标与页码，所有页共用。
 *
 * dark=true 表示压在照片上（白字），false 是白底文字面（深字）。
 * 一张图上两种底色都会出现，所以 logo 要备两版 —— 只传一版的话
 * 白 logo 压在白底上会消失。没传 logo 就退回原来的金色圆点。
 */
export const chrome = (
  u: number, brand: Brand, page: number, total: number, dark = true,
): El[] => [
  box({ position: 'absolute', top: 5.4 * u, left: 7 * u, right: 7 * u, alignItems: 'center' },
    masthead(u, brand, page, total, dark)),
]

/**
 * 刊头：logo ＋ 竖发丝线 ＋ 品牌名，右端是页码。
 *
 * 之前 logo 只有 4.2u 高、紧挨着品牌名，小得几乎看不见（真实反馈：
 * 「logo 怎么总是显得那么不突出」）。放大到 7u，并用一条竖线把
 * 图标和字分开 —— 高端刊物的报头都是这么处理的，分隔线让 logo
 * 成为独立的视觉锚点，而不是文字前面的一个小挂件。
 *
 * 返回的是「一行」的内容，调用方决定它是绝对定位（压在照片上）
 * 还是排在文档流里（浅色页要排在流里，否则会和正文打架）。
 */
export const masthead = (
  u: number, brand: Brand, page: number, total: number, dark = true,
): El[] => {
  const logo = dark ? brand.logoLight : brand.logoDark
  const ink = dark ? 'rgba(255,255,255,' : 'rgba(20,40,38,'
  return [
    ...(logo
      ? [{
          type: 'img',
          props: {
            src: logo as string,
            // 限高不限宽：logo 长宽比各不相同，锁死宽度会压扁
            style: { height: 7 * u, objectFit: 'contain' },
          },
        } as El]
      : [box({ width: 5 * u, height: 5 * u, borderRadius: 99, background: brand.gold }, [])]),
    ...(brand.badge
      ? [
          box({
            width: 1, height: 4.4 * u, marginLeft: 2.4 * u, marginRight: 2.4 * u,
            background: `${ink}0.34)`,
          }, []),
          txt(
            {
              fontSize: 3.2 * u, letterSpacing: 0.3 * u, fontWeight: 600,
              color: `${ink}${dark ? '0.94' : '0.82'})`,
            },
            brand.badge,
          ),
        ]
      : []),
    box({ flex: 1 }, []),
    txt(
      { fontSize: 2.9 * u, letterSpacing: 0.12 * u, color: `${ink}${dark ? '0.8' : '0.42'})` },
      `${page} / ${total}`,
    ),
  ]
}

/** 发丝分隔线。浅色页靠它分节，比留白更有版式感 */
export const hairline = (u: number, dark = false, alpha = 0.16): El =>
  box({
    height: 1, alignSelf: 'stretch',
    background: dark ? `rgba(255,255,255,${alpha})` : `rgba(20,40,38,${alpha})`,
  }, [])

/**
 * 小标：一段金色短线 ＋ 宽字距文字。
 * 杂志里栏目名就是这么标的，比单摆一行彩色字讲究。
 */
export const eyebrow = (u: number, brand: Brand, text: string, dark = false): El =>
  box({ alignItems: 'center', gap: 1.6 * u }, [
    box({ width: 4.6 * u, height: 0.26 * u, background: brand.gold }, []),
    txt(
      {
        fontSize: 2.7 * u, letterSpacing: 0.34 * u, fontWeight: 600,
        color: dark ? 'rgba(255,255,255,0.9)' : brand.main,
      },
      text,
    ),
  ])

