import { xPublicUrl, youtubePublicUrl } from './publish-confirmation'

/** Postiz 把收件匣交付也称为 PUBLISHED，不能把消息页冒充公开视频链接。 */
export function isTikTokInboxUrl(value: string | null | undefined): boolean {
  try {
    const url = new URL(value || '')
    return url.protocol === 'https:' && ['www.tiktok.com', 'tiktok.com'].includes(url.hostname)
      && /^\/messages\/?$/.test(url.pathname) && !url.username && !url.password
  } catch { return false }
}

export function deliveryLabel(state: string | null, hasPost: boolean): string {
  if (!hasPost) return '已完成'
  if (state === 'inbox') return '成功 · 已送收件匣'
  if (state === 'published') return '成功 · 平台已发布'
  if (state === 'failed') return '成功 · 平台需处理'
  return '成功 · 已交付 Postiz'
}

export interface PublicationState {
  closed_at?: string | null; closed_reason?: string | null; closed_username?: string | null
  snapshot_only?: boolean
  id?: string
  status?: string | null; postiz_status?: string | null; postiz_post_id?: string | null
  published_url?: string | null; scheduled_at?: string | null
  published_at?: string | null; native_published_at?: string | null; source_published_at?: string | null; submitted_at?: string | null
  postiz_synced_at?: string | null; postiz_checked_at?: string | null; postiz_sync_error?: string | null
  error?: string | null
  manual_published_url?: string | null; manual_confirmed_at?: string | null
  manual_confirmed_username?: string | null
}
export function browserConfirmed(task: PublicationState): boolean {
  return !!(task.postiz_post_id && task.postiz_status === 'failed' && task.manual_confirmed_at && (xPublicUrl(task.manual_published_url) || youtubePublicUrl(task.manual_published_url)))
}
export function publicationResult(task: PublicationState): { label: string; tone: 'ok' | 'warn' | 'muted'; detail: string } {
  if (task.closed_at) return { label: '已结案 · 不再发送', tone: 'muted', detail: task.closed_reason || '保留历史记录' }
  if (browserConfirmed(task)) return { label: '人工确认已公开', tone: 'ok', detail: '已核对浏览器发布原帖；自动通道失败记录保留，请勿重复发送' }
  const state = task.postiz_status
  if (task.postiz_post_id && task.manual_confirmed_at && task.manual_published_url && state === 'inbox') return { label: '人工确认已公开', tone: 'ok', detail: '运营已在手机发布并登记视频链接；平台接口仍返回收件匣' }
  if (task.postiz_post_id) {
    if (state === 'published') return { label: '平台已公开', tone: 'ok', detail: '' }
    if (state === 'inbox') return { label: '发布成功 · 已送达收件箱', tone: 'ok', detail: 'TikTok 已确认收件箱送达，本次发布任务已完成' }
    if (state === 'failed') return { label: '平台发布失败', tone: 'warn', detail: task.error || '请核对平台处理结果' }
    if (state === 'draft') return { label: '平台草稿', tone: 'warn', detail: '发布服务中仍是草稿，尚未公开' }
    if (state === 'scheduled') return { label: '等待定时发布', tone: 'muted', detail: '' }
    if (state === 'queued') return { label: '平台处理中', tone: 'muted', detail: '已交付，尚未确认公开' }
    return { label: '等待核对', tone: 'warn', detail: '已交付，正在核对平台结果' }
  }
  if (state === 'submission_unknown' || state === 'submitting') return { label: state === 'submitting' ? '正在提交' : '提交结果待核实', tone: 'warn', detail: '请先核对原任务，勿重复发送' }
  if (task.status === 'published') return { label: '人工标记已发', tone: 'ok', detail: '运营人工确认，未通过平台接口核实' }
  if (task.status === 'failed') return { label: '发布失败', tone: 'warn', detail: task.error || '' }
  if (task.status === 'skipped') return { label: '已跳过', tone: 'muted', detail: '' }
  if (task.status === 'not_created') return { label: '未建立任务', tone: 'muted', detail: '' }
  return { label: task.scheduled_at ? '待交付 · 已排期' : '待交付', tone: 'muted', detail: '' }
}

export type PublicationBucket = 'public' | 'manual' | 'processing' | 'inbox' | 'attention' | 'pending' | 'skipped'
export function publicationBucket(t: PublicationState): PublicationBucket {
  if (t.closed_at) return 'skipped'
  if (browserConfirmed(t)) return 'manual'
  // 用户按收件箱送达结单；后续核对暂时失败或补登记公开视频，都不重复计数。
  if (t.postiz_post_id && t.postiz_status === 'inbox') return 'inbox'
  if (t.postiz_sync_error) return 'attention'
  if (t.postiz_post_id) {
    if (t.postiz_status === 'published') {
      try { if (new URL(t.published_url || '').protocol === 'https:' && !isTikTokInboxUrl(t.published_url)) return 'public' } catch { /* 无有效原帖链接不能计作公开 */ }
      return 'attention'
    }
    if (['queued', 'scheduled'].includes(t.postiz_status || '')) return 'processing'
    return 'attention'
  }
  if (t.postiz_status || t.status === 'failed') return 'attention'
  if (t.status === 'published') return 'manual'
  return t.status === 'skipped' ? 'skipped' : 'pending'
}
