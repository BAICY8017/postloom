import { Converter } from 'opencc-js/cn2t'

const traditional = Converter({ from: 'cn', to: 'tw' })

/** 不擅自翻译品牌口号；英文成品只用负责人填过的英文品牌文字。 */
export function brandForLanguage<T extends Record<string, unknown>>(brand: T, language: string): T {
  if (/^zh-(TW|HK|Hant)(?:-|$)/i.test(language)) {
    const out: Record<string, unknown> = { ...brand }
    // 只转换已有固定品牌文字的字形，不改原配置、口号含义或图片资产。
    for (const key of ['badge', 'keywords', 'slogan', 'watermark', 'subtitleEn']) {
      if (typeof out[key] === 'string') out[key] = traditional(out[key] as string)
    }
    return out as T
  }
  if (!/^en(?:-|$)/i.test(language)) return brand
  const out: Record<string, unknown> = { ...brand }
  for (const key of ['badge', 'keywords', 'slogan']) {
    const translated = String(brand[`${key}En`] ?? '').trim()
    const original = String(brand[key] ?? '').trim()
    out[key] = translated && !/\p{Script=Han}/u.test(translated) ? translated
      : /\p{Script=Han}/u.test(original) ? '' : original
  }
  for (const key of ['watermark', 'subtitleEn']) {
    if (/\p{Script=Han}/u.test(String(out[key] ?? ''))) out[key] = ''
  }
  return out as T
}
