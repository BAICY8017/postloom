// ============================================================
// 中文标题排版
//
// 单独成文件是为了避开循环引用：story-page 和 poster-series 互相
// 引用过一次，换行规则就在两边各写了一套，结果线上跑的那套没有词表。
//
// 核心规则，按优先级：
//   ① 有标点就在标点断 —— 「带父母出行，别把远方走成赶路」必须断在
//      逗号后，而不是按宽度平均切成「带父母出行，别 / 把远方走成赶路」
//   ② 不拆词 —— 「车门一关，赶 / 路就到此为止」把「赶路」劈成两半
//   ③ 不留孤字，末行至少 3 字
//   ④ 在以上都满足的前提下，两行才尽量等宽
//
// 没有分词器，靠标点优先 + 常见词表兜底。这两条合起来能挡住
// 实际文案里绝大多数难看的断法。
// ============================================================
import { visualWidth } from './primitives'

/** 行首不能出现的标点 */
const NO_LEAD = /^[，。、：；！？」』）】]/
/** 句读标点 —— 断在它们后面永远是最优解 */
const PUNCT = /[，。、：；！？]/
/** 「的了与和及」之后、「也就再更还但却又并」之前，都是自然的断点 */
const SOFT = /(?<=[的了与和及])|(?=[也就再更还但却又并])/
/** 数量词后面不能断：「两｜小时」 */
const NUMERAL = /[一二两三四五六七八九十几半百千万0-9]/

/**
 * 不能从中间拆开的双字词。没有分词器，只挡最常见的一批。
 * 出现在实际文案里被拆坏的，都往这里加。
 */
const GLUE = new Set([
  // 虚词、连词
  '可以', '不能', '不要', '不用', '没有', '就是', '也是', '还是', '但是', '因为', '所以', '如果',
  '已经', '一起', '一定', '什么', '怎么', '这样', '那样', '之后', '之前', '而且', '或者', '只要',
  '多少', '几个', '每天', '当天', '提前', '临时', '随时', '顺便', '干脆', '反而',
  // 各行业文案里都常见的名词。只对某一行业成立的词（地名、专有业务词）不放进来：
  // 词表越长，把正常断点误判成「不能断」的机会越多
  '品牌', '产品', '服务', '客户', '团队', '体验', '活动', '预约', '咨询', '优惠', '价格', '方案',
  '质量', '专业', '设计', '定制', '会员', '门店', '新品', '免费', '限时', '案例', '故事', '生活',
  '亲子', '老人', '孩子', '家人', '父母', '朋友', '我们', '自己', '大家', '出行', '路线', '安排',
  '预订', '餐厅', '美食', '门票', '时间', '天气', '季节', '选择', '问题', '需要',
  // 时间量词
  '小时', '分钟', '公里', '早上', '晚上', '下午', '上午', '中午', '今天', '明天', '当地',
])

/** 拉丁文字裁剪只能落在词边界，避免英文成品出现半个单词。 */
export function clipText(value: string, max: number): string {
  if (value.length <= max) return value
  const cut = value.slice(0, max)
  if (/[\p{Script=Latin}\p{N}]/u.test(value[max - 1]) && /[\p{Script=Latin}\p{N}]/u.test(value[max])) {
    const boundary = cut.lastIndexOf(' ')
    if (boundary > 0) return cut.slice(0, boundary).trimEnd()
    return value.split(/\s+/)[0]
  }
  return cut.trimEnd()
}

export interface TitleLayout {
  lines: string[]
  /** 相对基准字号的缩放：行数多时自动收一点，避免顶破版心 */
  scale: number
}

/**
 * 标题分行。
 *
 * @param title    原文
 * @param maxWidth 每行最多几个汉字宽
 * @param maxRows  最多几行（超过就缩字号）
 */
export function layoutTitle(title: string, maxWidth: number, maxRows = 2): TitleLayout {
  const t = String(title ?? '').trim()
  if (!t) return { lines: [], scale: 1 }
  if (visualWidth(t) <= maxWidth) return { lines: [t], scale: 1 }

  // 两行没有硬伤（没拆词、没拆数量词）就用两行 —— 每条硬伤计 4 分
  const two = splitBest(t, maxWidth, 2)
  if (two && two.score < 4) return { lines: two.lines, scale: 1 }

  // 有硬伤时，先试「缩字号、仍然两行」：把每行放宽一档，往往就能
  // 在词边界上断开。两行大标题永远比三行像海报，宁可字小一点
  for (const [widen, scale] of [[1.14, 0.88], [1.3, 0.78]] as const) {
    const relaxed = splitBest(t, maxWidth * widen, 2)
    if (relaxed && relaxed.score < 4) return { lines: relaxed.lines, scale }
  }

  if (maxRows >= 3) {
    const three = splitBest(t, maxWidth, 3)
    // 三行只在它真的更干净时才用
    if (three && three.score < 4 && (!two || three.score + 1.5 < two.score)) {
      return { lines: three.lines, scale: 0.86 }
    }
  }
  // 都有硬伤：两行硬伤最少的那个，字号收一档
  if (two) return { lines: two.lines, scale: 0.9 }

  // 西文标题不能沿用逐字硬切：「quie / ter」会像拼写错误。
  // 以完整词为单位换行，空间不足再缩小，仍保留全部原文。
  if (/\p{Script=Latin}/u.test(t) && !/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]/u.test(t)) {
    const words = t.split(/\s+/)
    for (let step = 100; step >= 20; step -= 2) {
      const scale = step / 100, width = maxWidth / scale, rows: string[] = []
      let line = ''
      for (const word of words) {
        const next = line ? `${line} ${word}` : word
        if (line && visualWidth(next) > width) { rows.push(line); line = word } else line = next
      }
      if (line) rows.push(line)
      if (rows.length <= maxRows && rows.every(row => visualWidth(row) <= width)) return { lines: rows, scale }
    }
  }

  // 实在放不下：按宽度硬切，再补救孤字，字号收到底
  const out: string[] = []
  let cur = ''
  for (const ch of t) {
    if (cur && visualWidth(cur + ch) > maxWidth) { out.push(cur); cur = ch } else cur += ch
  }
  if (cur) out.push(cur)
  return { lines: fixOrphan(out), scale: out.length > 2 ? 0.84 : 0.92 }
}

