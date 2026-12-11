import { createSupabaseAdmin } from '@/lib/supabase/server'
import { cached, invalidate } from '@/lib/cache'
import { listPostizIntegrations, listPostizPosts, readPostizAnalytics, normalizePostizHandle, PostizError } from '@/lib/postiz'

export interface Metric {
  label: string; source_label: string; points: { date: string; value: number }[]; change: number | null
  summary: { value: number; label: string; detail: string }
}
export interface MetricsResult {
  state: 'ok' | 'empty' | 'unavailable'; message: string; fetched_at: string; metrics: Metric[]
}
const LABELS: Record<string, string> = {
  followers: '粉丝数', following: '关注数', 'total likes': '累计获赞', videos: '视频数', views: '浏览／播放',
  'recent likes': '近期点赞', 'recent comments': '近期评论', 'recent shares': '近期分享',
  'page impressions': '主页曝光', 'media views': '媒体浏览', 'posts engagement': '帖子互动', 'page followers': '主页粉丝',
  impressions: '曝光次数', reactions: '表态数', clicks: '点击次数', 'clicks by type': '分类点击',
  reach: '触达人数', likes: '点赞数', comments: '评论数', shares: '分享数', saves: '收藏数',
  replies: '回复数', reposts: '转发数', quotes: '引用数', subscribers: '订阅数',
  'watch time': '观看时长', 'engagement rate': '互动率', engagement: '互动数',
}
function number(value: unknown): number | null {
  if (typeof value !== 'number' && typeof value !== 'string') return null
  if (typeof value === 'string' && !value.trim()) return null
  const n = Number(value)
  return Number.isFinite(n) ? n : null
}
type MetricContext = { platform: string; days: number; scope: 'account' | 'post'; now?: Date }
/** 口径依据线上 Postiz provider 的实际字段；同名标签在不同平台不一定是同一种指标。 */
function metricPolicy(platform: string, source: string, scope: 'account' | 'post') {
  if (scope === 'post') return { kind: ['instagram','facebook','threads','tiktok'].includes(platform) ? 'lifetime' : 'unknown',
    label: platform === 'facebook' && source === 'impressions' ? '媒体触达人数' : undefined }
  if (platform === 'threads') return { kind: source === 'views' ? 'daily_sum' : ['likes','replies','reposts','quotes'].includes(source) ? 'period' : 'unknown' }
  if (platform === 'instagram') {
    if (source === 'reach') return { kind: 'daily_unique' }
    if (['followers','follower count','follower_count'].includes(source)) return { kind: 'daily_sum', label: '新增关注' }
    if (['likes','views','comments','shares','saves','replies'].includes(source)) return { kind: 'period' }
  }
  if (platform === 'facebook') {
    // 上游把 page_total_media_view_unique 叫作 Impressions，把 page_daily_follows 叫作 followers。
    if (source === 'page impressions') return { kind: 'daily_unique', label: '媒体触达人数' }
    if (source === 'page followers') return { kind: 'daily_sum', label: '新增关注' }
    if (['media views','posts engagement'].includes(source)) return { kind: 'daily_sum' }
  }
  if (platform === 'tiktok') {
    if (['followers','following','total likes','videos'].includes(source)) return { kind: 'snapshot' }
    if (['views','recent likes','recent comments','recent shares'].includes(source)) return { kind: 'recent_videos' }
  }
  return { kind: 'unknown' }
}

