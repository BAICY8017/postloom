import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/supabase/server'
import { tagPending } from '@/lib/ai/tag-material'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { limit } = (await req.json().catch(() => ({}))) as { limit?: number }
  const r = await tagPending(user.tenantId, Math.min(limit ?? 20, 50), user.id)
  return NextResponse.json(r)
}
