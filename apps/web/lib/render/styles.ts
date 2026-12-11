// ============================================================
// 风格包
//
// 「多来点样式让我选」——但真做成几十个独立版式函数，改一处样式
// 要动几十处，没人维护得了。这里换个思路：把视觉决策拆成几个正交
// 的轴，每个轴几种取值，组合出来就是几十种面貌。
//
//   风格包（落点 / 对齐 / 装饰 / 边框 / 字体 / 压暗）× 页面版式
//
// 加一个新风格 = 在下面加一条记录，不用碰渲染代码。
//
// 两条纪律：
//  · 风格按【整条内容】定一次，不是按页 —— 同一套图七页七个样子
//    那是乱，不是风格。变化只来自封面与内页的分工。
//  · 「随机」要按内容 id 取，不能用 Math.random —— 否则同一条内容
//    重出图就换一套版式，人对不上自己刚看过的稿。
// ============================================================

/** 标题落点：这是拉开版式差异最大的一根轴 */
export type Anchor = 'top' | 'center' | 'bottom'
/** 文字对齐：居中是刊物感，左对齐是编辑感 */
export type Align = 'center' | 'left' | 'right'
/** 强调装饰：金色发丝线 / 实心色块 / 方括号 / 不加 */
export type Accent = 'rule' | 'block' | 'bracket' | 'none'
/** 画面边框：内嵌发丝框 / 只在底部一条线 / 无 */
export type Frame = 'inset' | 'baseline' | 'none'
/** 压暗力度：照片越亮越需要压 */
export type Scrim = 'light' | 'medium' | 'heavy'

export interface StylePack {
  id: string
  name: string
  /** 一句话说明这个风格什么调性，给运营选的时候看 */
  note: string
  anchor: Anchor
  align: Align
  accent: Accent
  frame: Frame
  scrim: Scrim
  /** 标题字体方案，留空则用品牌配置里的 */
  fontScheme?: string
  /** 标题字距倍数（相对基准），端庄的风格字距拉开 */
  track: number
  /** 标题行距 */
  leading: number
  /** 标题字号倍数。同一句话放大到 1.15 和收到 0.85 是两种气质 */
  titleScale: number
}

