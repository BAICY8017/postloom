import type { PostizListedPost, PostizNotification } from './postiz'

function knownReason(text: string): string {
  if (/uploaded your video.*could not set the thumbnail/i.test(text)) return 'YouTube 影片已上传，但自定义封面设置失败。请先在 YouTube Studio 核对影片和缩略图权限，不要重新上传影片。'
  if (/app not approved for public posting|unaudited_client/i.test(text)) return 'TikTok 应用尚未通过公开发布审核。重新连接账号不能解决；请完成应用审核，或下载成片后在 TikTok 手动发布。'
  if (/re-authenticate.*youtube|refresh your youtube channel/i.test(text)) return 'YouTube 授权已失效，请在 Postiz 重新连接原 YouTube 频道并完成 Google 验证。'
  if (/missing.*permissions|insufficient.*permission/i.test(text)) return '平台授权缺少必要权限，请在 Postiz 重新连接对应账号并核对权限。'
  if (/copyright|music.*rights/i.test(text)) return '平台提示版权或音乐权利问题，请核对音乐许可及平台限制。'
  if (/invalid_grant|token.*expired|expired.*token/i.test(text)) return '平台授权已过期或被撤销，请在 Postiz 重新连接对应账号。'
  return ''
}

/** 只回传已知中文原因，不把原始错误中的令牌、请求地址或正文带给浏览器。 */
export function postizFailureMessage(post: PostizListedPost, notifications: PostizNotification[] = []): string {
  if (post.error) {
    const reason = knownReason(typeof post.error === 'string' ? post.error : JSON.stringify(post.error))
    if (reason) return reason
  }
  const provider = post.integration?.providerIdentifier || ''
  const published = Date.parse(post.publishDate || '')
  // 当前 Postiz 列表接口不提供具体 error；通知也没有任务 id，只能作为同期线索，不能冒充精确错误。
  const related = notifications.filter(n => provider && (n.content || '').toLowerCase().includes(provider.toLowerCase())
    && Math.abs(Date.parse(n.createdAt || '') - published) <= 10 * 60_000)
  const reasons = [...new Set(related.map(n => knownReason(n.content || '')).filter(Boolean))]
  if (reasons.length === 1) return `Postiz 同期通知提示：${reasons[0]}（请在日历核对本任务详情。）`
  return 'Postiz 确认发布失败，但接口未返回本任务的具体原因。请打开 Postiz 日历核对；不要盲目重新发布。'
}
