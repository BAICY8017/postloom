import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/supabase/server'
import { tagMaterial } from '@/lib/ai/tag-material'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const r = await tagMaterial(user.tenantId, id, user.id)
  return r.ok
    ? NextResponse.json({ ok: true, result: r.result })
    : NextResponse.json({ error: r.error }, { status: 400 })
}
