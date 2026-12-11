import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

const PAGE_TYPES = ['cover', 'split', 'stat', 'cta'] as const

/** 页序里引用的数据段必须真实存在，否则渲染出来是空白页 */
function validatePages(
  spec: Record<string, unknown>, fieldKeys: string[],
): string | null {
  const pages = spec?.pages as Record<string, { type: string; from?: string }[]> | undefined
  if (!pages || typeof pages !== 'object') return 'spec.pages 必须是对象'
  for (const [mode, defs] of Object.entries(pages)) {
    if (!Array.isArray(defs)) return `${mode} 的页序必须是数组`
    if (!defs.length) return `${mode} 至少要有一页`
    for (const [i, d] of defs.entries()) {
      if (!PAGE_TYPES.includes(d.type as (typeof PAGE_TYPES)[number])) {
        return `${mode} 第 ${i + 1} 页的类型「${d.type}」不认识，只能是 ${PAGE_TYPES.join(' / ')}`
      }
      // from 支持 compares.0 这样的路径，取第一段校验就够
      if (d.from) {
        const root = d.from.split('.')[0]
        if (!fieldKeys.includes(root)) {
          return `${mode} 第 ${i + 1} 页取的是「${d.from}」，但字段里没有 ${root}`
        }
      }
    }
  }
  return null
}

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params

  const { data, error } = await createSupabaseAdmin()
    .from('layout_template').select('*')
    .eq('id', id)
    .or(`tenant_id.is.null,tenant_id.eq.${user.tenantId}`)
    .maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data) return NextResponse.json({ error: '版式不存在' }, { status: 404 })
  return NextResponse.json({ template: data })
}

/**
 * 改版式。系统母版不允许直接改 —— 先 fork 出租户副本，
 * 否则母版升级时你的改动会被覆盖，或者反过来你挡住了升级。
 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const admin = createSupabaseAdmin()

  const { data: tpl } = await admin.from('layout_template')
    .select('*').eq('id', id).maybeSingle()
  if (!tpl) return NextResponse.json({ error: '版式不存在' }, { status: 404 })
  if (tpl.tenant_id === null) {
    return NextResponse.json(
      { error: '这是系统母版，请先「复制一份」再改' }, { status: 409 },
    )
  }
  if (tpl.tenant_id !== user.tenantId) {
    return NextResponse.json({ error: '无权修改' }, { status: 403 })
  }

  const b = (await req.json()) as {
    name?: string; enabled?: boolean; page_count?: number
    spec?: Record<string, unknown>; color_scheme?: Record<string, unknown>
    field_schema?: { key: string }[]
  }

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  for (const k of ['name', 'enabled', 'page_count', 'color_scheme'] as const) {
    if (k in b) patch[k] = b[k]
  }
  if (b.field_schema) patch.field_schema = b.field_schema
  if (b.spec) {
    const keys = ((b.field_schema ?? tpl.field_schema ?? []) as { key: string }[])
      .map((f) => f.key)
    const bad = validatePages(b.spec, keys)
    if (bad) return NextResponse.json({ error: bad }, { status: 400 })
    patch.spec = b.spec
    // 版本号跟着涨，已渲染的内容能看出是哪一版出的
    patch.version = ((tpl.version as number) ?? 1) + 1
  }

  const { error } = await admin.from('layout_template')
    .update(patch).eq('id', id).eq('tenant_id', user.tenantId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

/** 复制一份成为本租户的副本 */
export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const admin = createSupabaseAdmin()

  const { data: src } = await admin.from('layout_template')
    .select('*').eq('id', id)
    .or(`tenant_id.is.null,tenant_id.eq.${user.tenantId}`)
    .maybeSingle()
  if (!src) return NextResponse.json({ error: '版式不存在' }, { status: 404 })

  const { data, error } = await admin.from('layout_template').insert({
    tenant_id: user.tenantId,
    parent_id: src.id,
    name: `${src.name}（副本）`,
    topic_type: src.topic_type,
    field_schema: src.field_schema,
    spec: src.spec,
    color_scheme: src.color_scheme,
    page_count: src.page_count,
    is_customized: true,
    enabled: true,
  }).select('id').single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ id: data.id })
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const admin = createSupabaseAdmin()

  const { count } = await admin.from('content_item')
    .select('id', { count: 'exact', head: true })
    .eq('template_id', id).eq('tenant_id', user.tenantId)
  if ((count ?? 0) > 0) {
    return NextResponse.json(
      { error: `已有 ${count} 条内容在用这个版式，停用即可，不要删除` }, { status: 409 },
    )
  }

  const { error } = await admin.from('layout_template')
    .delete().eq('id', id).eq('tenant_id', user.tenantId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