interface Cut { lines: string[]; score: number }

/** 在所有合法断点里挑分数最低的那组切法 */
function splitBest(t: string, maxWidth: number, rows: number): Cut | null {
  let best: Cut | null = null
  const take = (cuts: number[]) => {
    const lines = tryCut(t, cuts, maxWidth)
    if (!lines) return
    const score = cutScore(t, cuts, lines)
    if (!best || score < best.score) best = { lines, score }
  }
  if (rows === 2) {
    for (let i = 2; i < t.length - 1; i++) take([i])
    return best
  }
  // 三行：先定第一刀，再定第二刀。标题最长 28 字，穷举完全够用
  for (let i = 2; i < t.length - 3; i++) {
    for (let j = i + 2; j < t.length - 1; j++) take([i, j])
  }
  return best
}

/** 按给定断点切开；任何一行超宽或不足 3 字就判为不可行 */
function tryCut(t: string, cuts: number[], maxWidth: number): string[] | null {
  // 数字、带重音字母也属于词；标点/空白边界才允许拆开西文。
  if (cuts.some(i => /[\p{Script=Latin}\p{N}]/u.test(t[i - 1]) && /[\p{Script=Latin}\p{N}]/u.test(t[i]))) return null
  // 所有格和缩写中的撇号不是断句标点，Family’s 不能排成 Family / ’s。
  const letter = (ch: string) => /[\p{Script=Latin}\p{N}]/u.test(ch || '')
  if (cuts.some(i => (letter(t[i - 1]) && /['’]/u.test(t[i] || '') && letter(t[i + 1]))
    || (letter(t[i - 2]) && /['’]/u.test(t[i - 1] || '') && letter(t[i])))) return null
  const bounds = [0, ...cuts, t.length]
  const parts: string[] = []
  for (let k = 0; k < bounds.length - 1; k++) {
    let seg = t.slice(bounds[k], bounds[k + 1]).trim()
    if (k > 0) seg = seg.replace(NO_LEAD, '')
    if (k < bounds.length - 2) seg = seg.replace(PUNCT, (m) => m)  // 标点留在行尾，不删
    if (!seg || seg.replace(PUNCT, '').length < 3) return null
    if (visualWidth(seg) > maxWidth) return null
    parts.push(seg)
  }
  return parts
}

/** 分数越低越好 */
function cutScore(t: string, cuts: number[], parts: string[]): number {
  let score = 0
  for (const i of cuts) {
    const before = t[i - 1]
    const pair = t.slice(i - 1, i + 1)
    // ① 断在标点后：强奖励，几乎总是赢过「两行等宽」
    if (PUNCT.test(before)) score -= 2.6
    // ② 断在虚词边界：小奖励
    else if (SOFT.test(t.slice(i - 1, i + 1))) score -= 0.5
    // ③ 拆词、数量词后断：重罚
    if (GLUE.has(pair)) score += 4
    if (NUMERAL.test(before)) score += 4
    // ④ 标点后只跟一个字就断：「带父母出行，别 / 把远方走成赶路」。
    //    两行等宽的诱惑会让它赢过「在逗号断」。按硬伤计（≥4），
    //    这样上层会去试「缩字号、仍在逗号断」，而不是将就
    if (i >= 2 && PUNCT.test(t[i - 2])) score += 5
  }
  // ⑤ 各行宽度差（次要）
  const widths = parts.map(visualWidth)
  score += Math.max(...widths) - Math.min(...widths)
  // 上短下长比反过来稳
  if (widths.length === 2 && widths[0] > widths[1]) score += 0.4
  return score
}

/** 末行不足 3 字时向前一行借字 */
function fixOrphan(rows: string[]): string[] {
  if (rows.length < 2) return rows
  const last = rows[rows.length - 1]
  if (last.length >= 3) return rows
  const prev = rows[rows.length - 2]
  const take = Math.min(3 - last.length, Math.max(prev.length - 3, 0))
  if (take <= 0) return rows
  return [
    ...rows.slice(0, -2),
    prev.slice(0, prev.length - take),
    prev.slice(prev.length - take) + last,
  ]
}
