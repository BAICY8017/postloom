import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { suggestTopics } from '@/lib/ai/suggest-topics'
import { AINotConfiguredError } from '@/lib/ai/gateway'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const status = new URL(req.url).searchParams.get('status')
  let q = createSupabaseAdmin().from('topic').select('*')
    .eq('tenant_id', user.tenantId)
    .order('priority', { ascending: false })
    .order('created_at', { ascending: false })
    .limit(300)
  if (status === 'open') q = q.in('status', ['idea', 'picked'])
  else if (status) q = q.eq('status', status)

  const { data, error } = await q
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ topics: data ?? [] })
}

/** 新增选题。传 suggest=true 则让 AI 一次给一批 */
export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const b = (await req.json()) as {
    suggest?: boolean; count?: number; hint?: string
    focus?: 'travel' | 'hotspot' | 'mix'; news?: string
    title?: string; note?: string; region?: string; season?: string; priority?: number
  }
  const admin = createSupabaseAdmin()

  if (b.suggest) {
    try {
      const focus = (['travel', 'hotspot', 'mix'] as const).includes(b.focus as never)
        ? b.focus! : 'travel'
      const list = await suggestTopics(user.tenantId, {
        count: b.count, hint: b.hint, userId: user.id, focus, news: b.news,
      })
      if (!list.length) return NextResponse.json({ created: 0, topics: [] })

      const { data, error } = await admin.from('topic').insert(
        list.map((t) => ({
          // 时事那批单独标 hotspot，池子里一眼分得出哪些有时效
          tenant_id: user.tenantId, source: focus === 'hotspot' ? 'hotspot' : 'ai',
          title: t.title, note: t.note ?? '',
          region: t.region || null, season: t.season || null,
          tags: t.tags ?? [],
          priority: Math.min(Math.max(t.priority ?? 3, 1), 5),
          created_by: user.id,
        })),
      ).select('*')
      if (error) return NextResponse.json({ error: error.message }, { status: 500 })
      return NextResponse.json({ created: data?.length ?? 0, topics: data ?? [] })
    } catch (e) {
      const status = e instanceof AINotConfiguredError ? 400 : 500
      return NextResponse.json({ error: e instanceof Error ? e.message : '生成失败' }, { status })
    }
  }

  if (!b.title?.trim()) return NextResponse.json({ error: '请填写选题' }, { status: 400 })
  const { data, error } = await admin.from('topic').insert({
    tenant_id: user.tenantId, title: b.title.trim(), note: b.note ?? '',
    region: b.region || null, season: b.season || null,
    priority: Math.min(Math.max(b.priority ?? 3, 1), 5),
    created_by: user.id,
  }).select('id').single()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ id: data.id })
}

export async function PATCH(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const b = (await req.json()) as Record<string, unknown> & { id?: string }
  if (!b.id) return NextResponse.json({ error: '缺少 id' }, { status: 400 })

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  for (const k of ['title', 'note', 'status', 'region', 'season', 'priority', 'tags', 'account_ids'] as const) {
    if (k in b) patch[k] = b[k]
  }
  const { error } = await createSupabaseAdmin().from('topic')
    .update(patch).eq('id', b.id).eq('tenant_id', user.tenantId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

export async function DELETE(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const id = new URL(req.url).searchParams.get('id')
  if (!id) return NextResponse.json({ error: '缺少 id' }, { status: 400 })

  const { error } = await createSupabaseAdmin().from('topic')
    .delete().eq('id', id).eq('tenant_id', user.tenantId)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}
