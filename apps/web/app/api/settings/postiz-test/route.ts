import { NextResponse } from 'next/server'
import { listPostizIntegrations, PostizError } from '@/lib/postiz'
import { requireAdmin } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export async function GET() {
  const { user, deny } = await requireAdmin()
  if (deny) return NextResponse.json({ error: deny.error }, { status: deny.status })

  try {
    const channels = await listPostizIntegrations(user!.tenantId!)
    return NextResponse.json({ enabledCount: channels.length }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (error) {
    // 请求失败时只解释类别，避免在设置页暴露服务返回的原始响应。
    const status = error instanceof PostizError ? error.status : 502
    const message = [401, 403].includes(status)
      ? 'Postiz 拒绝连接，请核对 API 密钥和权限。'
      : '未能读取 Postiz 频道，请检查 Public API 地址和服务状态。'
    return NextResponse.json({ error: message }, { status: 502 })
  }
}
