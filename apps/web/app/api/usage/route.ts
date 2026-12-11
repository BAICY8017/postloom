import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

/**
 * 用量。
 *
 * 只报我们能亲自数清楚的数，不去猜：
 *  · 存储 —— 按库里登记的字节数汇总。素材是上传时记的真实大小，
 *    渲染成品没有逐张记大小，用实测均值估，并在界面上标明是估算
 *  · 数据库 —— 直接问 Postgres 要 pg_database_size，这是真数
 *  · AI —— usage_record 里的 token 数，按用途分开
 *
 * Supabase 和 Cloudflare 的账单口径还包含出网流量等我们看不到的项，
 * 所以这里的数只能用来判断趋势和找异常，不能拿来对账。
 */
export async function GET() {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const tid = user!.tenantId!
  const admin = createSupabaseAdmin()

  const since30 = new Date(Date.now() - 30 * 86400_000).toISOString()

  const [mats, renders, dbSize, usage, counts] = await Promise.all([
    admin.from('asset_material')
      .select('size_bytes, mime_type').eq('tenant_id', tid),
    admin.from('content_render')
      .select('image_keys').eq('tenant_id', tid).eq('status', 'done'),
    user.role === 'admin' ? admin.rpc('db_size_bytes') : Promise.resolve({ data: null, error: null }),
    admin.from('usage_record')
      .select('metric, scope, quantity, meta, occurred_at')
      .eq('tenant_id', tid).gte('occurred_at', since30).limit(5000),
    Promise.all([
      admin.from('asset_material').select('id', { count: 'exact', head: true }).eq('tenant_id', tid),
      admin.from('content_item').select('id', { count: 'exact', head: true }).eq('tenant_id', tid),
      admin.from('content_render').select('id', { count: 'exact', head: true }).eq('tenant_id', tid),
      admin.from('publish_task').select('id', { count: 'exact', head: true }).eq('tenant_id', tid),
    ]),
  ])

  const matBytes = (mats.data ?? []).reduce((n, m) => n + Number(m.size_bytes ?? 0), 0)
  const renderCount = (renders.data ?? [])
    .reduce((n, r) => n + ((r.image_keys ?? []) as string[]).length, 0)
  // 实测 1080×1440 PNG 约 140KB，用它估渲染成品占用
  const AVG_RENDER_BYTES = 143_000

  // AI token 按用途分组，看清哪个环节最贵
  const byScope = new Map<string, { tokens: number; calls: number; ms: number }>()
  for (const u of usage.data ?? []) {
    if (u.metric !== 'llm_tokens') continue
    const k = (u.scope as string) ?? 'other'
    const cur = byScope.get(k) ?? { tokens: 0, calls: 0, ms: 0 }
    cur.tokens += Number(u.quantity ?? 0)
    cur.calls += 1
    cur.ms += Number((u.meta as { ms?: number })?.ms ?? 0)
    byScope.set(k, cur)
  }

  return NextResponse.json({
    storage: {
      materialBytes: matBytes,
      materialCount: counts[0].count ?? 0,
      renderCount,
      renderBytesEstimated: renderCount * AVG_RENDER_BYTES,
      avgRenderBytes: AVG_RENDER_BYTES,
    },
    database: {
      bytes: typeof dbSize.data === 'number' ? dbSize.data : null,
      error: dbSize.error?.message ?? null,
      rows: {
        素材: counts[0].count ?? 0,
        内容: counts[1].count ?? 0,
        渲染产出: counts[2].count ?? 0,
        发布任务: counts[3].count ?? 0,
      },
    },
    ai: {
      days: 30,
      byScope: [...byScope.entries()]
        .map(([scope, v]) => ({ scope, ...v }))
        .sort((a, b) => b.tokens - a.tokens),
      totalTokens: [...byScope.values()].reduce((n, v) => n + v.tokens, 0),
      totalCalls: [...byScope.values()].reduce((n, v) => n + v.calls, 0),
    },
  })
}
