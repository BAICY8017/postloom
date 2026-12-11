import { NextResponse } from 'next/server'
import { requireAdmin, createSupabaseAdmin, writeAudit } from '@/lib/supabase/server'
import { encryptSecret } from '@/lib/crypto'

export const dynamic = 'force-dynamic'

/**
 * 按用途配模型。
 * 三项都可留空 —— 留空就走「系统配置 → AI 模型」的全局值，
 * 所以现阶段一把 key 走天下也成立。
 */
export async function GET() {
  const { user, deny } = await requireAdmin()
  if (deny) return NextResponse.json({ error: deny.error }, { status: deny.status })

  const admin = createSupabaseAdmin()
  const [{ data, error }, usage] = await Promise.all([
    admin.from('ai_profile')
      .select('id, purpose, label, hint, base_url, model, temperature, max_tokens, enabled, sort_order, api_key_enc')
      .eq('tenant_id', user!.tenantId!).order('sort_order'),
    // 带上最近 30 天的用量，配的时候能看见哪个最贵
    admin.from('usage_record').select('scope, quantity')
      .eq('tenant_id', user!.tenantId!).eq('metric', 'llm_tokens')
      .gte('occurred_at', new Date(Date.now() - 30 * 86400_000).toISOString()).limit(5000),
  ])
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const tok = new Map<string, { tokens: number; calls: number }>()
  for (const u of usage.data ?? []) {
    const k = (u.scope as string) ?? ''
    const c = tok.get(k) ?? { tokens: 0, calls: 0 }
    c.tokens += Number(u.quantity ?? 0); c.calls += 1
    tok.set(k, c)
  }

  return NextResponse.json({
    profiles: (data ?? []).map(({ api_key_enc, ...p }) => ({
      ...p,
      // 密钥只告诉前端配没配，永不回传
      has_key: Boolean(api_key_enc),
      usage: tok.get(p.purpose as string) ?? { tokens: 0, calls: 0 },
    })),
  })
}

export async function PATCH(req: Request) {
  const { user, deny } = await requireAdmin()
  if (deny) return NextResponse.json({ error: deny.error }, { status: deny.status })

  const { profiles } = (await req.json()) as {
    profiles: {
      id: string; base_url?: string; model?: string; api_key?: string
      temperature?: number | null; max_tokens?: number | null; enabled?: boolean
    }[]
  }
  if (!Array.isArray(profiles)) return NextResponse.json({ error: '缺少内容' }, { status: 400 })

  const admin = createSupabaseAdmin()
  const touched: string[] = []
  for (const p of profiles) {
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString(), updated_by: user!.id }
    for (const k of ['base_url', 'model', 'enabled', 'temperature', 'max_tokens'] as const) {
      if (k in p) patch[k] = p[k] === '' ? null : p[k]
    }
    // 密钥留空 = 不改动；前端本来就拿不到原值，空值不该覆盖
    if (typeof p.api_key === 'string' && p.api_key.trim()) {
      patch.api_key_enc = encryptSecret(p.api_key.trim())
    }
    const { error } = await admin.from('ai_profile')
      .update(patch).eq('id', p.id).eq('tenant_id', user!.tenantId!)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    touched.push(p.id)
  }

  await writeAudit({
    tenantId: user!.tenantId!, userId: user!.id,
    action: 'update', entityType: 'ai_profile', after: { count: touched.length },
  }).catch(() => {})
  return NextResponse.json({ ok: true, updated: touched.length })
}

/** 清掉某个用途单独配的密钥，回落到全局 */
export async function DELETE(req: Request) {
  const { user, deny } = await requireAdmin()
  if (deny) return NextResponse.json({ error: deny.error }, { status: deny.status })
  const id = new URL(req.url).searchParams.get('id')
  if (!id) return NextResponse.json({ error: '缺少 id' }, { status: 400 })

  const { error } = await createSupabaseAdmin().from('ai_profile')
    .update({ api_key_enc: null }).eq('id', id).eq('tenant_id', user!.tenantId!)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
