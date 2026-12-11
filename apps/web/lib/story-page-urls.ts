/** 短时复用已授权页面的图片地址，避免改一页时整套图片因签名变化重新下载。 */
export function createStoryUrlCache(ttlMs = 120_000, maxEntries = 512, now = Date.now) {
  const entries = new Map<string, { url: string; expires: number }>()
  return async (tenantId: string, keys: string[], sign: (missing: string[]) => Promise<Record<string, string>>) => {
    const stamp = now()
    for (const [key, entry] of entries) if (entry.expires <= stamp) entries.delete(key)
    const identity = (key: string) => JSON.stringify([tenantId, key])
    const urls: Record<string, string> = {}
    const missing = [...new Set(keys)].filter(key => {
      const entry = entries.get(identity(key))
      if (entry) urls[key] = entry.url
      return !entry
    })
    if (missing.length) {
      // 签名失败不进入缓存；下一次刷新可以立即重试。缓存只在租户归属检查后使用。
      const signed = await sign(missing)
      for (const key of missing) if (signed[key]) {
        urls[key] = signed[key]
        entries.set(identity(key), { url: signed[key], expires: stamp + ttlMs })
      }
      while (entries.size > maxEntries) entries.delete(entries.keys().next().value!)
    }
    return urls
  }
}
export const storyPageUrls = createStoryUrlCache()
