import { isTikTokInboxUrl, publicationBucket, type PublicationState } from './publish-delivery'

export interface SyncedPublication {
  postiz_post_id: string; integration_id: string; platform: string
  account_id: string | null; account_name: string; state: string; url: string | null
  excerpt: string; source_date: string | null; observed_at: string; ever_successful: boolean
}
export interface PublicationRecord extends PublicationState {
  id: string; content_id: string | null; account_id: string | null; created_at: string
  external_record?: boolean; reconciled?: boolean; content_title?: string; account_name?: string
  source_url?: string | null
  platform?: string; caption?: string; [key: string]: unknown
}
export interface PublicationSnapshot {
  posts: SyncedPublication[]; synced_at: string | null; attempted_at: string | null; error: string | null
}

/** 去追踪参数时必须保留帖子身份，尤其不能把 YouTube 的不同 v 参数合并。 */
export function publicationIdentity(value?: string | null): string | null {
  try {
    const u = new URL(value || '')
    if (u.protocol !== 'https:' || u.username || u.password || isTikTokInboxUrl(value)) return null
    const host = u.hostname.toLowerCase().replace(/^(www|m)\./, '')
    let id: string | undefined | null
    if (host === 'youtube.com' || host === 'youtu.be') {
      id = host === 'youtu.be' ? u.pathname.split('/')[1] : u.searchParams.get('v') || u.pathname.match(/^\/(?:shorts|embed|live)\/([^/]+)/)?.[1]
      return id ? `youtube:${id}` : null
    }
    if (host === 'instagram.com') return (id = u.pathname.match(/^\/(?:p|reel|tv)\/([^/]+)/)?.[1]) ? `instagram:${id}` : null
    if (host === 'threads.com' || host === 'threads.net') return (id = u.pathname.match(/\/post\/([^/]+)/)?.[1]) ? `threads:${id}` : null
    if (host === 'twitter.com' || host === 'x.com') return (id = u.pathname.match(/\/status\/([^/]+)/)?.[1]) ? `x:${id}` : null
    if (host === 'facebook.com') {
      id = u.pathname.match(/\/(?:posts|videos|reel)\/([^/]+)/)?.[1] || u.searchParams.get('story_fbid') || u.searchParams.get('fbid') || u.searchParams.get('v')
      return id ? `facebook:${id}` : null
    }
    if (host === 'tiktok.com') return (id = u.pathname.match(/\/video\/([^/]+)/)?.[1]) ? `tiktok:${id}` : null
    if (host === 'xiaohongshu.com') return (id = u.pathname.match(/\/(?:explore|discovery\/item)\/([^/]+)/)?.[1]) ? `xiaohongshu:${id}` : null
    // 未识别站点保留查询参数，不用有损规则猜测帖子编号。
    return `${host}${u.pathname.replace(/\/$/, '')}${u.search}`
  } catch { return null }
}

/** 公开结果与交付来源是两条维度：有原帖的人工确认也算公开，收件箱送达本身不算。 */
export function isPublicPublication(record: PublicationRecord): boolean {
  const bucket = publicationBucket(record)
  if (bucket === 'public') return true
  if (bucket !== 'manual' && !(bucket === 'inbox' && record.manual_confirmed_at)) return false
  const identity = publicationIdentity(record.manual_published_url || record.published_url)
  if (!identity) return false
  const platform = identity.split(':')[0]
  return ['facebook', 'instagram', 'threads', 'x', 'youtube', 'tiktok', 'xiaohongshu'].includes(platform)
    && (!record.platform || record.platform === platform)
}

function overlay(t: PublicationRecord, p: SyncedPublication): PublicationRecord {
  return { ...t, reconciled: true, source_published_at: p.source_date, postiz_post_id: p.postiz_post_id,
    postiz_status: p.state, postiz_checked_at: p.observed_at, postiz_synced_at: p.observed_at,
    snapshot_only: t.external_record || !t.postiz_post_id,
    published_url: p.state === 'published' ? p.url : null, source_url: p.url,
    postiz_sync_error: ['missing','unknown'].includes(p.state) ? '发布服务暂时无法核实这条记录，请核对原帖。' : null,
    error: p.state === 'failed' ? '平台返回发布失败，请核对原任务。' : null }
}

