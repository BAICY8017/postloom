import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/supabase/server'
import { listPostizIntegrations, listPostizPosts, listPostizNotifications, PostizError } from '@/lib/postiz'
import { postizFailureMessage } from '@/lib/postiz-failure'

export const dynamic = 'force-dynamic'

/**
 * 只把频道的公开识别信息交给前端。API Key 在服务端解密后直接请求
 * Postiz，任何响应都不允许把凭据带回浏览器。
 */
export async function GET() {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  try {
    const integrations = await listPostizIntegrations(user.tenantId, true)
    const now = Date.now()
    // 频道匹配不是授权探测；只展示已发生的结果，不把历史成功当作当前保证。
    let historyWarning: string | null = null
    const posts = await listPostizPosts(user.tenantId,
      new Date(now - 30 * 86400_000).toISOString(), new Date(now).toISOString())
      .catch(() => { historyWarning = '近期发布记录暂时无法读取，频道匹配不代表授权有效'; return [] })
    posts.sort((a, b) => String(b.publishDate ?? '').localeCompare(String(a.publishDate ?? '')))
    const notifications = posts.some(p => p.state === 'ERROR') ? await listPostizNotifications(user.tenantId).catch(() => []) : []
    return NextResponse.json({
      configured: true,
      checked_at: new Date().toISOString(), history_warning: historyWarning,
      channels: integrations.map(({ id, name, identifier, picture, profile, disabled }) => {
        const last = posts.find((p) => p.integration?.id === id && ['ERROR', 'PUBLISHED'].includes(p.state ?? ''))
        return { id, name, identifier, disabled, picture: picture ?? null, profile: profile ?? null,
          last_result: last ? { state: last.state, date: last.publishDate,
            message: last.state === 'ERROR' ? postizFailureMessage(last, notifications) : null } : null }
      }),
    })
  } catch (error) {
    const known = error instanceof PostizError ? error : new PostizError('读取 Postiz 频道失败')
    return NextResponse.json({ configured: false, channels: [], error: known.message }, { status: known.status })
  }
}