/** 缺失不当零；日流量才相加，人数去重、存量及单篇累计不相加。 */
export function normalizeMetrics(raw: unknown[], context?: MetricContext): Metric[] {
  return raw.slice(0, 50).flatMap(value => {
    if (!value || typeof value !== 'object') return []
    const row = value as Record<string, unknown>
    if (typeof row.label !== 'string' || !Array.isArray(row.data)) return []
    const source = row.label.replace(/[^A-Za-z0-9 _/%-]/g, '').slice(0, 80)
    let points = row.data.slice(0, 1000).flatMap(point => {
      if (!point || typeof point !== 'object') return []
      const p = point as Record<string, unknown>, n = number(p.total)
      if (n === null || n < 0 || typeof p.date !== 'string' || !Number.isFinite(Date.parse(p.date))) return []
      return [{ date: new Date(p.date).toISOString(), value: n }]
    }).sort((a, b) => a.date.localeCompare(b.date))
    const policy = metricPolicy(context?.platform || '', source.toLowerCase(), context?.scope || 'account')
    const daily = policy.kind.startsWith('daily_')
    if (daily) {
      const today = (context?.now || new Date()).toISOString().slice(0, 10)
      // 上游以周期结束日标注日值，可能多带边界日期及尚未结束的明日零值。
      // 只取已到的结束日，限定最近所选天数；重复日取最后一条，避免重复累计。
      const start = new Date(`${today}T00:00:00Z`)
      start.setUTCDate(start.getUTCDate() - (context?.days || 7))
      const from = start.toISOString().slice(0, 10)
      points = [...new Map(points.filter(p => p.date.slice(0,10) > from && p.date.slice(0,10) <= today)
        .map(p => [p.date.slice(0,10), p])).values()]
    }
    if (!points.length) return []
    const latest = points[points.length - 1], first = points[0]
    const range = `${first.date.slice(0,10)}～${latest.date.slice(0,10)}`
    const summary = policy.kind === 'daily_sum'
      ? { value: points.reduce((sum,p) => sum+p.value,0), label: '所选范围内日记录合计', detail: `平台统计结束日：${range}，共 ${points.length} 条日记录。` }
      : policy.kind === 'daily_unique'
        ? { value: latest.value, label: '最近一期日触达', detail: `平台统计结束日：${latest.date.slice(0,10)}。同一人跨日可能重复，区间去重总数需由平台另行提供。` }
        : policy.kind === 'period'
          ? { value: latest.value, label: `近 ${context?.days || 7} 天合计（平台口径）`, detail: `平台将整个区间的合计记在 ${latest.date.slice(0,10)}，该日期是记录日。` }
          : policy.kind === 'recent_videos'
            ? { value: latest.value, label: '最近最多 20 条视频累计', detail: '按最近视频的累计表现汇总，不受 7／30／90 天选项影响；不等于全账号总量。' }
            : policy.kind === 'snapshot'
              ? { value: latest.value, label: '账号累计／当前值', detail: `平台记录日：${latest.date.slice(0,10)}；不受天数选项影响。` }
              : policy.kind === 'lifetime'
                ? { value: latest.value, label: '该帖累计（平台口径）', detail: `平台记录日：${latest.date.slice(0,10)}；不受天数选项影响。` }
                : { value: latest.value, label: '最近记录 · 口径未确认', detail: `平台记录日：${latest.date.slice(0,10)}；暂不计算区间合计。` }
    // 已核实上游多处 percentageChange 写死为 5 或 0，不能冒充真实环比。
    return [{ label: policy.label || LABELS[source.toLowerCase()] || '其他平台指标', source_label: source,
      points, change: null, summary }]
  })
}

export async function analyticsAccounts(tenantId: string) {
  const [{ data: accounts, error }, { data: specs, error: specError }] = await Promise.all([
    createSupabaseAdmin().from('social_account').select('id, name, handle, spec_id')
      .eq('tenant_id', tenantId).eq('enabled', true).order('sort_order'),
    // 共享平台字典没有 tenant_id。
    createSupabaseAdmin().from('platform_spec').select('id, platform'),
  ])
  if (error || specError) throw new PostizError('账号读取失败，请重试', 503)
  const byId = new Map((specs || []).map(s => [s.id, s.platform]))
  return (accounts || []).map(a => ({ id: a.id as string, name: a.name as string, handle: a.handle as string,
    platform: String(byId.get(a.spec_id) || '') }))
    .filter(a => ['facebook','instagram','threads','tiktok','youtube','x'].includes(a.platform))
}

