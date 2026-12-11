import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { enabledSpecs, languages } from '@/lib/refdata'
import { contactUrl } from '@/lib/video/options'
import { parseManagementInfo } from '@/lib/account-management'

export const dynamic = 'force-dynamic'

/**
 * 账号。一个人运营多个号，同一平台上也可能有好几个 ——
 * 每个号带自己的定位和语气，文案和角标都据此区分开。
 */
export async function GET() {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const admin = createSupabaseAdmin()
  // 规格和语言几乎不变，走进程内缓存 —— 数据库和应用跨机房时，
  // 每省一次往返就是几十毫秒
  const [{ data: accounts, error }, specs, langs] = await Promise.all([
    admin.from('social_account').select('*')
      .eq('tenant_id', user.tenantId).order('sort_order').order('name'),
    enabledSpecs(),
    languages(),
  ])
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({
    accounts: accounts ?? [],
    specs: specs.map((sp) => ({
      id: sp.id, label: sp.label, platform: sp.platform,
      platform_label: sp.platform_label, width: sp.width, height: sp.height,
    })),
    languages: langs.map((l) => ({ code: l.code, label: l.label })),
  })
}

export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const b = (await req.json()) as { name?: string; spec_id?: string }
  if (!b.name?.trim()) return NextResponse.json({ error: '请填写账号名称' }, { status: 400 })
  if (!b.spec_id) return NextResponse.json({ error: '请选择平台' }, { status: 400 })

  const admin = createSupabaseAdmin()
  const { data: last } = await admin.from('social_account')
    .select('sort_order').eq('tenant_id', user.tenantId)
    .order('sort_order', { ascending: false }).limit(1).maybeSingle()

  const { data, error } = await admin.from('social_account').insert({
    tenant_id: user.tenantId, name: b.name.trim(), spec_id: b.spec_id,
    sort_order: ((last?.sort_order as number) ?? 0) + 10,
  }).select('id').single()

  if (error) {
    const msg = error.code === '23505' ? '已有同名账号' : error.message
    return NextResponse.json({ error: msg }, { status: 400 })
  }
  return NextResponse.json({ id: data.id })
}

export async function PATCH(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const { accounts } = (await req.json()) as {
    accounts: {
      id: string; name?: string; handle?: string; positioning?: string
      tone?: string; enabled?: boolean; brand?: Record<string, unknown>
      fixed_cover_id?: string | null; fixed_back_id?: string | null
      language?: string; management_info?: unknown
    }[]
  }
  if (!Array.isArray(accounts)) return NextResponse.json({ error: '缺少内容' }, { status: 400 })

  // 先完整校验这批交接资料，避免第二项错误时第一项已被保存。
  try {
    for (const a of accounts) {
      if ('management_info' in a) a.management_info = parseManagementInfo(a.management_info)
    }
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : '登录与管理说明格式不正确' }, { status: 400 })
  }
  const admin = createSupabaseAdmin()
  for (const a of accounts) {
    if (a.brand && typeof a.brand.contactProfileUrl === 'string' && a.brand.contactProfileUrl.trim()) {
      try { a.brand.contactProfileUrl = contactUrl(a.brand.contactProfileUrl) }
      catch { return NextResponse.json({ error: '主页面联系网址需为完整 HTTPS 地址' }, { status: 400 }) }
    }
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
    for (const k of ['name', 'handle', 'positioning', 'tone', 'enabled', 'brand',
                     'fixed_cover_id', 'fixed_back_id', 'language', 'management_info'] as const) {
      if (k in a) patch[k] = a[k]
    }
    const { error } = await admin.from('social_account').update(patch)
      .eq('id', a.id).eq('tenant_id', user.tenantId)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  }
  return NextResponse.json({ ok: true, updated: accounts.length })
}

export async function DELETE(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const id = new URL(req.url).searchParams.get('id')
  if (!id) return NextResponse.json({ error: '缺少 id' }, { status: 400 })

  const admin = createSupabaseAdmin()
  const { count } = await admin.from('content_render')
    .select('id', { count: 'exact', head: true })
    .eq('account_id', id).eq('tenant_id', user.tenantId)
  if ((count ?? 0) > 0) {
    return NextResponse.json(
      { error: `该账号下已有 ${count} 份产出，停用即可，不建议删除` }, { status: 409 },
    )
  }
  const { error } = await admin.from('social_account')
    .delete().eq('id', id).eq('tenant_id', user.tenantId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
