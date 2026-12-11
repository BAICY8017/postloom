/** fragment 不会发给反代或进入请求日志，也不依赖认证服务的跳转白名单。 */
export function passwordInviteUrl(base: string, tokenHash: string): string {
  const url = new URL('/set-password', base)
  if (!['http:', 'https:'].includes(url.protocol)) throw new Error('后台地址配置无效')
  url.hash = new URLSearchParams({ token_hash: tokenHash }).toString()
  return url.toString()
}
