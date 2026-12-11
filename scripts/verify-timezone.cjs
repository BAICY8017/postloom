// 自然日时区工具的离线回归：默认东京、有夏令时的时区按当天实际偏移换算、写错时区名回落默认。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const { execFileSync } = require('node:child_process')
const web = path.resolve(__dirname, '../apps/web')
const ts = require(path.join(web, 'node_modules/typescript'))
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file)

// 时区在模块加载时定下（与构建期内联一致），所以每个时区用单独的子进程验证。
const child = process.env.VERIFY_TIMEZONE_CASE
if (!child) {
  for (const [name, zone] of [['tokyo', undefined], ['tokyo', ''], ['tokyo', 'Asia/Tokyo'], ['newyork', 'America/New_York'], ['fallback', 'Mars/Olympus'], ['fallback', '  ']]) {
    const env = { ...process.env, VERIFY_TIMEZONE_CASE: name }
    if (zone === undefined) delete env.NEXT_PUBLIC_APP_TIMEZONE; else env.NEXT_PUBLIC_APP_TIMEZONE = zone
    execFileSync(process.execPath, [__filename], { env, stdio: 'inherit' })
  }
  console.log('时区工具通过：默认东京、纽约夏令时与冬令时偏移及切换日、非法时区名回落默认。')
  return
}

const tz = require(path.join(web, 'lib/timezone.ts'))
const iso = (day, time) => tz.zonedInstant(day, time).toISOString()
assert.equal(tz.shiftDay('2026-02-28', 1), '2026-03-01'); assert.equal(tz.shiftDay('2026-01-01', -1), '2025-12-31')
assert(Number.isNaN(tz.zonedInstant('2026-13-40', '00:00').getTime())); assert(Number.isNaN(tz.zonedInstant('2026-10-23', '7pm').getTime()))
assert.throws(() => tz.localIso('bad', '00:00'), RangeError)

