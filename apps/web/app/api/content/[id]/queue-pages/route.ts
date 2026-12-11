import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { wakeStorySweeper } from '@/lib/ai/story-sweeper'

export const dynamic = 'force-dynamic'

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const { page_id, require_confirmation } = (await req.json().catch(() => ({}))) as { page_id?: string; require_confirmation?: boolean }
  const admin = createSupabaseAdmin()
  const { data: item } = await admin.from('content_item').select('id')
    .eq('tenant_id', user.tenantId).eq('id', id).eq('gen_mode', 'aigc').maybeSingle()
  if (!item) return NextResponse.json({ error: '内容不存在' }, { status: 404 })

  if (require_confirmation) {
    let check = admin.from('content_page').select('id, image_key, brand_layout, title, prompt, background_mode, background_material_id, reference_material_id')
      .eq('tenant_id', user.tenantId).eq('content_id', id).in('status', page_id ? ['draft', 'failed', 'done'] : ['draft', 'failed'])
    if (page_id) check = check.eq('id', page_id)
    const { data: candidates, error } = await check
    if (error) return NextResponse.json({ error: '页面确认状态读取失败' }, { status: 500 })
    if (candidates?.some(p => !p.image_key && (!p.brand_layout?.editor?.planConfirmed || !p.title?.trim()
      || (p.background_mode === 'library' ? !(p.background_material_id || p.reference_material_id) : !p.prompt?.trim())))) {
      return NextResponse.json({ error: '请逐页审核策划、选择背景并确认后再生成' }, { status: 409 })
    }
  }

  let q = admin.from('content_page').update({
    status: 'queued', progress: 0, error_msg: null, queued_at: new Date().toISOString(),
    // retry_count 限制的是同一轮后台崩溃恢复；运营明确点“重做”时必须开启新一轮，
    // 否则第 3 次之后页面看似入队，领取函数却会永久跳过。
    retry_count: 0, started_at: null, finished_at: null, updated_at: new Date().toISOString(),
  }).eq('tenant_id', user.tenantId).eq('content_id', id)
  if (page_id) q = q.eq('id', page_id).in('status', ['draft', 'failed', 'done'])
  else q = q.in('status', ['draft', 'failed'])
  const { data, error } = await q.select('id')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!data?.length) return NextResponse.json({ error: '页面正在生成或不存在，不能重复排队' }, { status: 409 })
  const { error: stateError } = await admin.from('content_item').update({ generation_status: 'queued', updated_at: new Date().toISOString() })
    .eq('tenant_id', user.tenantId).eq('id', id)
  if (stateError) return NextResponse.json({ error: '页面已排队，但状态更新失败，请刷新查看' }, { status: 500 })
  wakeStorySweeper()
  return NextResponse.json({ ok: true, queued: data.length })
}