export async function analyticsFor(tenantId: string, account: { id: string; platform: string; handle: string }, days: number, taskId?: string, refresh = false) {
  let postId: string | null = null
  if (taskId) {
    const { data: task, error } = await createSupabaseAdmin().from('publish_task')
      .select('id, account_id, postiz_post_id, postiz_status, closed_at').eq('tenant_id', tenantId).eq('id', taskId).maybeSingle()
    if (error) throw new PostizError('发布任务读取失败', 503)
    if (!task || task.account_id !== account.id) throw new PostizError('发布任务不存在', 404)
    if (task.closed_at || !task.postiz_post_id || task.postiz_status !== 'published') return {
      state: 'empty', message: '这条任务尚未核实为平台已公开，暂不能读取单篇数据。', metrics: [], fetched_at: new Date().toISOString(),
    } as MetricsResult
    postId = task.postiz_post_id as string
  }
  try {
    const channels = await cached(`analytics-channels:${tenantId}`, () => listPostizIntegrations(tenantId), 60_000)
    const wanted = normalizePostizHandle(account.handle)
    const available = channels.filter(c => c.identifier === account.platform && !c.disabled)
    let candidates = available.filter(c => !wanted || normalizePostizHandle(c.profile) === wanted)
    // Facebook 公共频道接口可能不返回主页编号，不能靠「只有一个频道」猜归属。
    // 用本账号已经提交的真实任务编号回查，只有发布记录明确指向该频道才采用。
    if (!candidates.length && available.length === 1 && !available[0].profile) {
      const confirmed = await cached(`analytics-binding:${tenantId}:${account.id}:${available[0].id}`, async () => {
        const { data: tasks, error } = await createSupabaseAdmin().from('publish_task')
          .select('postiz_post_id, created_at, scheduled_at').eq('tenant_id', tenantId).eq('account_id', account.id)
          .not('postiz_post_id', 'is', null).order('created_at', { ascending: false }).limit(20)
        if (error || !tasks?.length) return false
        const centers = tasks.map(t => Date.parse(t.scheduled_at || t.created_at)).filter(Number.isFinite)
        const posts = await listPostizPosts(tenantId, new Date(Math.min(Date.now(), ...centers) - 7 * 86400_000).toISOString(), new Date(Date.now() + 7 * 86400_000).toISOString())
        const own = new Set(tasks.map(t => t.postiz_post_id))
        return posts.some(p => own.has(p.id) && p.integration?.id === available[0].id)
      }, 60_000)
      if (confirmed) candidates = available
    }
    if (candidates.length !== 1) return { state: 'unavailable', message: '尚未找到唯一匹配的已连接账号，请到平台连接核对用户名。', metrics: [], fetched_at: new Date().toISOString() } as MetricsResult
    const id = postId || candidates[0].id
    const key = `analytics:${tenantId}:${account.id}:${id}:${days}:${postId ? 'post' : 'account'}`
    if (refresh) invalidate(key)
    return await cached(key, async (): Promise<MetricsResult> => {
      const raw = await readPostizAnalytics(tenantId, id, days, postId ? 'post' : 'account')
      const metrics = normalizeMetrics(raw, { platform: account.platform, days, scope: postId ? 'post' : 'account' })
      return { state: metrics.length ? 'ok' : 'empty', metrics, fetched_at: new Date().toISOString(),
        message: metrics.length ? '' : '平台暂未返回可用数据，可能与接口支持、授权或统计延迟有关；不代表数据为零。' }
    }, 5 * 60_000)
  } catch {
    return { state: 'unavailable', message: '运营数据暂时无法读取，请稍后重试或核对账号授权。', metrics: [], fetched_at: new Date().toISOString() } as MetricsResult
  }
}
