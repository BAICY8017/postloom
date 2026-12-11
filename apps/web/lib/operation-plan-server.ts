import { createSupabaseAdmin } from '@/lib/supabase/server'

/** 只关联原任务、继承尚未交付任务的空排期；绝不提交发布或移动上游任务。 */
export async function attachOperationTasks(tenantId: string, contentId: string) {
  const db = createSupabaseAdmin()
  const [slots,tasks,accounts,specs] = await Promise.all([
    db.from('operation_plan_item').select('id,platform,task_id,planned_at').eq('tenant_id',tenantId).eq('content_id',contentId),
    db.from('publish_task').select('id,account_id,scheduled_at,status,postiz_post_id,postiz_status,published_at,closed_at').eq('tenant_id',tenantId).eq('content_id',contentId),
    db.from('social_account').select('id,spec_id').eq('tenant_id',tenantId),
    db.from('platform_spec').select('id,platform'), // 全局字典。
  ])
  if (slots.error || tasks.error || accounts.error || specs.error) throw new Error('发布任务已建立，但每日计划关联未确认，请刷新原任务核对，不要重建')
  const platformBySpec = new Map((specs.data||[]).map(s=>[s.id,s.platform]))
  const accountPlatform = new Map((accounts.data||[]).map(a=>[a.id,platformBySpec.get(a.spec_id)]))
  for (const slot of slots.data||[]) {
    const matches = (tasks.data||[]).filter(t=>slot.task_id?t.id===slot.task_id:accountPlatform.get(t.account_id)===slot.platform)
    if (matches.length!==1) continue
    const task=matches[0]
    if (!slot.task_id) {
      const saved=await db.from('operation_plan_item').update({task_id:task.id,updated_at:new Date().toISOString()}).eq('tenant_id',tenantId).eq('id',slot.id).eq('content_id',contentId).is('task_id',null)
      if (saved.error) throw new Error('发布任务已建立，但每日计划关联未确认，请刷新核对')
    }
    if (!task.scheduled_at && !task.postiz_post_id && !task.postiz_status && !task.published_at && !task.closed_at && ['pending','ready'].includes(task.status)) {
      const saved=await db.from('publish_task').update({scheduled_at:slot.planned_at,updated_at:new Date().toISOString()}).eq('tenant_id',tenantId).eq('id',task.id).is('scheduled_at',null).is('postiz_post_id',null).is('postiz_status',null).is('published_at',null).is('closed_at',null).in('status',['pending','ready'])
      if (saved.error) throw new Error('原任务已建立，计划时间保存失败，请在发布中心核对')
    }
  }
}
