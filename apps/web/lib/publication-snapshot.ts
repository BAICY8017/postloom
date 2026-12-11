import { createSupabaseAdmin } from '@/lib/supabase/server'
import { invalidate } from '@/lib/cache'
import { listPostizPosts, listPostizIntegrations, normalizePostizHandle } from '@/lib/postiz'
import { isTikTokInboxUrl } from '@/lib/publish-delivery'
import { publicationIdentity, type PublicationSnapshot, type SyncedPublication } from '@/lib/publication-records'

const EMPTY: PublicationSnapshot = { posts: [], synced_at: null, attempted_at: null, error: null }
const running = new Map<string, Promise<PublicationSnapshot>>()
export async function readPublicationSnapshot(tenantId: string): Promise<PublicationSnapshot> {
  const { data, error } = await createSupabaseAdmin().from('publication_snapshot')
    .select('posts, channels, synced_at, attempted_at, error').eq('tenant_id', tenantId).maybeSingle()
  if (error) throw new Error('发布记录读取失败')
  return data ? data as PublicationSnapshot : { ...EMPTY, posts: [] }
}

export async function allPublicationTasks(tenantId: string) {
  const rows: Record<string, unknown>[] = []
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await createSupabaseAdmin().from('publish_task').select('*')
      .eq('tenant_id', tenantId).order('id').range(offset, offset + 499)
    if (error) throw new Error('发布任务读取失败')
    rows.push(...data || [])
    if (!data || data.length < 500) return rows
  }
}

async function publicationTaskEvidence(tenantId: string) {
  const rows: Array<{ account_id: string | null; postiz_post_id: string | null }> = []
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await createSupabaseAdmin().from('publish_task')
      .select('account_id,postiz_post_id').eq('tenant_id', tenantId)
      .not('postiz_post_id', 'is', null).order('id').range(offset, offset + 499)
    if (error) throw new Error('发布任务读取失败')
    rows.push(...data || [])
    if (!data || data.length < 500) return rows
  }
}

// 后台每分钟检查到期时间时不下载完整历史快照；手动刷新仍直接同步。
export async function syncPublicationSnapshotIfDue(tenantId: string): Promise<void> {
  const { data, error } = await createSupabaseAdmin().from('publication_snapshot')
    .select('attempted_at').eq('tenant_id', tenantId).maybeSingle()
  if (error) throw new Error('发布记录读取失败')
  if (data?.attempted_at && Date.now() - Date.parse(data.attempted_at) < 5 * 60_000) return
  await syncPublicationSnapshot(tenantId)
}

/** 只向发布服务读取；数据库保存的是原子快照，绝不调用提交或上传接口。 */
export function syncPublicationSnapshot(tenantId: string, force = false): Promise<PublicationSnapshot> {
  const current = running.get(tenantId)
  if (current) return current
  const promise = sync(tenantId, force).finally(() => running.delete(tenantId))
  running.set(tenantId, promise)
  return promise
}

