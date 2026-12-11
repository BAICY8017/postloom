/**
 * 统一收口模型输出和人工输入的话题词。
 * 平台把空格和 # 当分隔符；不在入库前清理会出现「界面看着是一条，发布时被拆开」的错觉。
 */
export function normalizeHashtags(values: unknown, limit: number): string[] {
  if (!Array.isArray(values) || limit <= 0) return []
  const out: string[] = []
  const seen = new Set<string>()
  for (const value of values) {
    const tag = String(value ?? '')
      .trim()
      .replace(/^#+/, '')
      .replace(/\s+/g, '')
      // 话题只保留各语言的文字、数字和下划线；emoji 应放正文，不应混入话题名。
      .replace(/[^\p{L}\p{N}_]/gu, '')
    if (!tag || tag.length > 40) continue
    const key = tag.toLocaleLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(tag)
    if (out.length >= limit) break
  }
  return out
}

/** 两个入口统一去重；跳过 URL 片段和 C# 等普通文本。 */
export function splitCaptionHashtags(caption: string): { caption: string; hashtags: string[] } {
  const hashtags: string[] = []
  const text = caption.replace(/\[#([\p{L}\p{N}_]+)\]\(https?:\/\/[^\s)]+\)/gu, '#$1')
    .replace(/https?:\/\/\S+|(^|\s)(#[\p{L}\p{N}_]+(?:#[\p{L}\p{N}_]+)*)/gu, (match, prefix, group) => {
      if (!group) return match
      hashtags.push(...group.split('#').filter(Boolean)); return prefix
    })
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
  return { caption: text, hashtags: normalizeHashtags(hashtags, 100) }
}
