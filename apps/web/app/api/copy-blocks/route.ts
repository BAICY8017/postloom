import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { invalidateCopyBlocks } from '@/lib/refdata'

export const dynamic = 'force-dynamic'

/** 文案资料：公司介绍、服务能力、写作风格这些，喂给所有 AI 生成任务 */
export async function GET() {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const { data, error } = await createSupabaseAdmin()
    .from('copy_block').select('*')
    .eq('tenant_id', user.tenantId).order('sort_order')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ blocks: data ?? [] })
}

export async function PATCH(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const { blocks } = (await req.json()) as {
    blocks: { id: string; content?: string; enabled?: boolean; use_for?: string[] }[]
  }
  if (!Array.isArray(blocks)) return NextResponse.json({ error: '缺少内容' }, { status: 400 })

  const admin = createSupabaseAdmin()
  for (const b of blocks) {
    const patch: Record<string, unknown> = { updated_at: new Date().toISOString(), updated_by: user.id }
    if ('content' in b) patch.content = b.content
    if ('enabled' in b) patch.enabled = b.enabled
    if ('use_for' in b) patch.use_for = b.use_for
    const { error } = await admin.from('copy_block').update(patch)
      .eq('id', b.id).eq('tenant_id', user.tenantId)
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  }
  invalidateCopyBlocks(user!.tenantId!)
  return NextResponse.json({ ok: true, updated: blocks.length })
}

/** 新增自定义资料块 */
export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const { label, content } = (await req.json()) as { label?: string; content?: string }
  if (!label?.trim()) return NextResponse.json({ error: '请填写名称' }, { status: 400 })

  const admin = createSupabaseAdmin()
  const { data: last } = await admin.from('copy_block')
    .select('sort_order').eq('tenant_id', user.tenantId)
    .order('sort_order', { ascending: false }).limit(1).maybeSingle()

  const { data, error } = await admin.from('copy_block').insert({
    tenant_id: user.tenantId,
    // key 只用于程序识别，自定义块用时间戳保证唯一
    key: `custom_${Date.now().toString(36)}`,
    label: label.trim(),
    content: content ?? '',
    sort_order: ((last?.sort_order as number) ?? 0) + 10,
    updated_by: user.id,
  }).select('id').single()

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ id: data.id })
}

export async function DELETE(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const id = new URL(req.url).searchParams.get('id')
  if (!id) return NextResponse.json({ error: '缺少 id' }, { status: 400 })

  const { error } = await createSupabaseAdmin().from('copy_block')
    .delete().eq('id', id).eq('tenant_id', user.tenantId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
