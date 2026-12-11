/** 只收完整公开视频链接，拒绝收件匣、短链和任意站点；不联网抓用户提交的网址。 */
export function tikTokPublicUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null
  try {
    const url = new URL(value.trim())
    if (url.protocol !== 'https:' || url.username || url.password || url.port
      || !['www.tiktok.com', 'tiktok.com'].includes(url.hostname)
      || !/^\/@[\w.-]+\/video\/\d+\/?$/.test(url.pathname)) return null
    return `https://www.tiktok.com${url.pathname.replace(/\/$/, '')}`
  } catch { return null }
}

/** 浏览器补发只登记完整原帖身份，不能用主页或短链解除失败提醒。 */
export function xPublicUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null
  try {
    const u = new URL(value.trim())
    if (u.protocol !== 'https:' || u.username || u.password || u.port
      || !['x.com', 'www.x.com', 'twitter.com', 'www.twitter.com'].includes(u.hostname)
      || !/^\/[\w]{1,15}\/status\/\d+\/?$/.test(u.pathname)) return null
    return `https://x.com${u.pathname.replace(/\/$/, '')}`
  } catch { return null }
}

/** 只接收可唯一识别的视频，不能把频道首页登记为公开视频。 */
export function youtubePublicUrl(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 2048) return null
  try {
    const u = new URL(value.trim())
    if (u.protocol !== 'https:' || u.username || u.password || u.port || !['youtube.com', 'www.youtube.com', 'm.youtube.com', 'youtu.be'].includes(u.hostname)) return null
    const id = u.hostname === 'youtu.be' ? u.pathname.slice(1) : u.pathname === '/watch' ? u.searchParams.get('v') : u.pathname.match(/^\/shorts\/([\w-]{11})\/?$/)?.[1]
    return id && /^[\w-]{11}$/.test(id) ? `https://www.youtube.com/watch?v=${id}` : null
  } catch { return null }
}
