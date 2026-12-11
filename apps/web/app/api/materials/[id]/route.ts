import { isGeneratedMaterial } from '@/lib/materials/real-photo'
import { cleanRegion } from '@/lib/materials/region'
import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { loadR2Config, deleteObject, presignDownload } from '@/lib/r2'

export const dynamic = 'force-dynamic'

const EDITABLE = [
  'title', 'tags', 'region', 'season', 'subject',
  'source', 'license_note', 'license_expire_at', 'portrait_consent', 'human_locked',
  // 人工放行 AI 的「无关素材」判定要能写回
  'ai_is_travel_asset', 'ai_reject_reason', 'ai_appeal', 'ai_appeal_note',
] as const

/**
 * 取一条素材的新鲜预览链接。
 * 列表里的预签名链接 15 分钟就过期 —— 页面开得久，点开详情时
 * 旧快照里的链接已经死了，图就是空白。抽屉打开时现取一个。
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params

  const { data: m } = await createSupabaseAdmin()
    .from('asset_material').select('*')
    .eq('id', id).eq('tenant_id', user.tenantId).maybeSingle()
  if (!m) return NextResponse.json({ error: '素材不存在' }, { status: 404 })

  try {
    const url = await presignDownload(await loadR2Config(user.tenantId), m.storage_key as string, 3600)
    return NextResponse.json({ url, material: m })
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : '签名失败' }, { status: 500 },
    )
  }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params

  const body = (await req.json()) as Record<string, unknown>
  const patch: Record<string, unknown> = {}
  for (const k of EDITABLE) if (k in body) patch[k] = body[k]
  if (Object.keys(patch).length === 0) {
    return NextResponse.json({ error: '无可更新字段' }, { status: 400 })
  }

  // 地区现在是手填的自由文本，入库前统一收拾，避免「巴黎」和「巴黎 」变成两个筛选项
  if ('region' in patch) patch.region = cleanRegion(patch.region)

  const admin = createSupabaseAdmin()

  if('source' in patch){
    if(!['own','licensed','supplier','customer','stock','external','unknown','generated'].includes(String(patch.source)))return NextResponse.json({error:'素材来源不正确'},{status:400})
    const current=await admin.from('asset_material').select('source,gen_meta').eq('tenant_id',user.tenantId).eq('id',id).maybeSingle()
    if(!current.data)return NextResponse.json({error:'素材不存在'},{status:404})
    if(patch.source!=='generated'&&(isGeneratedMaterial(current.data)))return NextResponse.json({error:'AI生成素材不能改标为实拍或授权照片'},{status:400})
  }

  // human_locked 做并集，不做覆盖 —— 各处只关心自己锁的那几个字段，
  // 谁后写谁把别人的锁抹掉的话，之前人工确认过的又会被机器改回去
  if (Array.isArray(patch.human_locked)) {
    const { data: cur } = await admin.from('asset_material')
      .select('human_locked').eq('id', id).eq('tenant_id', user.tenantId).maybeSingle()
    patch.human_locked = [...new Set([
      ...((cur?.human_locked as string[]) ?? []),
      ...(patch.human_locked as string[]),
    ])]
  }

  const { error } = await admin
    .from('asset_material')
    .update(patch)
    .eq('id', id)
    .eq('tenant_id', user.tenantId) // service_role 绕过 RLS，租户过滤必须显式加
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const admin = createSupabaseAdmin()

  const { data: row } = await admin
    .from('asset_material')
    .select('storage_key, used_count')
    .eq('id', id)
    .eq('tenant_id', user.tenantId)
    .maybeSingle()
  if (!row) return NextResponse.json({ error: '素材不存在' }, { status: 404 })
  if ((row.used_count ?? 0) > 0) {
    return NextResponse.json(
      { error: `该素材已被 ${row.used_count} 条内容使用，不能删除` },
      { status: 409 },
    )
  }

  try {
    await deleteObject(await loadR2Config(user.tenantId), row.storage_key as string)
  } catch {
    // 对象可能已不存在，不阻塞数据库记录清理
  }
  const { error } = await admin
    .from('asset_material').delete()
    .eq('id', id).eq('tenant_id', user.tenantId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
