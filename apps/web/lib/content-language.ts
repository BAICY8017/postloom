// 图文与视频的语言属于本次成品，账号默认语言只为旧模板及未指定时兜底。
export function contentLanguage(item: { gen_mode?: string; source_language?: string | null }, accountLanguage?: string | null) {
  return ['aigc', 'video', 'manual'].includes(item.gen_mode ?? '') && item.source_language
    ? item.source_language : accountLanguage || 'zh-CN'
}

export function supportsContentLanguage(platform: string, requested: string, accountLanguage?: string | null) {
  return requested === (accountLanguage || 'zh-CN')
    || (platform !== 'xiaohongshu' && ['zh-TW', 'en'].includes(requested))
}
