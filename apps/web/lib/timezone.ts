// 「自然日」按哪个时区划分是部署级设置：排期、看板、统计和筛选必须用同一个时区，
// 否则同一条记录会在不同页面落到不同日期。纯函数，客户端和服务端共用，不能引 node 专用模块。

const FALLBACK_TIMEZONE = 'Asia/Tokyo'

function resolveTimezone(name: string | undefined) {
  const value = (name || '').trim()
  if (!value) return FALLBACK_TIMEZONE
  // 写错时区名时 Intl 会抛 RangeError；若不兜底，所有页面都会在渲染日期时崩溃。
  try { new Intl.DateTimeFormat('en-CA', { timeZone: value }); return value } catch { return FALLBACK_TIMEZONE }
}

// 必须写成完整的 process.env.NEXT_PUBLIC_APP_TIMEZONE：Next 只对字面引用做构建期内联，
// 客户端组件才能读到与服务端相同的值（所以修改后要重新构建）。
export const APP_TIMEZONE = resolveTimezone(process.env.NEXT_PUBLIC_APP_TIMEZONE)

// Intl 格式化器构造较慢，看板会对上千条记录逐条换算日期，所以只建一次。
const dayFormat = new Intl.DateTimeFormat('en-CA', { timeZone: APP_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit' })
const partsFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: APP_TIMEZONE, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
})
const pad = (n: number) => String(n).padStart(2, '0')

/** 某个时间点在工作区时区里的日期（YYYY-MM-DD），默认取今天。 */
export function localDate(date: Date | number = new Date()) { return dayFormat.format(date) }

/** 日期字符串加减天数。按日历算而不是加 24 小时，夏令时切换日才不会跳过或重复一天。 */
export function shiftDay(day: string, days: number) {
  return new Date(Date.parse(day + 'T00:00:00Z') + days * 86400_000).toISOString().slice(0, 10)
}

/** 某个时间点上工作区时区相对 UTC 的偏移（分钟，东正西负）。有夏令时的时区随日期变化，不能写死。 */
export function offsetMinutesAt(instant: Date | number) {
  const ms = Math.floor(Number(instant) / 1000) * 1000
  const p: Record<string, number> = {}
  for (const part of partsFormat.formatToParts(ms)) if (part.type !== 'literal') p[part.type] = Number(part.value)
  return Math.round((Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms) / 60000)
}

function wallClock(day: string, time: string) {
  const m = /^(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(time)
  const base = /^\d{4}-\d{2}-\d{2}$/.test(day) ? Date.parse(day + 'T00:00:00Z') : NaN
  if (!m || !Number.isFinite(base)) return NaN
  return base + (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] || 0)) * 1000
}

/**
 * 工作区时区的「某日 + 当地时刻」对应的真实时间点。日期或时刻不合法时返回 Invalid Date。
 * 偏移取那一天那一刻的实际值：先用猜测时间点的偏移换算，落到夏令时切换另一侧时再校正一次。
 * 重复的时刻（秋季回拨）取较早的一次；不存在的时刻（春季拨快）按切换前的偏移顺延。
 */
export function zonedInstant(day: string, time = '00:00') {
  const wall = wallClock(day, time)
  if (!Number.isFinite(wall)) return new Date(NaN)
  const first = offsetMinutesAt(wall)
  const a = wall - first * 60000
  const second = offsetMinutesAt(a)
  if (second === first) return new Date(a)
  const b = wall - second * 60000
  return new Date(offsetMinutesAt(b) === second ? b : Math.max(a, b))
}

/** 当地某日 00:00 的时间点；筛选「某一天」时用它和次日的起点做左闭右开区间。 */
export function startOfLocalDay(day: string) { return zonedInstant(day, '00:00') }

/** 「某日 + 当地时刻」带当日实际偏移的 ISO 字符串，如 2026-11-02T19:00:00+09:00。 */
export function localIso(day: string, time = '00:00') {
  const instant = zonedInstant(day, time)
  if (!Number.isFinite(instant.getTime())) throw new RangeError('invalid day or time')
  // 用换算结果反推偏移，保证字符串与 zonedInstant 指向同一个时间点。
  const offset = Math.round((wallClock(day, time) - instant.getTime()) / 60000), abs = Math.abs(offset)
  return `${day}T${time.length === 5 ? time + ':00' : time}${offset < 0 ? '-' : '+'}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
}

/** 时间点在工作区时区里的「YYYY-MM-DDTHH:mm」，供 datetime-local 输入框回填。 */
export function localDateTimeInput(value: string | Date | number) {
  const ms = typeof value === 'string' ? Date.parse(value) : Number(value)
  return new Date(ms + offsetMinutesAt(ms) * 60000).toISOString().slice(0, 16)
}
