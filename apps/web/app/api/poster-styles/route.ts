import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/supabase/server'
import { STYLE_TIERS } from '@/lib/ai/gen-plan'

export const dynamic = 'force-dynamic'

/** 生图的风格档位。定义在代码里（提示词要用），这里暴露给界面挑 */
export async function GET() {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  return NextResponse.json({ tiers: STYLE_TIERS })
}