if (child === 'tokyo' || child === 'fallback') {
  // 回落后的行为必须与默认东京逐项相同，所以共用同一组断言。
  assert.equal(tz.APP_TIMEZONE, 'Asia/Tokyo')
  assert.equal(tz.localDate(new Date('2026-10-22T14:59:59Z')), '2026-10-22')
  assert.equal(tz.localDate(new Date('2026-10-22T15:00:00Z')), '2026-10-23', '东京 00:00 起算新的一天')
  assert.equal(tz.offsetMinutesAt(Date.parse('2026-07-01T00:00:00Z')), 540); assert.equal(tz.offsetMinutesAt(Date.parse('2026-01-01T00:00:00Z')), 540)
  assert.equal(tz.localIso('2026-11-02', '19:00'), '2026-11-02T19:00:00+09:00'); assert.equal(tz.localIso('2026-10-23', '20:30'), '2026-10-23T20:30:00+09:00')
  assert.equal(tz.localIso('2026-10-01'), '2026-10-01T00:00:00+09:00'); assert.equal(tz.localIso('2026-10-01', '08:05:09'), '2026-10-01T08:05:09+09:00')
  assert.equal(tz.startOfLocalDay('2026-10-18').toISOString(), '2026-10-17T15:00:00.000Z')
  assert.equal(iso('2026-11-02', '19:00'), '2026-11-02T10:00:00.000Z')
  assert.equal(tz.localDateTimeInput('2026-10-23T11:30:00Z'), '2026-10-23T20:30')
  // 与改造前写死 +09:00 的算法逐小时对拍一整年，保证默认值下行为不变。
  for (let ms = Date.parse('2026-01-01T00:00:00Z'); ms < Date.parse('2027-01-01T00:00:00Z'); ms += 3600_000) {
    const old = new Date(ms + 9 * 3600_000).toISOString()
    assert.equal(tz.localDate(ms), old.slice(0, 10)); assert.equal(tz.localDateTimeInput(ms), old.slice(0, 16))
    assert.equal(Date.parse(tz.localIso(old.slice(0, 10), old.slice(11, 16))), ms); assert.equal(tz.localIso(old.slice(0, 10), old.slice(11, 16)), old.slice(0, 16) + ':00+09:00')
  }
} else {
  assert.equal(tz.APP_TIMEZONE, 'America/New_York')
  // 夏季 UTC-4、冬季 UTC-5：同一个「19:00」对应的时间点相差一小时。
  assert.equal(tz.localIso('2026-07-15', '19:00'), '2026-07-15T19:00:00-04:00'); assert.equal(iso('2026-07-15', '19:00'), '2026-07-15T23:00:00.000Z')
  assert.equal(tz.localIso('2026-01-15', '19:00'), '2026-01-15T19:00:00-05:00'); assert.equal(iso('2026-01-15', '19:00'), '2026-01-16T00:00:00.000Z')
  assert.equal(tz.offsetMinutesAt(Date.parse('2026-07-15T12:00:00Z')), -240); assert.equal(tz.offsetMinutesAt(Date.parse('2026-01-15T12:00:00Z')), -300)
  assert.equal(tz.startOfLocalDay('2026-07-15').toISOString(), '2026-07-15T04:00:00.000Z'); assert.equal(tz.startOfLocalDay('2026-01-15').toISOString(), '2026-01-15T05:00:00.000Z')
  assert.equal(tz.localDate(new Date('2026-07-15T03:59:59Z')), '2026-07-14'); assert.equal(tz.localDate(new Date('2026-07-15T04:00:00Z')), '2026-07-15')
  assert.equal(tz.localDate(new Date('2026-01-15T04:59:59Z')), '2026-01-14'); assert.equal(tz.localDate(new Date('2026-01-15T05:00:00Z')), '2026-01-15')
  assert.equal(tz.localDateTimeInput('2026-07-15T23:00:00Z'), '2026-07-15T19:00'); assert.equal(tz.localDateTimeInput('2026-01-16T00:00:00Z'), '2026-01-15T19:00')
  // 切换日：2026-03-08 只有 23 小时，2026-11-01 有 25 小时；当天晚上的偏移已经是切换后的。
  assert.equal(tz.startOfLocalDay('2026-03-09') - tz.startOfLocalDay('2026-03-08'), 23 * 3600_000)
  assert.equal(tz.startOfLocalDay('2026-11-02') - tz.startOfLocalDay('2026-11-01'), 25 * 3600_000)
  assert.equal(tz.localIso('2026-03-08', '00:00'), '2026-03-08T00:00:00-05:00'); assert.equal(tz.localIso('2026-03-08', '19:00'), '2026-03-08T19:00:00-04:00')
  assert.equal(tz.localIso('2026-11-01', '00:00'), '2026-11-01T00:00:00-04:00'); assert.equal(tz.localIso('2026-11-01', '19:00'), '2026-11-01T19:00:00-05:00')
  // 重复的 01:30 取较早一次；不存在的 02:30 按切换前偏移顺延，字符串与时间点必须一致。
  assert.equal(tz.localIso('2026-11-01', '01:30'), '2026-11-01T01:30:00-04:00')
  assert.equal(tz.localIso('2026-03-08', '02:30'), '2026-03-08T02:30:00-05:00'); assert.equal(iso('2026-03-08', '02:30'), '2026-03-08T07:30:00.000Z')
  for (const [day, time] of [['2026-03-08', '02:30'], ['2026-11-01', '01:30'], ['2026-07-15', '19:00'], ['2026-01-15', '19:00']]) assert.equal(Date.parse(tz.localIso(day, time)), tz.zonedInstant(day, time).getTime())
  // 默认排期时刻也走同一换算，夏令时地区不会差一小时。
  const { defaultPlanItems } = require(path.join(web, 'lib/operation-plan.ts'))
  assert(defaultPlanItems('2027-07-15').every(x => x.planned_at === '2027-07-15T19:00:00-04:00')); assert(defaultPlanItems('2027-01-15').every(x => x.planned_at === '2027-01-15T19:00:00-05:00'))
}
