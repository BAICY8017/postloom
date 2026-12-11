import type { Metadata } from 'next'
import './globals.css'
// @elah/timeline 没有单独声明在 package.json 里：它是 @elah/editor 的依赖，随后者一起安装，版本也跟着它走。
import '@elah/timeline/styles.css'
import '@elah/editor/styles.css'
import '@elah/editor/styles/tokens.css'
import { getDefaultTenantId } from '@/lib/settings'
import { createSupabaseAdmin } from '@/lib/supabase/server'
import { I18N_BOOT } from '@/lib/i18n/translate'
import I18nRuntime from './i18n-runtime'

/**
 * 标签页标题从品牌配置来。
 *
 * 这里不能用 getCurrentUser —— 登录页也要渲染这个 layout，
 * 那时还没有会话。直接读唯一那个租户；多租户启用后
 * 改成按子域名解析。
 */
export async function generateMetadata(): Promise<Metadata> {
  try {
    const { data } = await createSupabaseAdmin()
      .from('tenant').select('name, brand_config').eq('id', await getDefaultTenantId()).maybeSingle()
    const bc = (data?.brand_config ?? {}) as Record<string, string>
    const title = bc.siteTitle?.trim() || `${data?.name ?? '内容运营'} · Postloom`
    return { title, description: '内容生产与多平台矩阵分发' }
  } catch {
    // 数据库不可用时也要能出页面
    return { title: 'Postloom' }
  }
}

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    // lang 和 data-i18n 会在浏览器里按所选语言改写，服务端输出的始终是中文原文。
    <html lang="zh-CN" suppressHydrationWarning>
      <head><script dangerouslySetInnerHTML={{ __html: I18N_BOOT }} /></head>
      <body>{children}<I18nRuntime /></body>
    </html>
  )
}
