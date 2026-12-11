import { createSupabaseAdmin } from './supabase/server'

/**
 * content_item.status 仍被删除保护和旧页面使用，发布任务变化后必须把最终状态同步回去。
 * 列表展示会实时汇总 publish_task；这里保留的是兼容层，不能反过来当发布总账。
 */
export async function refreshContentPublishStatus(tenantId: string, contentId: string) {
  const admin = createSupabaseAdmin()
  const [{ data: item, error: itemError }, { data: tasks, error: tasksError }] = await Promise.all([
    admin.from('content_item').select('status')
      .eq('tenant_id', tenantId).eq('id', contentId).maybeSingle(),
    admin.from('publish_task').select('status')
      .eq('tenant_id', tenantId).eq('content_id', contentId),
  ])
  if (itemError || tasksError) throw new Error('发布汇总读取失败，请稍后核对')
  if (!item || item.status === 'archived') return
  if (!tasks?.length) {
    if (item.status === 'published') {
      await admin.from('content_item').update({ status: 'ready', updated_at: new Date().toISOString() })
        .eq('tenant_id', tenantId).eq('id', contentId)
    }
    return
  }

  const published = tasks.filter((task) => task.status === 'published').length
  const finished = tasks.every((task) => ['published', 'skipped'].includes(task.status as string))
  const next = finished && published > 0 ? 'published' : 'ready'
  if (item.status === next) return
  await admin.from('content_item').update({ status: next, updated_at: new Date().toISOString() })
    .eq('tenant_id', tenantId).eq('id', contentId)
}
