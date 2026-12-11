import { NextResponse } from 'next/server'
import { createSupabaseAdmin, getCurrentUser } from '@/lib/supabase/server'
import { processStoryPageJob } from '@/lib/ai/story-sweeper'
import { storyBaseId } from '@/lib/story-editor'
export const dynamic = 'force-dynamic'
export const maxDuration = 120

// 改字直接排版，不经过生图队列，也绝不允许这个入口调用图片模型。
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const { page_id } = await req.json()
  const admin = createSupabaseAdmin()
  const [{ data: page }, { data: tasks, error }] = await Promise.all([
    admin.from('content_page').select('*').eq('tenant_id', user.tenantId).eq('content_id', id).eq('id', page_id).maybeSingle(),
    admin.from('publish_task').select('id').eq('tenant_id', user.tenantId).eq('content_id', id).limit(1),
  ])
  if (!page) return NextResponse.json({ error: '页面不存在' }, { status: 404 })
  if (error) return NextResponse.json({ error: '编辑状态读取失败' }, { status: 500 })
  if (tasks?.length || !['draft', 'failed', 'done'].includes(page.status)) return NextResponse.json({ error: '页面正在处理或已锁定，请刷新' }, { status: 409 })
  if (page.brand_layout?.editor?.renderMode !== 'compose' || !storyBaseId(page)) return NextResponse.json({ error: '请先选择本页底图；首次策划文字可直接修改，不需要重排' }, { status: 400 })
  const { data: claimed, error: claimError } = await admin.from('content_page').update({ status: 'running', progress: 10, started_at: new Date().toISOString(), finished_at: null, error_msg: null })
    .eq('tenant_id', user.tenantId).eq('content_id', id).eq('id', page_id).eq('updated_at', page.updated_at)
    .in('status', ['draft', 'failed', 'done']).select('*').maybeSingle()
  if (claimError || !claimed) return NextResponse.json({ error: '页面状态已变化，请刷新后重试' }, { status: 409 })
  await processStoryPageJob(claimed)
  const { data: result } = await admin.from('content_page').select('status').eq('tenant_id', user.tenantId).eq('content_id', id).eq('id', page_id).maybeSingle()
  return result?.status === 'done' ? NextResponse.json({ ok: true }) : NextResponse.json({ error: '排版未完成，旧成品已保留，请重试' }, { status: 502 })
}
