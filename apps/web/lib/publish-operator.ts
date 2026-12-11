import { createSupabaseAdmin } from '@/lib/supabase/server'

interface OperatorTask {
  id: string; created_by?: string | null; submitted_by?: string | null
  submitted_username?: string | null; submitted_at?: string | null; postiz_post_id?: string | null
}

/** 历史记录只从真实提交审计恢复操作人，不把建任务的人猜成发布人。 */
export async function publicationOperators(tenantId: string, tasks: OperatorTask[]) {
  const admin = createSupabaseAdmin()
  const legacy = tasks.filter(t => t.postiz_post_id && !t.submitted_username)
  const { data: audits, error: auditError } = legacy.length ? await admin.from('audit_log')
    .select('entity_id, user_id, occurred_at').eq('tenant_id', tenantId).eq('entity_type', 'publish_task')
    .in('action', ['publish_postiz', 'schedule_postiz']).in('entity_id', legacy.map(t => t.id))
    .order('occurred_at', { ascending: false }).limit(3000) : { data: [], error: null }
  const byTask = new Map<string, { user_id: string | null; occurred_at: string }>()
  const auditRows = auditError ? [] : audits || []
  for (const row of auditRows) if (!byTask.has(row.entity_id as string)) byTask.set(row.entity_id as string, row as { user_id: string | null; occurred_at: string })
  const userIds = [...new Set([...tasks.flatMap(t => [t.created_by, t.submitted_by]), ...auditRows.map(a => a.user_id)].filter(Boolean))] as string[]
  const { data: members, error: memberError } = userIds.length ? await admin.from('membership')
    .select('user:user_id(id, name, email)').eq('tenant_id', tenantId).in('user_id', userIds) : { data: [], error: null }
  const names = new Map<string, string>()
  for (const member of memberError ? [] : members || []) {
    for (const user of Array.isArray(member.user) ? member.user : [member.user]) {
      if (user?.id) names.set(user.id as string, String(user.email || '').split('@')[0] || String(user.name || ''))
    }
  }
  return new Map(tasks.map(task => {
    const audit = byTask.get(task.id)
    const actor = task.submitted_by || audit?.user_id
    const username = task.submitted_username || (actor ? names.get(actor) : null) || null
    return [task.id, { publisher_username: username, submitted_at: task.submitted_at || audit?.occurred_at || null,
      created_username: (task.created_by ? names.get(task.created_by) : null) || null,
      publisher_info_unavailable: !username && Boolean(auditError || memberError) }]
  }))
}
