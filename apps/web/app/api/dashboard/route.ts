import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/supabase/server'
import { dashboardFor } from '@/lib/dashboard'
import { syncPublicationSnapshot } from '@/lib/publication-snapshot'
import {requestNativePublicationSync} from '@/lib/native-publication-snapshot'

export const dynamic = 'force-dynamic'
export async function GET(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const params = new URL(req.url).searchParams
  const days = Number(params.get('days') || 7)
  if (![7, 30, 90].includes(days)) return NextResponse.json({ error: '请选择近 7、30 或 90 天' }, { status: 400 })
  try {
    if (params.get('refresh') === '1') {
      await syncPublicationSnapshot(user.tenantId, true).catch(() => undefined)
      await requestNativePublicationSync(user.tenantId)
    }
    return NextResponse.json(await dashboardFor(user.tenantId, days, params.get('refresh') === '1'), { headers: { 'Cache-Control': 'no-store' } }) }
  catch { return NextResponse.json({ error: '总看板暂时读取失败，请稍后重试' }, { status: 503 }) }
}