export const STYLE_PACKS: StylePack[] = [
  {
    id: 'classic', name: '经典刊头', note: '标题在上、居中、金线、发丝框。最接近对标账号的门面感',
    anchor: 'top', align: 'center', accent: 'rule', frame: 'inset', scrim: 'medium',
    fontScheme: 'serif', track: 1, leading: 1.46, titleScale: 1,
  },
  {
    id: 'editorial', name: '杂志编辑', note: '标题在上、左对齐，底部一条线，留白多，像杂志内页',
    anchor: 'top', align: 'left', accent: 'rule', frame: 'baseline', scrim: 'medium',
    fontScheme: 'serif', track: 0.6, leading: 1.34, titleScale: 0.96,
  },
  {
    id: 'poster', name: '海报大字', note: '超大标题压满上半幅，装饰极少。适合单图海报和 Story',
    anchor: 'top', align: 'center', accent: 'none', frame: 'none', scrim: 'heavy',
    fontScheme: 'serif', track: 1.4, leading: 1.2, titleScale: 1.16,
  },
  {
    id: 'bracket', name: '方括号', note: '标题两侧方括号收边，紧凑硬朗',
    anchor: 'top', align: 'center', accent: 'bracket', frame: 'inset', scrim: 'medium',
    fontScheme: 'sans', track: 0.8, leading: 1.4, titleScale: 0.98,
  },
  {
    id: 'block', name: '色块强调', note: '眉标压实心金块，视觉冲击强，适合促销和热点',
    anchor: 'top', align: 'left', accent: 'block', frame: 'none', scrim: 'heavy',
    fontScheme: 'sans', track: 0.4, leading: 1.3, titleScale: 1.04,
  },
  {
    id: 'quiet', name: '素净', note: '几乎无装饰，靠留白和字体本身。最克制的一版',
    anchor: 'top', align: 'center', accent: 'none', frame: 'baseline', scrim: 'light',
    fontScheme: 'serif', track: 1.6, leading: 1.55, titleScale: 0.92,
  },
  {
    id: 'warm', name: '手写温度', note: '文楷字体，圆润亲近，适合亲子和私人订制话题',
    anchor: 'top', align: 'center', accent: 'rule', frame: 'inset', scrim: 'medium',
    fontScheme: 'wenkai', track: 0.9, leading: 1.5, titleScale: 1,
  },
  {
    id: 'bold', name: '硬朗黑体', note: '得意黑，字重压得住画面，适合避坑和干货清单',
    anchor: 'top', align: 'left', accent: 'block', frame: 'baseline', scrim: 'heavy',
    fontScheme: 'smiley', track: 0.5, leading: 1.28, titleScale: 1.06,
  },

  // ---- 标题落在下半幅：照片的主体留在上面，是完全另一种画面 ----
  {
    id: 'footer', name: '落款式', note: '标题沉到画面下三分之一，上半幅完整留给照片',
    anchor: 'bottom', align: 'left', accent: 'rule', frame: 'none', scrim: 'medium',
    fontScheme: 'serif', track: 0.7, leading: 1.38, titleScale: 0.98,
  },
  {
    id: 'footer-quiet', name: '落款素净', note: '标题在下、居中、无装饰，安静的风景片最合适',
    anchor: 'bottom', align: 'center', accent: 'none', frame: 'baseline', scrim: 'light',
    fontScheme: 'serif', track: 1.5, leading: 1.5, titleScale: 0.94,
  },
  {
    id: 'footer-bold', name: '落款重锤', note: '标题在下、大字重、强压暗，标题本身就是画面重心',
    anchor: 'bottom', align: 'left', accent: 'block', frame: 'none', scrim: 'heavy',
    fontScheme: 'smiley', track: 0.4, leading: 1.26, titleScale: 1.12,
  },
  {
    id: 'footer-frame', name: '落款装裱', note: '标题在下、发丝框装裱，像画册的图说',
    anchor: 'bottom', align: 'center', accent: 'rule', frame: 'inset', scrim: 'medium',
    fontScheme: 'serif', track: 1.1, leading: 1.44, titleScale: 0.96,
  },

  // ---- 标题居中：最像电影海报的一档，慎用于长标题 ----
  {
    id: 'center-serif', name: '居中衬线', note: '标题压在画面正中，字距拉开。庄重，适合品牌主张',
    anchor: 'center', align: 'center', accent: 'rule', frame: 'inset', scrim: 'heavy',
    fontScheme: 'serif', track: 1.6, leading: 1.42, titleScale: 1.06,
  },
  {
    id: 'center-quiet', name: '居中素净', note: '正中、无装饰、轻压暗。留白最多的一版',
    anchor: 'center', align: 'center', accent: 'none', frame: 'none', scrim: 'medium',
    fontScheme: 'serif', track: 1.8, leading: 1.56, titleScale: 1,
  },
  {
    id: 'center-bracket', name: '居中括号', note: '正中加方括号收边，像影片海报的主标',
    anchor: 'center', align: 'center', accent: 'bracket', frame: 'none', scrim: 'heavy',
    fontScheme: 'sans', track: 1.2, leading: 1.36, titleScale: 1.08,
  },
  {
    id: 'center-warm', name: '居中文楷', note: '正中、文楷、轻压暗，温和不压人',
    anchor: 'center', align: 'center', accent: 'rule', frame: 'baseline', scrim: 'light',
    fontScheme: 'wenkai', track: 1.3, leading: 1.5, titleScale: 1.02,
  },
]

export const DEFAULT_STYLE = STYLE_PACKS[0]

/** 字符串 → 稳定的正整数。同一条内容永远落到同一个风格 */
function hash(s: string): number {
  let h = 2166136261
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 16777619)
  }
  return h >>> 0
}

export function styleById(id?: string | null): StylePack {
  if (!id) return DEFAULT_STYLE
  if (id === 'random') {
    // 没有内容 id 可依据时才真随机（预览、单图海报）
    return STYLE_PACKS[Math.floor(Math.random() * STYLE_PACKS.length)]
  }
  return STYLE_PACKS.find((s) => s.id === id) ?? DEFAULT_STYLE
}

/**
 * 给一条内容定风格。
 *
 * 没选（或选了「随机」）时按内容 id 散列 —— 每条内容拿到不同的一套，
 * 但同一条内容无论重出图多少次都是同一套。这是「不想每条都长一样」
 * 和「重出图别换脸」两个诉求的唯一交集。
 */
export function styleForContent(id?: string | null, contentId?: string | null): StylePack {
  if (id && id !== 'random') return styleById(id)
  if (!contentId) return styleById(id ?? null)
  return STYLE_PACKS[hash(contentId) % STYLE_PACKS.length]
}

/** 压暗力度换成实际不透明度 */
export const scrimAlpha = (s: Scrim): number =>
  s === 'light' ? 0.2 : s === 'heavy' ? 0.46 : 0.34
