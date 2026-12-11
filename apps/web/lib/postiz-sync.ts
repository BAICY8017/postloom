import { createSupabaseAdmin } from '@/lib/supabase/server'
import { listPostizPosts, listPostizNotifications, PostizError, type PostizListedPost, type PostizNotification } from '@/lib/postiz'
import { postizFailureMessage } from '@/lib/postiz-failure'
import { isTikTokInboxUrl } from '@/lib/publish-delivery'
import { refreshContentPublishStatus } from '@/lib/publish-status'

export interface SyncTask {
  id: string; content_id: string; created_at: string; scheduled_at: string | null
  postiz_post_id: string | null; postiz_checked_at?: string | null
  published_at?: string | null; published_url?: string | null
}

export function safePublishedUrl(value: unknown): string | null {
  try {
    const u = new URL(String(value || ''))
    return u.protocol === 'https:' && !u.username && !u.password ? u.toString() : null
  } catch { return null }
}

export function postizResult(task: SyncTask, post: PostizListedPost | undefined, notifications: PostizNotification[], now: string) {
  if (!post) return { postiz_sync_error: '暂未查到对应任务，保留上次结果，稍后自动重试。' }
  const base = { status: 'published', postiz_synced_at: now, postiz_sync_error: null }
  if (post.state === 'ERROR') return { ...base, postiz_status: 'failed', error: postizFailureMessage(post, notifications), published_url: null, published_at: null }
  if (post.state === 'DRAFT') return { ...base, postiz_status: 'draft', error: null, published_url: null, published_at: null }
  const url = safePublishedUrl(post.releaseURL)
  if (post.state === 'PUBLISHED' && url) {
    const inbox = isTikTokInboxUrl(url)
    return { ...base, postiz_status: inbox ? 'inbox' : 'published', error: null,
      published_url: inbox ? null : url,
      // 首次核对时间不冒充实际公开时间；重复回查保留原值。
      published_at: inbox ? null : task.published_at || null }
  }
  if (post.state === 'QUEUE') return { ...base, error: null, published_url: null, published_at: null,
    postiz_status: Date.parse(task.scheduled_at || '') > Date.parse(now) ? 'scheduled' : 'queued' }
  return { postiz_sync_error: post.state === 'PUBLISHED'
    ? '平台返回已处理，但尚无可核实的公开链接，保留上次结果。'
    : '平台返回暂不支持的状态，保留上次结果并等待核对。' }
}

async function saveResult(tenantId: string, task: SyncTask, patch: Record<string, unknown>, now: string) {
  let q = createSupabaseAdmin().from('publish_task').update({ ...patch, postiz_checked_at: now, updated_at: now })
    .eq('tenant_id', tenantId).eq('id', task.id).eq('postiz_post_id', task.postiz_post_id)
  // 手动核对和后台同步并发时，只允许仍基于同一快照的结果写回。
  q = task.postiz_checked_at ? q.eq('postiz_checked_at', task.postiz_checked_at) : q.is('postiz_checked_at', null)
  const { data, error } = await q.select('id').maybeSingle()
  if (error) throw new PostizError('发布结果保存失败，请稍后重新核对', 503)
  if (!data) throw new PostizError('任务已变化，请重新核对最新结果', 409)
}

/** 仅查询和回写，永远不提交或重发帖子；一批任务共用一次远端列表。 */
export async function syncPostizTasks(tenantId: string, tasks: SyncTask[]) {
  if (!tasks.length) return []
  const now = new Date().toISOString()
  const centers = tasks.map(t => Date.parse(t.scheduled_at || t.created_at)).filter(Number.isFinite)
  let posts: PostizListedPost[]
  let notifications: PostizNotification[] = []
  try {
    posts = await listPostizPosts(tenantId,
      new Date(Math.min(Date.now(), ...centers) - 7 * 86400_000).toISOString(),
      new Date(Math.max(Date.now(), ...centers) + 7 * 86400_000).toISOString())
    if (posts.some(p => p.state === 'ERROR')) notifications = await listPostizNotifications(tenantId).catch(() => [])
  } catch {
    for (const task of tasks) await saveResult(tenantId, task, { postiz_sync_error: '发布服务暂时无法查询，保留上次结果，后台会自动重试。' }, now)
    throw new PostizError('发布服务暂时无法查询，保留上次结果，后台会自动重试。', 503)
  }
  const byId = new Map(posts.map(p => [p.id, p]))
  const results: Array<Record<string, unknown> & { task_id: string; ok: boolean }> = []
  for (const task of tasks) {
    const patch = postizResult(task, byId.get(task.postiz_post_id || ''), notifications, now)
    try {
      await saveResult(tenantId, task, patch, now)
      results.push({ task_id: task.id, ok: !patch.postiz_sync_error, ...patch })
    } catch (e) {
      if (tasks.length === 1) throw e
      results.push({ task_id: task.id, ok: false })
    }
  }
  for (const id of new Set(tasks.map(t => t.content_id))) await refreshContentPublishStatus(tenantId, id)
  return results
}

export async function syncDuePostizTasks(tenantId: string) {
  const fast = new Date(Date.now() - 60_000).toISOString()
  const slow = new Date(Date.now() - 15 * 60_000).toISOString()
  const daily = new Date(Date.now() - 24 * 60 * 60_000).toISOString()
  const { data, error } = await createSupabaseAdmin().from('publish_task')
    .select('id, content_id, created_at, scheduled_at, postiz_post_id, postiz_checked_at, published_at, published_url')
    .eq('tenant_id', tenantId).not('postiz_post_id', 'is', null)
    .or(`postiz_checked_at.is.null,and(postiz_status.in.(queued,scheduled),postiz_checked_at.lt.${fast}),and(postiz_status.in.(failed,draft,inbox),postiz_checked_at.lt.${slow}),postiz_checked_at.lt.${daily}`)
    .order('postiz_checked_at', { ascending: true, nullsFirst: true }).limit(100)
  if (error) throw new PostizError('待核对发布任务读取失败', 503)
  return syncPostizTasks(tenantId, (data || []) as SyncTask[])
}
