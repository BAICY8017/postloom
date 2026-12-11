import { redirect } from 'next/navigation'
import { getCurrentUser } from '@/lib/supabase/server'
import Shell from './shell'

export const dynamic = 'force-dynamic'

/** 没设「侧栏图标字」时的兜底：中文取首字，西文取首字母大写 */
function initialOf(name?: string): string {
  const n = (name ?? '').trim()
  if (!n) return '营'
  return /[一-鿿]/.test(n[0]) ? n[0] : n[0].toUpperCase()
}

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await getCurrentUser()
  if (!user) redirect('/login')
  if (!user.tenantId) return <div role="alert" style={{ padding: 32 }}>你的团队权限已停用或尚未分配，请联系管理员。<a href="/logout">退出登录</a></div>

  // 品牌变量从租户配置注入 —— 换租户即换整套视觉，模板不用改
  const brand = user.tenant?.brand_config ?? {}

  return (
    <Shell
      user={{ email: user.email, role: user.role }}
      brand={{
        name: user.tenant?.name ?? 'Postloom',
        // brand_config 里存的是驼峰键（品牌页写进去的就是这几个名字）。
        // 这里原来读的是 logo_text / primary_color / accent_color，
        // 永远读不到，于是侧栏一直顶着写死的「和」—— 那是早期的占位字。
        // 下划线那几个保留做兼容，万一还有老数据
        logoText: brand.logoText ?? brand.logo_text ?? initialOf(user.tenant?.name),
        primary: brand.main ?? brand.primary_color ?? '#0b6b6b',
        accent: brand.gold ?? brand.accent_color ?? '#14b8a6',
      }}
    >
      {children}
    </Shell>
  )
}
