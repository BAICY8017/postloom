import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { autoPick, settleFeedback } from '@/lib/materials/auto-pick'
import { renderContent } from '@/lib/render'

export const dynamic = 'force-dynamic'
export const maxDuration = 400

/**
 * 自动选图。
 *  reroll=true  换一批 —— 把当前这批排除掉重选，
 *               并把它们记成「被换掉」，评分下次少推
 *  rerender=true 选完直接出图，省一次点击
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const { reroll, rerender } = (await req.json().catch(() => ({}))) as {
    reroll?: boolean; rerender?: boolean
  }

  const admin = createSupabaseAdmin()
  try {
    let exclude: string[] = []
    if (reroll) {
      const { data } = await admin.from('content_item')
        .select('material_ids').eq('id', id).eq('tenant_id', user.tenantId).maybeSingle()
      exclude = (data?.material_ids ?? []) as string[]
      // 换一批 = 对这批的否决，先结算再重选
      if (exclude.length) await settleFeedback(user.tenantId, id, [])
    }

    const r = await autoPick(user.tenantId, id, { exclude })

    let rendered: { total: number } | null = null
    if (rerender && r.ids.length) {
      const rr = await renderContent(user.tenantId, id)
      rendered = { total: rr.total }
    }
    return NextResponse.json({ ...r, rendered })
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : '选图失败' }, { status: 500 },
    )
  }
}