/** 看板、发布中心和内容结果共用一份合并规则，避免各页面分别加数。 */
export function mergePublicationRecords(tasks: PublicationRecord[], posts: SyncedPublication[], includeExternal = true): PublicationRecord[] {
  const byId = new Map(posts.map(p => [p.postiz_post_id, p]))
  const byUrl = new Map(posts.filter(p => p.ever_successful && publicationIdentity(p.url))
    .sort((a,b) => Number(a.state === 'published') - Number(b.state === 'published'))
    .map(p => [publicationIdentity(p.url)!, p]))
  const consumed = new Set<string>()
  const merged = tasks.map(t => {
    const p = t.postiz_post_id ? byId.get(t.postiz_post_id) : byUrl.get(publicationIdentity(t.published_url) || '')
    // 有平台编号时只认编号；人工链接必须属于同一账号，不能据正文相似硬配内容。
    if (!p || (p.account_id && p.account_id !== t.account_id)) return t
    consumed.add(p.postiz_post_id)
    // 普通后台核对可能比全量快照更新，不能拿旧快照倒退任务状态。
    if (t.postiz_post_id && Date.parse(String(t.postiz_checked_at || '')) > Date.parse(p.observed_at)) return { ...t, source_published_at: p.source_date }
    return overlay(t, p)
  })
  if (includeExternal) for (const p of posts) {
    if (consumed.has(p.postiz_post_id) || !p.ever_successful) continue
    merged.push(overlay({ id: `synced:${p.postiz_post_id}`, content_id: null, account_id: p.account_id,
      external_record: true, content_title: p.excerpt.split('\n').find(s => s.trim() && !/^https?:\/\//.test(s))?.slice(0,100) || '同步的发布记录',
      account_name: p.account_name, platform: p.platform, caption: p.excerpt, status: 'published',
      created_at: p.source_date || p.observed_at, scheduled_at: null }, p))
  }
  const parents = merged.map((_, i) => i)
  const root = (i: number): number => parents[i] === i ? i : (parents[i] = root(parents[i]))
  const aliases = new Map<string, number>()
  merged.forEach((t, i) => {
    const bucket = publicationBucket(t)
    const identity = publicationIdentity(t.source_url) || (['public','manual'].includes(bucket) || isPublicPublication(t) ? publicationIdentity(t.manual_published_url) || publicationIdentity(t.published_url) : null)
    // 同一平台编号可能一条有链接、一条尚无链接；两个身份都参与合并，不能二选一。
    const keys = [`task:${t.id}`, ...(identity ? [`url:${identity}`] : []), ...(t.postiz_post_id ? [`post:${t.postiz_post_id}`] : [])]
    for (const key of keys) {
      const previous = aliases.get(key)
      if (previous !== undefined) parents[root(i)] = root(previous)
      else aliases.set(key, i)
    }
  })
  const unique = new Map<number, PublicationRecord>()
  merged.forEach((t, i) => {
    const key = root(i)
    const previous = unique.get(key)
    const rank = (r: PublicationRecord) => (publicationBucket(r) === 'public' ? 10 : 0) + (!r.external_record ? 2 : 0)
    if (!previous || rank(t) > rank(previous)) unique.set(key, t)
  })
  return [...unique.values()].sort((a,b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
}

export function snapshotStatus(snapshot: PublicationSnapshot) {
  const stale = !snapshot.synced_at || Date.now() - Date.parse(snapshot.synced_at) > 15 * 60_000
  return { synced_at: snapshot.synced_at, state: snapshot.error || stale ? snapshot.synced_at ? 'stale' : 'pending' : 'ok',
    message: snapshot.error || (stale ? '完整发布记录尚未更新，当前保留上次结果。' : '发布服务记录已核对，同一帖子只统计一次。') }
}
