import { NextResponse } from 'next/server'
import { getCurrentUser, requireAdmin, createSupabaseAdmin, writeAudit } from '@/lib/supabase/server'
import { allSpecs, invalidateSpecs } from '@/lib/refdata'

export const dynamic = 'force-dynamic'

// 版式模式决定用哪套页面构建器出图，加新模式要配套写渲染代码，
// 所以这里只认现有四种 —— 界面上也只让选，不让自由填
const MODES = ['vertical', 'square', 'horizontal', 'fullscreen'] as const
type Mode = (typeof MODES)[number]

/** 平台规格。决定出图尺寸、页数上限、文案长度限制 */
export async function GET() {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const admin = createSupabaseAdmin()
  const [specs, { data: accounts }] = await Promise.all([
    allSpecs(),
    // 每条规格挂了几个号 —— 删除前要拦，也让人知道停用会影响谁
    admin.from('social_account').select('spec_id').eq('tenant_id', user.tenantId),
  ])

  const used = new Map<string, number>()
  for (const a of accounts ?? []) {
    used.set(a.spec_id as string, (used.get(a.spec_id as string) ?? 0) + 1)
  }
  return NextResponse.json({
    specs: specs.map((s) => ({ ...s, account_count: used.get(s.id) ?? 0 })),
    modes: MODES,
  })
}

interface Body {
  platform?: string; platform_label?: string; form?: string; label?: string
  width?: number; height?: number; max_images?: number
  caption_limit?: number; hashtag_limit?: number
  layout_mode?: string; sort_order?: number; enabled?: boolean
}

/** 约分求最简比，用来自动算 aspect_ratio —— 让人填「1080×1920」比填「9:16」自然 */
function ratioOf(w: number, h: number): string {
  const gcd = (a: number, b: number): number => (b ? gcd(b, a % b) : a)
  const g = gcd(w, h) || 1
  const rw = w / g; const rh = h / g
  // 约出来太离谱的（如 1200×630 → 40:21）就退回两位小数写法，
  // 素材库的 fit_ratios 用的就是 1.91:1 这种写法
  if (rw > 40 || rh > 40) return `${(w / h).toFixed(2)}:1`
  return `${rw}:${rh}`
}

function validate(b: Body, partial = false): string | null {
  const need = (v: unknown, name: string) =>
    (partial && v === undefined) ? null : (v === undefined || v === null || v === '' ? `请填写${name}` : null)

  const checks = [
    need(b.platform, '平台代号'), need(b.platform_label, '平台名称'),
    need(b.form, '形态代号'), need(b.label, '规格名称'),
    need(b.width, '宽'), need(b.height, '高'),
  ].filter(Boolean)
  if (checks.length) return checks[0] as string

  if (b.platform !== undefined && !/^[a-z0-9_]{2,24}$/.test(b.platform)) {
    return '平台代号只能用小写字母、数字和下划线（2–24 位），例如 tiktok'
  }
  if (b.form !== undefined && !/^[a-z0-9_]{2,24}$/.test(b.form)) {
    return '形态代号只能用小写字母、数字和下划线，例如 carousel / story'
  }
  for (const [k, v, lo, hi] of [
    ['宽', b.width, 200, 8000], ['高', b.height, 200, 8000],
  ] as const) {
    if (v !== undefined && (!Number.isFinite(v) || v < lo || v > hi)) return `${k}要在 ${lo}–${hi} 之间`
  }
  if (b.max_images !== undefined && b.max_images !== null
      && (!Number.isInteger(b.max_images) || b.max_images < 1 || b.max_images > 30)) {
    return '单条最多几张图要在 1–30 之间'
  }
  if (b.layout_mode !== undefined && !MODES.includes(b.layout_mode as Mode)) {
    return '版面模式只能是竖版 / 方版 / 横版 / 满幅之一'
  }
  return null
}

/**
 * platform_spec 是全部署共用的表，没有 tenant_id。只有一个工作区时，工作区管理员就是部署管理员，
 * 照常让他改；一旦部署里有多个工作区，任何一个工作区的管理员改尺寸、停用、删除，
 * 都会直接改掉别的工作区的出图依据，所以写操作一律拦下，交给能直接进数据库的部署管理员。
 * 这里数的是整个部署的工作区，不是本租户的数据，所以不带 tenant_id 条件；只取条数。
 * 数不出来也拦：宁可暂时改不了，也不在不确定时改全局数据。
 */
async function sharedSpecsDenied() {
  const { count, error } = await createSupabaseAdmin().from('tenant')
    .select('id', { count: 'exact', head: true }).eq('status', 'active')
  if (error || typeof count !== 'number') {
    return NextResponse.json({ error: '暂时无法确认部署里的工作区数量，请稍后重试' }, { status: 503 })
  }
  if (count > 1) {
    return NextResponse.json({ error: '多工作区部署下，平台规格由部署管理员在数据库里维护' }, { status: 403 })
  }
  return null
}

