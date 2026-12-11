// ============================================================
// 界面翻译的纯函数部分（不碰 DOM，方便离线回归）
//
// 为什么以中文原文做键：界面文案散落在两百多个文件里，很多是
// 紧凑的单行 JSX。逐个改成键名引用既慢又容易改坏逻辑，所以保留
// 源码里的中文，由 scripts/i18n-extract.cjs 抽成词典，运行时在
// 浏览器里按词典替换文字节点。新增语言只需补一个词典文件。
//
// 三级匹配，前一级命中就不再往下：
//   1. 整句命中
//   2. 带变量的句式（源码里的模板字符串，如「已启用 {0} 个」）
//   3. 拼接句：整段文字里的汉字能被词典词条完全覆盖时才逐段替换。
//      只覆盖一部分的不动 —— 那多半是运营自己写的标题或正文，
//      把其中碰巧撞上的词换掉会毁掉内容。
// ============================================================

export const LOCALES = [
  { code: 'ja', label: '日本語' },
  { code: 'en', label: 'English' },
  { code: 'zh-CN', label: '简体中文' },
  { code: 'zh-TW', label: '繁體中文' },
] as const
export type Locale = (typeof LOCALES)[number]['code']
export const SOURCE_LOCALE: Locale = 'zh-CN'
// 浏览器语言不在支持范围内时用它：项目的主要语言是日文。
export const DEFAULT_LOCALE: Locale = 'ja'
export const LOCALE_COOKIE = 'cw_locale'

export function normalizeLocale(value: string | null | undefined): Locale | null {
  const v = (value || '').toLowerCase()
  if (!v) return null
  if (v.startsWith('zh')) return /tw|hk|mo|hant/.test(v) ? 'zh-TW' : 'zh-CN'
  if (v.startsWith('ja')) return 'ja'
  if (v.startsWith('en')) return 'en'
  return null
}

export interface Dictionary {
  /** 整句：原文 → 译文 */
  s: Record<string, string>
  /** 句式：带 {0} {1} 占位的原文 → 译文 */
  p: Record<string, string>
}

const HAN = /[㐀-鿿]/
const MAX_LENGTH = 400
const HAN_ALL = /[㐀-鿿]/g
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

export interface Translator {
  (text: string): string
}

export function createTranslator(dictionary: Dictionary): Translator {
  const exact = dictionary.s
  // 静态部分长的句式先试，避免「{0}：{1}」这类宽松句式抢走更具体的匹配。
  const patterns = Object.entries(dictionary.p)
    .map(([source, target]) => ({
      weight: source.replace(/\{\d+\}/g, '').length,
      // 静态部分汉字很少的句式（「成品{0}」「{0} 人」）对任何文字都能命中，
      // 运营写的标题「视频脚本初稿」会被拆成 Video + 原文。这类句式要求变量本身也是界面词。
      strict: (source.replace(/\{\d+\}/g, '').match(HAN_ALL)?.length ?? 0) < 4,
      regex: new RegExp('^' + escape(source).replace(/\\\{(\d+)\\\}/g, '([\\s\\S]+?)') + '$'),
      order: [...source.matchAll(/\{(\d+)\}/g)].map(m => Number(m[1])),
      target,
    }))
    .sort((a, b) => b.weight - a.weight)
  // 拼接句兜底用：长词优先，单个汉字的词条太容易误伤，不参与。
  const words = Object.keys(exact).filter(key => key.length >= 2 && key.length <= 40 && HAN.test(key))
    .sort((a, b) => b.length - a.length)
  const wordRegex = words.length ? new RegExp(words.map(escape).join('|'), 'g') : null
  const cache = new Map<string, string>()

  function core(text: string, depth: number): string {
    const hit = exact[text]
    if (hit !== undefined) return hit
    for (const pattern of patterns) {
      const match = pattern.regex.exec(text)
      if (!match) continue
      const values: string[] = []
      let foreign = false
      pattern.order.forEach((index, position) => {
        const raw = match[position + 1], value = translate(raw, depth + 1)
        if (pattern.strict && value === raw && HAN.test(raw)) foreign = true
        values[index] = value
      })
      if (foreign) continue
      return pattern.target.replace(/\{(\d+)\}/g, (_, index) => values[Number(index)] ?? '')
    }
    if (wordRegex) {
      const total = text.match(HAN_ALL)?.length ?? 0
      let covered = 0
      const replaced = text.replace(wordRegex, word => {
        covered += word.match(HAN_ALL)?.length ?? 0
        return exact[word]
      })
      if (covered === total) return replaced
    }
    return text
  }

  function translate(text: string, depth = 0): string {
    // 词条最长三百字；更长的一定是用户内容。嵌套过深说明在反复拆同一段文字，直接放弃，避免长文卡住页面。
    if (!text || text.length > MAX_LENGTH || depth > 3 || !HAN.test(text)) return text
    const cached = cache.get(text)
    if (cached !== undefined) return cached
    // 首尾空白是排版的一部分（JSX 里词与变量之间的空格），原样保留。
    const lead = text.match(/^\s*/)![0]
    const tail = text.match(/\s*$/)![0]
    const body = text.slice(lead.length, text.length - tail.length)
    const result = lead + core(body.replace(/\s*\n\s*/g, ' '), depth) + tail
    if (cache.size > 5000) cache.clear()
    cache.set(text, result)
    return result
  }
  return translate
}

/**
 * 放在 <head> 里的同步脚本：非中文界面在译文就位前先隐藏正文，避免先闪一屏中文。
 * 两秒兜底，脚本或词典出问题也不会让页面一直空白。
 */
export const I18N_BOOT = `(function(){try{var m=document.cookie.match(/(?:^|; )${LOCALE_COOKIE}=([^;]+)/);var l=(m?m[1]:navigator.language||'ja').toLowerCase();if(l.indexOf('zh')===0&&!/tw|hk|mo|hant/.test(l))return;document.documentElement.setAttribute('data-i18n','pending');setTimeout(function(){document.documentElement.removeAttribute('data-i18n')},2000)}catch(e){}})()`
