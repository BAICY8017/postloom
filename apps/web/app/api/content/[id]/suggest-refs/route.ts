import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/supabase/server'
import { suggestRefs } from '@/lib/materials/suggest-refs'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

/** 贴完文案 → 自动推荐 3 张参考图。exclude 传当前这批就是「换一批」 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  await ctx.params
  const b = (await req.json().catch(() => ({}))) as { brief?: string; exclude?: string[] }
  if (!b.brief?.trim() || b.brief.trim().length < 6) {
    return NextResponse.json({ error: '先把要宣传什么写进来，再推荐参考图' }, { status: 400 })
  }
  try {
    const refs = await suggestRefs(user.tenantId, b.brief.trim(), {
      n: 3, exclude: b.exclude ?? [], userId: user.id,
    })
    return NextResponse.json({ refs })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : '推荐失败' }, { status: 500 })
  }
}
