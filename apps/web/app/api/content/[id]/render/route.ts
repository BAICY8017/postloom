import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/supabase/server'
import { renderContent } from '@/lib/render'

export const dynamic = 'force-dynamic'
// 一轮全平台约 20 张图，给足余量
export const maxDuration = 300

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params

  try {
    const r = await renderContent(user.tenantId, id)
    return NextResponse.json(r)
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : '渲染失败' },
      { status: 500 },
    )
  }
}
