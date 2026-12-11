import { createSupabaseAdmin } from '@/lib/supabase/server'
import { localDate, shiftDay } from './timezone'
import { cached, invalidate } from '@/lib/cache'
import { publicationBucket as taskBucket, type PublicationBucket, type PublicationState } from '@/lib/publish-delivery'
import { isPublicPublication, mergePublicationRecords, snapshotStatus, type PublicationRecord } from '@/lib/publication-records'
import { readPublicationSnapshot } from '@/lib/publication-snapshot'
import {readNativePublicationSnapshot} from './native-publication-snapshot'
import {withNativePublications,nativeCoverage} from './native-publications'
export { publicationBucket as taskBucket } from '@/lib/publish-delivery'

export const PLATFORM_NAMES: Record<string, string> = { facebook: 'Facebook', instagram: 'Instagram', threads: 'Threads', x: 'X', tiktok: 'TikTok', youtube: 'YouTube', xiaohongshu: '小红书' }
export type Bucket = PublicationBucket
export const BUCKET_NAMES: Record<Bucket, string> = { public: '平台已公开', manual: '人工标记已发', processing: '平台处理中', inbox: '已送达收件箱', attention: '需要处理', pending: '待交付', skipped: '已跳过' }
const emptyCounts = (): Record<Bucket, number> => ({ public: 0, manual: 0, processing: 0, inbox: 0, attention: 0, pending: 0, skipped: 0 })
type Task = PublicationState & { id: string; content_id: string; account_id: string; created_at: string }

/** 默认 REST 上限是一千条，必须逐页读完，否则总看板的总数会静默少算。 */
async function rows(tenantId: string, table: 'publish_task' | 'content_item' | 'social_account', fields: string) {
  const all: Record<string, unknown>[] = []
  for (let offset = 0; ; offset += 500) {
    const { data, error } = await createSupabaseAdmin().from(table).select(fields)
      .eq('tenant_id', tenantId).order('id').range(offset, offset + 499)
    if (error) throw new Error('总看板读取失败')
    all.push(...(data || []) as unknown as Record<string, unknown>[])
    if (!data || data.length < 500) break
  }
  return all
}
export async function dashboardFor(tenantId: string, days: number, refresh = false) {
  const key = `dashboard:${tenantId}:${days}`
  if (refresh) invalidate(key)
  return cached(key, async () => {
    const [taskRows, contents, accounts, specsRes, materialsRes, snapshot, native] = await Promise.all([
      rows(tenantId, 'publish_task', 'id, content_id, account_id, created_at, status, scheduled_at, published_url, postiz_post_id, postiz_status, postiz_checked_at, postiz_sync_error, manual_confirmed_at, manual_published_url, closed_at, closed_reason'),
      rows(tenantId, 'content_item', 'id, title, status, generation_status, workspace_archived_at, created_at'),
      rows(tenantId, 'social_account', 'id, name, handle, spec_id, enabled'),
      // 平台规格是共享字典，没有租户列。
      createSupabaseAdmin().from('platform_spec').select('id, platform'),
      createSupabaseAdmin().from('asset_material').select('id', { count: 'exact', head: true }).eq('tenant_id', tenantId),
      readPublicationSnapshot(tenantId),
      readNativePublicationSnapshot(tenantId),
    ])
    if (specsRes.error || materialsRes.error) throw new Error('总看板读取失败')
    const base=mergePublicationRecords(taskRows as PublicationRecord[], snapshot.posts)
    const now = Date.now(), counts = emptyCounts(), tasks = withNativePublications(base,native)
    const cNames = new Map(contents.map(c => [String(c.id), String(c.title || '未命名内容')]))
    const specPlatforms = new Map((specsRes.data || []).map(s => [String(s.id), String(s.platform)]))
    const accountMap = new Map(accounts.map(a => [String(a.id), a]))
    const platforms = new Map<string, { platform: string; accounts: number; tasks: number; delivered:number; counts: Record<Bucket, number> }>()
    function platformRow(platform: string) {
      if (!platforms.has(platform)) platforms.set(platform, { platform, accounts: 0, tasks: 0, delivered:0, counts: emptyCounts() })
      return platforms.get(platform)!
    }
    for (const a of accounts) if (a.enabled) platformRow(specPlatforms.get(String(a.spec_id)) || 'unknown').accounts++
    // 按日历往前数天数，而不是每次减 24 小时：夏令时切换日那样会跳过或重复一天。
    const today = localDate(now)
    const trend = Array.from({ length: days }, (_, i) => ({ date: shiftDay(today, i - (days - 1)), contents: 0, tasks: 0 }))
    const trendMap = new Map(trend.map(d => [d.date, d]))
    for (const c of contents) {
      const date = Date.parse(String(c.created_at)); if (!Number.isFinite(date)) continue
      const point = trendMap.get(localDate(date)); if (point) point.contents++
    }
    for (const t of tasks) {
      const bucket = taskBucket(t); counts[bucket]++
      const a = accountMap.get(t.account_id || ''), p = platformRow(t.platform || specPlatforms.get(String(a?.spec_id)) || 'unknown')
      p.tasks++; p.counts[bucket]++
      if (bucket !== 'public' && isPublicPublication({ ...t, platform: p.platform })) { counts.public++; p.counts.public++ }
      if(t.delivery_success)p.delivered++
    }
    for (const t of taskRows as unknown as Task[]) {
      const date = Date.parse(t.created_at)
      if (Number.isFinite(date)) { const point = trendMap.get(localDate(date)); if (point) point.tasks++ }
    }
    const active = contents.filter(c => !c.workspace_archived_at)
    const newest = [...tasks].sort((a,b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
    const brief = (t: PublicationRecord) => ({ id: t.id, content_id: t.content_id, title: t.content_title || cNames.get(t.content_id || '') || '内容已删除',
      account_name: String(t.account_name || accountMap.get(t.account_id || '')?.name || '账号已删除'), bucket: taskBucket(t), created_at: t.created_at })
    return { fetched_at: new Date(now).toISOString(), synchronization: snapshotStatus(snapshot), native:nativeCoverage(native), days, counts, totals: {
      success: tasks.filter(t=>t.delivery_success).length, contents: active.length, archived: contents.length - active.length, tasks: tasks.length,
      accounts: accounts.filter(a => a.enabled).length, materials: materialsRes.count || 0,
      generating: active.filter(c => ['queued','running','compositing'].includes(String(c.generation_status))).length,
      ready: active.filter(c => c.status === 'ready').length,
      overdue: tasks.filter(t => taskBucket(t) === 'pending' && t.scheduled_at && Date.parse(t.scheduled_at) < now).length,
    }, platforms: [...platforms.values()].sort((a,b) => b.tasks - a.tasks || a.platform.localeCompare(b.platform)), trend,
    recent: newest.slice(0, 8).map(brief), attention: newest.filter(t => taskBucket(t) === 'attention').slice(0, 8).map(brief),
    accounts: accounts.filter(a => a.enabled).map(a => ({ id: String(a.id), name: String(a.name), handle: String(a.handle || ''), platform: specPlatforms.get(String(a.spec_id)) || 'unknown' })) }
  }, 30_000)
}
export type Dashboard = Awaited<ReturnType<typeof dashboardFor>>
