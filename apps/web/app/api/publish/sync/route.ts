import { NextResponse } from 'next/server'
import { getCurrentUser } from '@/lib/supabase/server'
import { syncDuePostizTasks } from '@/lib/postiz-sync'
import { syncPublicationSnapshot } from '@/lib/publication-snapshot'
import {requestNativePublicationSync} from '@/lib/native-publication-snapshot'

export const dynamic = 'force-dynamic'
export async function POST() {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  try {
    await syncPublicationSnapshot(user.tenantId, true)
    await requestNativePublicationSync(user.tenantId)
    const results = await syncDuePostizTasks(user.tenantId)
    return NextResponse.json({ ok: true, checked: results.length, failed: results.filter(r => !r.ok).length })
  } catch { return NextResponse.json({ error: '核对暂未完成，已保留上次结果，后台会自动重试。' }, { status: 503 }) }
}
