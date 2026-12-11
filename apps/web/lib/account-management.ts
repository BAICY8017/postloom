export const MANAGEMENT_FIELDS = [
  { key: 'login_account', label: '登录账号 / 用户名', limit: 200, placeholder: '用于登录的邮箱或用户名，与品牌账号分开填写' },
  { key: 'management_url', label: '管理入口', limit: 1000, placeholder: 'https://business.facebook.com/' },
  { key: 'login_steps', label: '登录与管理步骤', limit: 2000, placeholder: '使用哪个平台登录、选择哪个业务、在哪里发布和回复消息' },
  { key: 'permissions', label: '运营权限', limit: 1000, placeholder: '已核对的发布、消息、评论、数据等权限' },
  { key: 'ownership', label: '资产归属与管理员', limit: 1000, placeholder: '公司资产组合、保留完整控制权的管理员' },
  { key: 'notes', label: '交接备注', limit: 1000, placeholder: '例如：通过商务管理中心运营，不需要品牌原账号密码' },
] as const
export type ManagementInfo = Partial<Record<typeof MANAGEMENT_FIELDS[number]['key'], string>>

// 严格白名单，防止误把密码字段或带凭证的链接保存到交接资料。
export function parseManagementInfo(value: unknown): ManagementInfo {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('登录与管理说明格式不正确')
  const input = value as Record<string, unknown>
  const allowed = new Set<string>(MANAGEMENT_FIELDS.map(f => f.key))
  if (Object.keys(input).some(key => !allowed.has(key))) throw new Error('仅可保存登录账号、管理入口与操作说明，不可保存密码或验证码')
  const result: ManagementInfo = {}
  for (const field of MANAGEMENT_FIELDS) {
    if (input[field.key] === undefined) continue
    if (typeof input[field.key] !== 'string') throw new Error(`${field.label}需填写文字`)
    const text = (input[field.key] as string).trim()
    if (text.length > field.limit) throw new Error(`${field.label}最多${field.limit}字`)
    if (field.key === 'management_url' && text) {
      let url: URL
      try { url = new URL(text) } catch { throw new Error('管理入口需为完整 HTTPS 地址') }
      if (url.protocol !== 'https:' || url.username || url.password || /(?:token|secret|password|code|key)=/i.test(url.search) || url.hash) {
        throw new Error('管理入口需为不含密码、验证码或邀请令牌的 HTTPS 地址')
      }
    }
    result[field.key] = text
  }
  return result
}
