import { publicationBucket, publicationResult } from './publish-delivery'
import { isPublicPublication, type PublicationRecord } from './publication-records'
import { localIso } from './timezone'

export const PLAN_PLATFORMS = ['facebook', 'instagram', 'threads', 'x', 'youtube', 'tiktok', 'xiaohongshu'] as const
export const PLATFORM_NAMES: Record<string, string> = { facebook: 'Facebook', instagram: 'Instagram', threads: 'Threads', x: 'X', youtube: 'YouTube', tiktok: 'TikTok', xiaohongshu: '小红书' }
// 默认配额（每平台几条、哪种语言）是起步模板，建好当天计划后可以逐条增删改；每平台条数可用 OPERATION_PLAN_DAILY_QUOTA 覆盖。
export const PLAN_INSTRUCTIONS = '每日先排期再执行：先为每个平台定好选题和语言，关联内容后再建立发布任务。公开发布与送收件匣分开核实，未确认不计完成；历史主题去重，原任务状态不明时先核对，不重复提交。'
export interface PlanItem {
  id: string; plan_id: string; platform: string; ordinal: number; language: string; destination: string
  topic: string; note: string; goal: 'public' | 'inbox'; planned_at: string; content_id: string | null
  task_id: string | null; updated_at: string
}
export interface DayPlan { id: string; plan_date: string; instructions: string; created_at: string }
export function validDay(value: unknown): value is string {
  if (typeof value !== 'string' || !/^20\d{2}-\d{2}-\d{2}$/.test(value)) return false
  const date = new Date(value + 'T00:00:00Z')
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value
}
const QUOTA_LIMIT = 50
// 新建当天计划时每条的默认发布时刻（工作区时区）；只是起点，建好后可以逐条改。
const DEFAULT_PLAN_TIME = '19:00'
/**
 * 每个平台每天几条。未设置 OPERATION_PLAN_DAILY_QUOTA 时沿用内置模板；设置后以它为准，
 * 没写到或写 0 的平台不排。写错（不是对象、平台名不认识、条数不是 0–50 的整数）时整体回落内置模板：
 * 部分采用会悄悄排出与运营预期不同的条数，而抛错会让当天计划建不出来。
 * 每次调用时读取环境变量而不是模块加载时，离线回归才能切换配置。
 */
// 内置模板对所有日期一视同仁。以前按某个固定日期前后切换条数和发布时刻，那是最初使用者自己的排期调整，
// 对别的部署没有意义，还会让同一套配置在不同日期排出不同结果。day 参数保留给调用方，目前不参与计算。
export function dailyQuota(_day?: string): Record<string, number> {
  const fallback: Record<string, number> = Object.fromEntries(PLAN_PLATFORMS.map(p => [p, p === 'xiaohongshu' ? 0 : p === 'tiktok' ? 2 : 5]))
  const raw = (typeof process !== 'undefined' && process.env.OPERATION_PLAN_DAILY_QUOTA || '').trim()
  if (!raw) return fallback
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback
    const entries = Object.entries(parsed as Record<string, unknown>)
    // 上限与「追加任务」接口的每平台 50 条一致，超出多半是笔误。
    if (!entries.every(([platform, count]) => (PLAN_PLATFORMS as readonly string[]).includes(platform) && Number.isInteger(count) && (count as number) >= 0 && (count as number) <= QUOTA_LIMIT)) return fallback
    return Object.fromEntries(PLAN_PLATFORMS.map(p => [p, Number((parsed as Record<string, unknown>)[p] ?? 0)]))
  } catch { return fallback }
}
export function defaultPlanItems(day: string) {
  const quota = dailyQuota(day)
  const rotate = Math.floor(Date.parse(day + 'T00:00:00Z') / 86400000) % 2
  // 发布时刻按工作区时区当天的实际偏移换算，有夏令时的地区不会差一小时。
  const planned_at = localIso(day, DEFAULT_PLAN_TIME)
  return PLAN_PLATFORMS.flatMap((platform, pi) => Array.from({ length: quota[platform] }, (_, i) => ({
    platform, ordinal: i + 1, language: i < (((pi >= 4 ? 4 : pi) % 2 === rotate) ? 3 : 2) ? 'zh-TW' : 'en',
    destination: '', topic: '', note: '', goal: platform === 'tiktok' ? 'inbox' : 'public',
    planned_at,
  })))
}
export function planProgress(item: PlanItem, records: PublicationRecord[]) {
  const matches = records.filter(t => item.task_id ? t.id === item.task_id : item.content_id && t.content_id === item.content_id && t.platform === item.platform)
  // 不用标题或日期猜配任务；多账号同平台时由运营明确选择，不能一条结果充两次配额。
  const task = matches.length === 1 ? matches[0] : null
  if (!task) return { done: false, state: matches.length > 1 ? 'attention' : item.content_id ? 'production' : 'planned', label: matches.length > 1 ? '多个任务，请明确关联' : item.content_id ? '制作中 / 待建发布任务' : '待选题制作', task: null, url: null }
  const bucket = publicationBucket(task)
  const publicResult = isPublicPublication(task)
  const done = publicResult || (item.goal === 'inbox' && bucket === 'inbox')
  return { done, state: done ? publicResult ? 'public' : 'inbox' : bucket === 'attention' ? 'attention' : bucket === 'skipped' ? 'closed' : 'pending',
    label: done ? publicResult ? '已公开' : '已送收件匣' : publicationResult(task).label,
    task, url: publicResult ? task.manual_published_url || task.published_url || null : null }
}
export function summarizePlan(items: Array<{ platform: string; progress: ReturnType<typeof planProgress> }>) {
  const done = items.filter(i => i.progress.done).length
  return { total: items.length, done, remaining: items.length - done,
    public: items.filter(i => i.progress.state === 'public').length, inbox: items.filter(i => i.progress.state === 'inbox').length,
    attention: items.filter(i => i.progress.state === 'attention').length, closed: items.filter(i => i.progress.state === 'closed').length }
}

// 说明文字不随日期变化；保留按日期取的函数形态，页面和接口不用跟着改。
export function instructionsForDay(_day?:string){return PLAN_INSTRUCTIONS}
