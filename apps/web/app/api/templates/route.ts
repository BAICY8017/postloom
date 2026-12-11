import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

/**
 * 可用版式：系统母版 + 本租户 fork 出来的副本。
 *
 * 默认只给启用的 —— 新建内容的选择器不该出现停用的版式。
 * 管理页传 ?all=1 拿全部，它要能看到并重新启用。
 */
export async function GET(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const all = new URL(req.url).searchParams.get('all') === '1'

  let q = createSupabaseAdmin()
    .from('layout_template')
    // enabled 必须选出来 —— 界面靠它显示状态，
    // 不选的话前端拿到 undefined，所有版式都会显示成「已停用」
    // spec 要给出去：界面要画版式预览（每页什么页型），
    // 没有它只能显示「7 页」这种看不出长相的字
    .select('id, name, topic_type, field_schema, spec, page_count, is_customized, tenant_id, enabled, version')
    .or(`tenant_id.is.null,tenant_id.eq.${user.tenantId}`)
    .order('tenant_id', { nullsFirst: false })
    .order('name')
  if (!all) q = q.eq('enabled', true)

  const { data, error } = await q
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ templates: data ?? [] })
}
