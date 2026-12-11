import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/supabase/server'
import { endcardPreset } from '@/lib/video/endcard-catalog'
import { readEndcardPreset } from '@/lib/video/endcard-assets'
export const dynamic = 'force-dynamic'
export async function GET(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const url = new URL(req.url), id = url.searchParams.get('id') || ''
  if (!endcardPreset(user.tenantId, id)) return NextResponse.json({ error: '封底不存在' }, { status: 404 })
  try {
    const { data } = await readEndcardPreset(user.tenantId, id, url.searchParams.get('thumbnail') === '1')
    return new NextResponse(new Uint8Array(data), { headers: { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' } })
  } catch { return NextResponse.json({ error: '封底图片暂时不可用，请稍后重试' }, { status: 503 }) }
}
