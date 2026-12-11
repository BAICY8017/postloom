import { browserConfirmed, type PublicationState } from './publish-delivery'
import { APP_TIMEZONE } from './timezone'

export function contentDate(value?: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return '未记录'
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: APP_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  }).format(new Date(value))
}

export function publicationTiming(task: PublicationState): { label: string; at?: string; note?: string } {
  const valid = (value?: string | null) => value && Number.isFinite(Date.parse(value)) ? value : undefined
  if (task.closed_at) return { label: '结案', at: valid(task.closed_at) }
  if (browserConfirmed(task)) return {label:'浏览器发布登记',at:valid(task.manual_confirmed_at),note:'人工核对登记时间，不冒充平台实际发布时间'}
  if (task.postiz_status === 'published') {
    const actual = valid(task.native_published_at) || valid(task.published_at)
    if (actual) return { label: '发布', at: actual }
    // 发布服务的 publishDate 可能是计划时间，不能冒充账号接口的实际公开时间。
    const recorded = valid(task.source_published_at)
    if (recorded) return { label: '平台记录', at: recorded, note: '发布服务记录时间；平台未返回实际公开时间' }
    return { label: '发布时间未返回' }
  }
  if (task.postiz_status === 'inbox') return {
    label: valid(task.submitted_at) ? '提交到收件箱' : '送达时间未返回', at: valid(task.submitted_at),
    note: '已确认送达；显示提交时间，不将最近核对时间当作送达时间',
  }
  if (task.status === 'published' && !task.postiz_post_id) return { label: '人工登记', at: valid(task.published_at) || valid(task.manual_confirmed_at) }
  if (task.scheduled_at && ['scheduled', 'queued', null, undefined].includes(task.postiz_status)) return { label: '计划发布', at: valid(task.scheduled_at) }
  if (valid(task.submitted_at)) return { label: '提交', at: valid(task.submitted_at) }
  return { label: task.status === 'not_created' ? '尚未建立发布任务' : '尚未提交' }
}
