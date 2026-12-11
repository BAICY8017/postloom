import { publicationBucket } from './publish-delivery'
import { localDate } from './timezone'
import { isPublicPublication, type PublicationRecord } from './publication-records'

/** 搜索先于分页，避免较早记录被最近三百条挤掉；日期按工作区时区的日界。 */
export function publicationList(records: PublicationRecord[], params: URLSearchParams) {
  const words = (params.get('q') || '').trim().toLocaleLowerCase().split(/\s+/).filter(Boolean)
  const platform = params.get('platform') || '', from = params.get('from') || '', to = params.get('to') || ''
  const status = params.get('status') || ''
  const scope = records.filter(t => {
    if (params.get('content_id') && t.content_id !== params.get('content_id') || params.get('task_id') && t.id !== params.get('task_id')) return false
    if (platform && t.platform !== platform) return false
    const date = Date.parse(t.created_at)
    const day = Number.isFinite(date) ? localDate(date) : ''
    if (from && (!day || day < from) || to && (!day || day > to)) return false
    const text = [t.content_title, t.account_name, t.caption, t.published_url, t.manual_published_url, t.id].join(' ').toLocaleLowerCase()
    return words.every(word => text.includes(word))
  }).sort((a,b) => b.created_at.localeCompare(a.created_at) || b.id.localeCompare(a.id))
  const counts: Record<string, number> = { all: scope.length, open: 0, processing: 0, success: 0, public: 0, inbox: 0, manual: 0, attention: 0, skipped: 0 }
  for (const t of scope) {
    const bucket = publicationBucket(t)
    counts[bucket === 'pending' ? 'open' : bucket]++
    if (bucket !== 'public' && isPublicPublication(t)) counts.public++
    if (t.delivery_success) counts.success++
  }
  const filtered = scope.filter(t => status === 'public' ? isPublicPublication(t) : status === 'success' ? t.delivery_success : !status || publicationBucket(t) === (status === 'open' ? 'pending' : status) || t.status === status && !['public','inbox','manual','attention','processing'].includes(status))
  // 旧调用保留上限；新版显式使用分页，不改变任务详情与其它消费者。
  const pageSize = params.has('page') ? 24 : 300
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize))
  const requested = Number(params.get('page'))
  const page = Math.min(pages, Math.max(1, Number.isSafeInteger(requested) ? requested : 1))
  return { tasks: filtered.slice((page - 1) * pageSize, page * pageSize), counts, total: filtered.length, page, pages, page_size: pageSize }
}
