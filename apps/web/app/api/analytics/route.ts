import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { analyticsAccounts, analyticsFor } from '@/lib/analytics'

export const dynamic = 'force-dynamic'
export async function GET(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const params = new URL(req.url).searchParams
  const days = Number(params.get('days') || 7)
  if (![7,30,90].includes(days)) return NextResponse.json({ error: '请选择近 7、30 或 90 天' }, { status: 400 })
  try {
    const accounts = await analyticsAccounts(user.tenantId)
    const taskId = params.get('task_id') || undefined
    let accountId = params.get('account_id')
    if (taskId) {
      const { data: task, error } = await createSupabaseAdmin().from('publish_task').select('account_id')
        .eq('tenant_id', user.tenantId).eq('id', taskId).maybeSingle()
      if (error) return NextResponse.json({ error: '发布任务读取失败' }, { status: 503 })
      if (!task) return NextResponse.json({ error: '发布任务不存在' }, { status: 404 })
      accountId = task.account_id as string
    }
    const selected = accountId ? accounts.find(a => a.id === accountId) : accounts[0]
    if (accountId && !selected) return NextResponse.json({ error: '账号不存在或暂不支持读取数据' }, { status: 404 })
    const result = selected ? await analyticsFor(user.tenantId, selected, days, taskId, params.get('refresh') === '1') : null
    let tasks: Array<Record<string, unknown>> = []
    if (selected) {
      const { data, error } = await createSupabaseAdmin().from('publish_task')
        .select('id, content_id, published_url, postiz_synced_at').eq('tenant_id', user.tenantId)
        .eq('account_id', selected.id).is('closed_at', null).eq('postiz_status', 'published').not('postiz_post_id', 'is', null)
        .order('created_at', { ascending: false }).limit(50)
      if (error) return NextResponse.json({ error: '已公开内容读取失败' }, { status: 503 })
      const ids = [...new Set((data || []).map(t => t.content_id as string))]
      const { data: contents, error: contentError } = ids.length ? await createSupabaseAdmin().from('content_item')
        .select('id, title').eq('tenant_id', user.tenantId).in('id', ids) : { data: [], error: null }
      if (contentError) return NextResponse.json({ error: '内容标题读取失败' }, { status: 503 })
      const titles = new Map((contents || []).map(c => [c.id, c.title]))
      tasks = (data || []).map(t => ({ ...t, title: titles.get(t.content_id) || '已公开内容' }))
    }
    return NextResponse.json({ accounts, selected_account_id: selected?.id || null, task_id: taskId || null, days, result, tasks }, { headers: { 'Cache-Control': 'no-store' } })
  } catch { return NextResponse.json({ error: '运营数据读取失败，请稍后重试' }, { status: 503 }) }
}