async function sync(tenantId: string, force: boolean): Promise<PublicationSnapshot> {
  const previous = await readPublicationSnapshot(tenantId)
  if (!force && previous.attempted_at && Date.now() - Date.parse(previous.attempted_at) < 5 * 60_000) return previous
  const started = new Date().toISOString()
  let posts: SyncedPublication[] | null = null
  let savedChannels: unknown[] | null = null
  let failure: string | null = null
  try {
    const [source, channels, tasks, accountsResult, specsResult] = await Promise.all([
      // 已部署的列表接口按时间范围返回全部帖子，没有默认 take；不以本地任务起点截历史。
      listPostizPosts(tenantId, '1970-01-01T00:00:00.000Z', new Date(Date.now() + 366 * 86400_000).toISOString()),
      listPostizIntegrations(tenantId, true), publicationTaskEvidence(tenantId),
      createSupabaseAdmin().from('social_account').select('id, name, handle, spec_id').eq('tenant_id', tenantId),
      createSupabaseAdmin().from('platform_spec').select('id, platform'), // 共享字典
    ])
    if (accountsResult.error || specsResult.error) throw new Error('账号读取失败')
    savedChannels = channels.map(c => ({id:c.id,identifier:c.identifier,name:c.name,profile:c.profile,disabled:c.disabled}))
    const platforms = new Map((specsResult.data || []).map(s => [String(s.id), String(s.platform)]))
    const accounts = accountsResult.data || []
    const old = new Map(previous.posts.map(p => [p.postiz_post_id, p]))
    const ids = new Set<string>()
    const observed = new Date().toISOString()
    const sourceById = new Map<string, (typeof source)[number]>()
    for (const p of source) {
      if (!p || typeof p.id !== 'string' || !p.id || typeof p.state !== 'string' || !p.integration?.id) throw new Error('发布记录格式异常')
      const same = sourceById.get(p.id)
      // 上游周期计划会展开成相同编号的多行；按真实帖子编号只保留一次，冲突则保留旧快照。
      if (same && (same.state !== p.state || same.releaseURL !== p.releaseURL || same.integration?.id !== p.integration.id)) throw new Error('发布记录编号冲突')
      if (!same || Date.parse(p.publishDate || '') < Date.parse(same.publishDate || '')) sourceById.set(p.id, p)
    }
    const evidenceByChannel = new Map<string, Set<unknown>>()
    for (const task of tasks) {
      const channelId = sourceById.get(String(task.postiz_post_id))?.integration?.id
      if (!channelId) continue
      if (!evidenceByChannel.has(channelId)) evidenceByChannel.set(channelId, new Set())
      evidenceByChannel.get(channelId)!.add(task.account_id)
    }
    posts = [...sourceById.values()].map(p => {
      if (!p || typeof p.id !== 'string' || !p.id || ids.has(p.id) || typeof p.state !== 'string' || !p.integration?.id) throw new Error('发布记录格式异常')
      ids.add(p.id)
      const channel = channels.find(c => c.id === p.integration!.id)
      const platform = p.integration.providerIdentifier || channel?.identifier
      if (!platform || (channel && channel.identifier !== platform)) throw new Error('发布账号格式异常')
      const eligible = accounts.filter(a => platforms.get(String(a.spec_id)) === platform)
      const evidence = evidenceByChannel.get(p.integration.id) || new Set()
      const candidates = eligible.filter(a => evidence.has(a.id) || (channel?.profile && normalizePostizHandle(a.handle) === normalizePostizHandle(channel.profile)))
      const account = candidates.length === 1 ? candidates[0] : null
      const url = typeof p.releaseURL === 'string' && p.releaseURL.length < 4096 ? p.releaseURL : null
      const inbox = p.state === 'PUBLISHED' && isTikTokInboxUrl(url) && platform === 'tiktok'
      const state = inbox ? 'inbox' : p.state === 'PUBLISHED' && publicationIdentity(url)?.startsWith(`${platform}:`) ? 'published'
        : p.state === 'ERROR' ? 'failed' : p.state === 'DRAFT' ? 'draft'
        : p.state === 'QUEUE' ? Date.parse(p.publishDate || '') > Date.now() ? 'scheduled' : 'queued' : 'unknown'
      return { postiz_post_id: p.id, integration_id: p.integration.id, platform,
        account_id: account ? String(account.id) : null, account_name: String(account?.name || channel?.name || p.integration.name || '未绑定的发布账号'),
        state, url: state === 'published' ? url : old.get(p.id)?.url || null,
        excerpt: String(p.content || '').replace(/<(?:br\s*\/?|\/p)>/gi, '\n').replace(/<[^>]*>/g, '').slice(0, 1200),
        source_date: p.publishDate && Number.isFinite(Date.parse(p.publishDate)) ? p.publishDate : null,
        observed_at: observed, ever_successful: ['published','inbox'].includes(state) || old.get(p.id)?.ever_successful || false }
    })
    // 原来已确认的帖子从上游消失时保留核对入口，不能悄悄消失，也不能继续冒充当前已公开。
    for (const p of previous.posts) if (!ids.has(p.postiz_post_id) && p.ever_successful) posts.push({ ...p, state: 'missing', observed_at: observed })
  } catch {
    failure = '完整发布记录同步失败，已保留上次结果，后台会重试。'
  }
  const { error } = await createSupabaseAdmin().rpc('save_publication_snapshot', {
    p_tenant: tenantId, p_started: started, p_posts: posts, p_error: failure, p_channels: savedChannels,
  })
  if (error) throw new Error('发布记录保存失败')
  invalidate(`dashboard:${tenantId}:`)
  const saved = await readPublicationSnapshot(tenantId)
  if (failure) throw new Error(failure)
  return saved
}
