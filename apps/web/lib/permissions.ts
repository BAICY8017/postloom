/** 数据库沿用 member，界面统一叫运营人员，避免为了改称呼重写已有成员权限。 */
export const ROLE_LABEL: Record<string, string> = { admin: '管理员', member: '运营人员', operator: '运营人员' }
export const ADMIN_PAGES = ['/team', '/ai', '/settings', '/platforms']
export function isAdminPage(path: string) {
  return ADMIN_PAGES.some(p => path === p || path.startsWith(`${p}/`))
}
export function roleLabel(role: string | null) { return role ? ROLE_LABEL[role] || '运营人员' : '未分配角色' }
