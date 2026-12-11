import { normalizeHashtags, splitCaptionHashtags } from './hashtags'

// X 的中文按双倍计数，不能只用 JS length；保守多算组合表情和长网址，避免漏算。
// 短网址发布后也占 23，不能因为原网址短就少留预算。
export function xCaptionLength(text: string): number {
  return text.normalize('NFC').split(/(https?:\/\/[^\s]+)/gi).reduce((total, part) => {
    const size = Array.from(part).reduce((n, c) => n + (c.codePointAt(0)! <= 0x7f ? 1 : 2), 0)
    return total + (/^https?:\/\//i.test(part) ? Math.max(23, size) : size)
  }, 0)
}
function localeFor(language: string) {
  const v = language.toLowerCase()
  return v.startsWith('zh') ? (v === 'zh-tw' || v === 'zh-hk' ? 'tw' : 'zh') : v.startsWith('ja') ? 'ja' : 'en'
}

// 程序写进正文的联系引导前缀，各处识别都从这里取，避免几份正则各改各的。
// 前四个是现行的通用说法；后四个是早期版本写入的旧前缀，已审核、已发布的旧正文里还留着，
// 重组时必须照样认出来，否则联系行会重复出现，或被当成视频标题。
export const CONTACT_LABELS = 'Contact us|联系我们|聯絡我們|お問い合わせ|Plan your trip|行程咨询|行程諮詢|旅のご相談'
// 只识别程序插入的独立联系行，不删音乐许可网址、正文里的正常链接。
const CONTACT_LINE = new RegExp(`^(?:${CONTACT_LABELS})\\s*[:：]\\s*(https:\\/\\/\\S+)[ \\t]*$`, 'gim')
const CONTACT_BLOCK = new RegExp(`^(?:✉️\\s*)?(?:${CONTACT_LABELS})[^\\n]*\\r?\\n(https:\\/\\/\\S+)`, 'gim')
const CONTACT_INSTRUCTION = new RegExp(`^✉️\\s*(?:${CONTACT_LABELS}).*$`, 'i')
const CONTACT_LABEL_ONLY = new RegExp(`^(?:${CONTACT_LABELS})\\s*[:：]$`, 'i')
export function captionContactUrl(caption: string): string {
  const match = [...caption.matchAll(CONTACT_LINE)][0] || [...caption.matchAll(CONTACT_BLOCK)][0]
  try {
    const u = new URL(match?.[1] || '')
    return u.protocol === 'https:' && !u.username && !u.password ? u.toString() : ''
  } catch { return '' }
}

/** 换账号后原主页面确认失效，防止引导到另一账号或尚未设置的链接。 */
export function confirmedProfileLink(brand: unknown, handle: unknown): string {
  const b = (brand && typeof brand === 'object' ? brand : {}) as Record<string, unknown>
  const normalize = (v: unknown) => String(v || '').trim().replace(/^@/, '').toLowerCase()
  if (!normalize(handle) || normalize(b.contactProfileHandle) !== normalize(handle)) return ''
  try { const u = new URL(String(b.contactProfileUrl || '')); return u.protocol === 'https:' && !u.username && !u.password ? u.toString() : '' } catch { return '' }
}

export function contactCta(platform: string, language: string, url = '', profileUrl = ''): string {
  if (!url) return ''
  const locale = localeFor(language)
  const bioOnly = ['instagram', 'tiktok', 'youtube', 'xiaohongshu'].includes(platform)
  const useProfile = bioOnly && profileUrl === url
  if (locale === 'zh') return useProfile ? '✉️ 联系我们：请打开账号主页链接。' : platform === 'instagram' ? '✉️ 联系我们：欢迎私信。' : '✉️ 联系我们'
  if (locale === 'tw') return useProfile ? '✉️ 聯絡我們：請開啟帳號主頁連結。' : platform === 'instagram' ? '✉️ 聯絡我們：歡迎私訊。' : '✉️ 聯絡我們'
  if (locale === 'ja') return useProfile ? '✉️ お問い合わせ：プロフィールのリンクをご覧ください。' : platform === 'instagram' ? '✉️ お問い合わせ：DMでご連絡ください。' : '✉️ お問い合わせ'
  if (useProfile) return platform === 'youtube' ? '✉️ Contact us: see the link on our channel profile.' : '✉️ Contact us: tap the link in our bio.'
  if (platform === 'instagram') return '✉️ Contact us: DM us with questions.'
  return bioOnly ? '✉️ Contact us (copy this URL into your browser)' : '✉️ Contact us'
}

export interface PublishCaptionArgs {
  caption: string; hashtags: string[]; platform: string; language: string
  limit?: number | null; hashtagLimit?: number | null; includeContact?: boolean
  contactUrl?: string; profileUrl?: string
}
export function composePublishCaption(args: PublishCaptionArgs): string {
  const split = splitCaptionHashtags(args.caption)
  const url = args.contactUrl || captionContactUrl(split.caption) || args.profileUrl || ''
  const include = args.includeContact !== false && Boolean(url)
  const instruction = include ? contactCta(args.platform, args.language, url, args.profileUrl) : ''
  // 标题必须先出现；同一联系网址放在末尾一次即可，避免导出和发布时首尾重复。
  const footer = instruction ? `${instruction}\n${url}` : ''
  let body = include ? split.caption.replace(CONTACT_LINE, '').trim() : split.caption
  // 旧版成品带开头引导和结尾网址；重组时移除这些程序行，保留正文中的资料与音乐许可链接。
  if (include) body = body.split('\n').filter(line => {
    const text = line.trim()
    return text !== url && text !== instruction &&
      !CONTACT_INSTRUCTION.test(text) && !CONTACT_LABEL_ONLY.test(text)
  }).join('\n').trim()
  const tagLimit = Math.max(0, Math.floor(Number(args.hashtagLimit ?? 5)))
  let tags = normalizeHashtags([...args.hashtags, ...split.hashtags], tagLimit).map(t => `#${t}`).join(' ')
  // 音乐许可是必要内容，截短正文不能把授权尾注切掉。
  const creditAt = body.indexOf('[Music credit]')
  const credit = creditAt < 0 ? '' : body.slice(creditAt).trim()
  body = (creditAt < 0 ? body : body.slice(0, creditAt)).trim()
  const configuredLimit = Number(args.limit) > 0 ? Math.floor(Number(args.limit)) : Infinity
  const limit = args.platform === 'x' ? Math.min(configuredLimit, 280) : configuredLimit
  const length = args.platform === 'x' ? xCaptionLength : (text: string) => text.length
  const assemble = (text: string) => [text, credit, tags, footer].filter(Boolean).join('\n\n')
  if (length(assemble('')) > limit) tags = ''
  if (length(assemble('')) > limit) throw new Error('平台字数限制不足以保留联系引导和音乐授权，请缩短文案或更换音乐')
  // 自动截断可能切断事实、联系方式和句子；让运营在提交前主动精简。
  if (length(assemble(body)) > limit) throw new Error('正文超出平台字数限制，请精简后重新审核。')
  return assemble(body)
}
