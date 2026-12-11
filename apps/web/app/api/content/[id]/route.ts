import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { loadR2Config, presignMany, deleteObject } from '@/lib/r2'
import { settleFeedback } from '@/lib/materials/auto-pick'
import { readStoryWorkspace } from '@/lib/story-workspace'

export const dynamic = 'force-dynamic'

const EDITABLE = [
  'title', 'fields', 'material_ids', 'product_line', 'status',
  'spec_ids', 'account_ids', 'max_pages',
  // 风格只影响出图长相，改了重出图即可，属普通保存
  'style_id', 'brief',
  // 生图参考项：实拍图 id 列表 + logo/二维码/网站勾选
  'ref_material_ids', 'gen_refs',
  // 多页 AIGC 的母版、页数、统一正文和任务状态
  'aigc_spec_id', 'aigc_page_count', 'generation_status', 'master_caption', 'master_hashtags',
] as const

/**
 * 换版式。
 *
 * 单独一个接口而不是放进 EDITABLE：换版式会牵动 topic_type，
 * 而且新版式的字段可能和已填的对不上 —— 这种破坏性动作
 * 该显式确认，不该混在普通保存里被顺手改掉。
 */
async function switchTemplate(
  tenantId: string, contentId: string, templateId: string,
): Promise<{ error?: string; dropped?: string[] }> {
  const admin = createSupabaseAdmin()
  const [{ data: item }, { data: tpl }] = await Promise.all([
    admin.from('content_item').select('fields, template_id')
      .eq('id', contentId).eq('tenant_id', tenantId).maybeSingle(),
    // 版式分公共（tenant_id 为空）和工作区自建两种；只按 id 查会让人换用别的工作区的自建版式。
    admin.from('layout_template').select('id, topic_type, field_schema, enabled')
      .eq('id', templateId).or(`tenant_id.is.null,tenant_id.eq.${tenantId}`).maybeSingle(),
  ])
  if (!item) return { error: '内容不存在' }
  if (!tpl) return { error: '版式不存在' }
  if (!tpl.enabled) return { error: '这个版式已停用' }

  // 新版式没有的字段会失去意义，明确告诉人丢了哪些
  const keys = new Set(((tpl.field_schema ?? []) as { key: string }[]).map((f) => f.key))
  const cur = (item.fields ?? {}) as Record<string, unknown>
  const dropped = Object.keys(cur).filter((k) => !keys.has(k))

  const { error } = await admin.from('content_item').update({
    template_id: tpl.id,
    topic_type: tpl.topic_type,
    updated_at: new Date().toISOString(),
  }).eq('id', contentId).eq('tenant_id', tenantId)
  if (error) return { error: error.message }
  return { dropped }
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const admin = createSupabaseAdmin()

  const { data: item } = await admin
    .from('content_item').select('*')
    .eq('id', id).eq('tenant_id', user.tenantId).maybeSingle()
  if (!item) return NextResponse.json({ error: '内容不存在' }, { status: 404 })

  // 多页工作台从 pages 读取成品；母内容只需正文及锁状态，避免重复查素材、签账号图。
  const workspace = item.gen_mode === 'aigc' && new URL(req.url).searchParams.get('view') === 'workspace'
  const [{ data: tpl }, { data: specs }, { data: renders }, { data: accounts }, { data: languages }, tasks, pageData] = await Promise.all([
    item.template_id ? admin.from('layout_template')
      .select('id, name, topic_type, field_schema, page_count')
      // 同样只认公共版式或本工作区自建的，理由见 switchTemplate。
      .eq('id', item.template_id).or(`tenant_id.is.null,tenant_id.eq.${user.tenantId}`).maybeSingle() : Promise.resolve({ data: null }),
    // platform_spec 是全局配置表，没有 tenant_id
    admin.from('platform_spec').select('*').eq('enabled', true).order('sort_order'),
    admin.from('content_render').select('*').eq('content_id', id).eq('tenant_id', user.tenantId),
    admin.from('social_account').select('id, name, spec_id, enabled, language')
      .eq('tenant_id', user.tenantId).eq('enabled', true).order('sort_order'),
    // app_language 是全局语言字典，本身没有 tenant_id。
    admin.from('app_language').select('code, label, market').eq('enabled', true).order('sort_order'),
    admin.from('publish_task').select('id').eq('tenant_id', user.tenantId).eq('content_id', id).limit(1),
    workspace ? readStoryWorkspace(user.tenantId,id).catch(()=>null) : Promise.resolve(null),
  ])

  // 素材缩略图 + 渲染成品预览，一次签完
  const matIds = (workspace ? [] : item.material_ids ?? []) as string[]
  const { data: mats } = matIds.length
    ? await admin.from('asset_material')
        .select('id, storage_key, title, ai_orientation, usable, picked_count, rejected_count, used_count, ai_quality')
        .eq('tenant_id', user.tenantId).in('id', matIds)
    : { data: [] as Record<string, unknown>[] }

  const allKeys = [
    ...(mats ?? []).map((m) => m.storage_key as string),
    ...(workspace ? [] : renders ?? []).flatMap((r) => (r.image_keys ?? []) as string[]),
  ]
  let urls: Record<string, string> = {}
  if (allKeys.length) {
    try {
      urls = await presignMany(await loadR2Config(user.tenantId), [...new Set(allKeys)])
    } catch {
      // R2 未配置时仍返回结构，前端显示占位
    }
  }

  const byId = new Map((mats ?? []).map((m) => [m.id as string, m]))
  return NextResponse.json({
    item: { ...item, publish_locked: Boolean(tasks.error || tasks.data?.length || item.status === 'published') },
    workspace_pages: pageData,
    brand_options: workspace ? user.tenant?.brand_config ?? {} : undefined,
    template: tpl,
    specs: specs ?? [],
    accounts: accounts ?? [],
    languages: languages ?? [],
    renders: (renders ?? []).map((r) => ({
      ...r,
      urls: ((r.image_keys ?? []) as string[]).map((k) => urls[k]).filter(Boolean),
    })),
    // 按内容里指定的顺序返回，不是数据库返回顺序
    materials: matIds.map((mid) => {
      const m = byId.get(mid)
      return m ? { ...m, url: urls[m.storage_key as string] ?? null } : null
    }).filter(Boolean),
  })
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params

  const body = (await req.json()) as Record<string, unknown>

  if ('workspace_archived' in body) {
    if (typeof body.workspace_archived !== 'boolean' || Object.keys(body).length !== 1) {
      return NextResponse.json({ error: '归档操作不能同时修改内容' }, { status: 400 })
    }
    // 仅改变列表可见性，绝不改发布状态、平台任务、文件或锁定标记。
    const { data, error } = await createSupabaseAdmin().from('content_item').update({
      workspace_archived_at: body.workspace_archived ? new Date().toISOString() : null,
    }).eq('tenant_id', user.tenantId).eq('id', id).select('id').maybeSingle()
    if (error) return NextResponse.json({ error: '归档操作失败，请稍后重试' }, { status: 500 })
    if (!data) return NextResponse.json({ error: '内容不存在' }, { status: 404 })
    return NextResponse.json({ ok: true })
  }

  // 换版式走单独逻辑，不和普通字段混在一起
  if (typeof body.template_id === 'string') {
    const r = await switchTemplate(user.tenantId, id, body.template_id)
    if (r.error) return NextResponse.json({ error: r.error }, { status: 400 })
    return NextResponse.json({ ok: true, dropped: r.dropped })
  }

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  for (const k of EDITABLE) if (k in body) patch[k] = body[k]
  // 版面事实改变后旧译文不再有效，必须重新转译，不能沿用旧英文图。
  if ('fields' in body) patch.translations = {}

  // 人把自动选中的图换掉了 —— 这是训练选材最有价值的信号，先结算再写
  let rejected = 0
  if (Array.isArray(body.material_ids)) {
    rejected = await settleFeedback(user.tenantId, id, body.material_ids as string[])
  }

  const { error } = await createSupabaseAdmin()
    .from('content_item').update(patch)
    .eq('id', id).eq('tenant_id', user.tenantId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true, rejected })
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const admin = createSupabaseAdmin()

  const { data: item } = await admin.from('content_item')
    .select('status').eq('id', id).eq('tenant_id', user.tenantId).maybeSingle()
  if (!item) return NextResponse.json({ error: '内容不存在' }, { status: 404 })
  if (item.status === 'published') {
    return NextResponse.json({ error: '已发布的内容不能删除，请先归档' }, { status: 409 })
  }

  const { data: video } = await admin.from('video_project').select('status, publish_locked, output_key, cover_key')
    .eq('tenant_id', user.tenantId).eq('content_id', id).maybeSingle()
  if (video) {
    const { data: objectKeys, error } = await admin.rpc('manage_unsubmitted_video', { p_tenant: user.tenantId, p_content: id, p_action: 'delete' })
    if (error) return NextResponse.json({ error: error.message }, { status: 409 })
    // 删除判定与总账清理在事务中完成后，才允许回收成片，避免并发发布读到已删文件。
    let cleanupPending = false
    try {
      const cfg = await loadR2Config(user.tenantId)
      for (const key of (Array.isArray(objectKeys) ? objectKeys : [])) {
        try { await deleteObject(cfg, String(key)) } catch { cleanupPending = true }
      }
    } catch { cleanupPending = true }
    return NextResponse.json({ ok: true, cleanup_pending: cleanupPending })
  }

  const { data: keys, error } = await admin.rpc('delete_unsubmitted_image_content', {
    p_tenant: user.tenantId, p_content: id,
  })
  if (error) return NextResponse.json({ error: error.message }, { status: 409 })
  // 事务成功后才回收内容专属成品；原始素材不在返回列表里。
  let cleanupPending = false
  try {
    const cfg = await loadR2Config(user.tenantId)
    for (const key of Array.isArray(keys) ? keys : []) {
      try { await deleteObject(cfg, String(key)) } catch { cleanupPending = true }
    }
  } catch { cleanupPending = true }
  return NextResponse.json({ ok: true, cleanup_pending: cleanupPending })
}
