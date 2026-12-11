// ============================================================
// 配置读写 API
//
// 配置表的 RLS 不开放任何直接访问，只能经此处以 service_role 代理。
// 好处：密钥的密文与明文都不会流到浏览器。
// ============================================================
import { NextResponse } from 'next/server'
import { listSettings, updateSettings } from '@/lib/settings'
import { createSupabaseAdmin, requireAdmin, writeAudit } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

export async function GET() {
  const { user, deny } = await requireAdmin()
  if (deny) return NextResponse.json({ error: deny.error }, { status: deny.status })
  try {
    const tenantId = user!.tenantId!
    const [settings, accounts] = await Promise.all([
      listSettings(tenantId),
      createSupabaseAdmin().from('social_account').select('id', { count: 'exact', head: true })
        .eq('tenant_id', tenantId).eq('enabled', true),
    ])
    return NextResponse.json({
      settings,
      database: process.env.LOCAL_DATABASE_URL ? 'local' : 'supabase',
      accountCount: accounts.error ? null : accounts.count,
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : '读取失败' },
      { status: 500 },
    )
  }
}

export async function POST(req: Request) {
  const { user, deny } = await requireAdmin()
  if (deny) return NextResponse.json({ error: deny.error }, { status: deny.status })
  try {
    const body = (await req.json()) as { updates?: Record<string, string> }
    if (!body.updates || typeof body.updates !== 'object' || Array.isArray(body.updates) ||
        Object.values(body.updates).some(value => typeof value !== 'string')) {
      return NextResponse.json({ error: '缺少 updates' }, { status: 400 })
    }
    const result = await updateSettings(user!.tenantId!, user!.id, body.updates)

    // 只记改了哪些字段，绝不记值 —— 审计日志本身不该成为泄密渠道
    await writeAudit({
      tenantId: user!.tenantId!, userId: user!.id,
      action: 'update', entityType: 'app_setting',
      after: { keys: result.updated },
    }).catch(() => {})

    return NextResponse.json(result)
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : '写入失败' },
      { status: 500 },
    )
  }
}
