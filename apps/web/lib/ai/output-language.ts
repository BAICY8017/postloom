/** 海外稿失败应停在审核环节，不能把中文兜底稿当成英文交付。 */
export function assertOutputLanguage(text: string, language: string) {
  if (!text.trim()) throw new Error('生成正文为空，请重新生成并审核')
  assertLocalizedText(text, language)
}

export function assertLocalizedText(text: string, language: string) {
  if (/^en(?:-|$)/i.test(language) && /\p{Script=Han}/u.test(text)) {
    throw new Error('英文稿仍含中文，请重新生成或人工修正后再继续')
  }
}

export function assertLocalizedFields(value: unknown, language: string): void {
  if (typeof value === 'string') assertLocalizedText(value, language)
  else if (Array.isArray(value)) value.forEach((v) => assertLocalizedFields(v, language))
  else if (value && typeof value === 'object') Object.values(value).forEach((v) => assertLocalizedFields(v, language))
}