export async function POST(req: Request) {
  const { user, deny } = await requireAdmin()
  if (deny) return NextResponse.json({ error: deny.error }, { status: deny.status })
  const shared = await sharedSpecsDenied()
  if (shared) return shared

  const b = (await req.json()) as Body
  const bad = validate(b)
  if (bad) return NextResponse.json({ error: bad }, { status: 400 })

  const admin = createSupabaseAdmin()
  const { data, error } = await admin.from('platform_spec').insert({
    platform: b.platform, platform_label: b.platform_label?.trim(),
    form: b.form, label: b.label?.trim(),
    width: b.width, height: b.height,
    aspect_ratio: ratioOf(b.width!, b.height!),
    max_images: b.max_images ?? 9,
    caption_limit: b.caption_limit ?? 1000,
    hashtag_limit: b.hashtag_limit ?? 10,
    layout_mode: b.layout_mode ?? 'vertical',
    sort_order: b.sort_order ?? 100,
  }).select().single()

  if (error) {
    // unique (platform, form)
    if (error.code === '23505') {
      return NextResponse.json({ error: '这个平台下已经有同名形态了，换个形态代号' }, { status: 400 })
    }
    return NextResponse.json({ error: error.message }, { status: 500 })
  }
  invalidateSpecs()
  await writeAudit({
    tenantId: user!.tenantId!, userId: user!.id,
    action: 'create', entityType: 'platform_spec', entityId: data.id as string,
    after: { platform: b.platform, form: b.form },
  })
  return NextResponse.json({ spec: data })
}

export async function PATCH(req: Request) {
  const { user, deny } = await requireAdmin()
  if (deny) return NextResponse.json({ error: deny.error }, { status: deny.status })
  const shared = await sharedSpecsDenied()
  if (shared) return shared

  const b = (await req.json()) as Body & { id?: string }
  if (!b.id) return NextResponse.json({ error: '缺少 id' }, { status: 400 })
  const bad = validate(b, true)
  if (bad) return NextResponse.json({ error: bad }, { status: 400 })

  const patch: Record<string, unknown> = {}
  for (const k of ['platform_label', 'label', 'width', 'height', 'max_images',
    'caption_limit', 'hashtag_limit', 'layout_mode', 'sort_order', 'enabled'] as const) {
    if (b[k] !== undefined) patch[k] = typeof b[k] === 'string' ? (b[k] as string).trim() : b[k]
  }
  // 尺寸改了，比例跟着重算，别让两者对不上
  if (patch.width !== undefined || patch.height !== undefined) {
    const admin0 = createSupabaseAdmin()
    const { data: cur } = await admin0.from('platform_spec')
      .select('width, height').eq('id', b.id).maybeSingle()
    const w = (patch.width as number) ?? (cur?.width as number)
    const h = (patch.height as number) ?? (cur?.height as number)
    if (w && h) patch.aspect_ratio = ratioOf(w, h)
  }
  if (!Object.keys(patch).length) return NextResponse.json({ ok: true })

  const admin = createSupabaseAdmin()
  const { error } = await admin.from('platform_spec').update(patch).eq('id', b.id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  invalidateSpecs()
  await writeAudit({
    tenantId: user!.tenantId!, userId: user!.id,
    action: 'update', entityType: 'platform_spec', entityId: b.id,
    after: { fields: Object.keys(patch) },
  })
  return NextResponse.json({ ok: true })
}

export async function DELETE(req: Request) {
  const { user, deny } = await requireAdmin()
  if (deny) return NextResponse.json({ error: deny.error }, { status: deny.status })
  const shared = await sharedSpecsDenied()
  if (shared) return shared

  const id = new URL(req.url).searchParams.get('id')
  if (!id) return NextResponse.json({ error: '缺少 id' }, { status: 400 })

  const admin = createSupabaseAdmin()
  // 已经挂了号的规格不能删 —— 删了那些号的出图尺寸就没了依据。
  // 让人先把号删掉或改挂别的规格，或者直接停用这条规格。
  const { count } = await admin.from('social_account')
    .select('id', { count: 'exact', head: true })
    .eq('tenant_id', user!.tenantId).eq('spec_id', id)
  if (count) {
    return NextResponse.json(
      { error: `还有 ${count} 个号在用这条规格，先改挂别的规格，或者停用它` }, { status: 400 })
  }

  const { error } = await admin.from('platform_spec').delete().eq('id', id)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  invalidateSpecs()
  await writeAudit({
    tenantId: user!.tenantId!, userId: user!.id,
    action: 'delete', entityType: 'platform_spec', entityId: id,
  })
  return NextResponse.json({ ok: true })
}
