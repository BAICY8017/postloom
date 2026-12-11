'use client'

// ============================================================
// 排期日历
//
// 发布任务是「一条一条办」的视角，日历是「一周怎么铺」的视角。
// 一个人管多个号，最容易犯的两个错：
//   ① 同一个号一天堆好几条（平台会压，读者也烦）
//   ② 某个号连着好几天空着，节奏断了
// 这一页就是为了让这两件事一眼看得出来。
// ============================================================
import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { publicationResult, type PublicationState } from '@/lib/publish-delivery'

interface Task extends PublicationState {
  id: string
  content_id: string
  account_id: string
  content_title: string
  account_name: string
  scheduled_at: string | null
  status: string
  images: number
  render_ok: boolean
}

const DOT: Record<string, string> = {
  pending: '#c9a227', ready: '#2b7a9e', published: '#3f8a4a',
  skipped: '#9aa', failed: '#b4442e',
}

const startOfWeek = (d: Date) => {
  const x = new Date(d)
  x.setHours(0, 0, 0, 0)
  // 周一为一周之首
  x.setDate(x.getDate() - ((x.getDay() + 6) % 7))
  return x
}
const addDays = (d: Date, n: number) => {
  const x = new Date(d); x.setDate(x.getDate() + n); return x
}
const ymd = (d: Date) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`

export default function LegacySchedule() {
  const [tasks, setTasks] = useState<Task[]>([])
  const [weekStart, setWeekStart] = useState(() => startOfWeek(new Date()))
  const [weeks, setWeeks] = useState(3)
  const [loading, setLoading] = useState(true)
  const [drag, setDrag] = useState<string | null>(null)
  const [error,setError]=useState('')
  const [moving,setMoving]=useState(false)
  const editable=(t:Task)=>!t.postiz_post_id&&!t.postiz_status&&t.status!=='published'

  const load = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
    const r=await fetch('/api/publish?status=');const j=await r.json()
    if(!r.ok)throw new Error('排期读取失败，请重试')
    setTasks(j.tasks ?? [])
    }catch{setError('排期读取失败，请检查网络后重试')}
    finally{setLoading(false)}
  }, [])
  useEffect(() => { void load() }, [load])

  const days = useMemo(
    () => Array.from({ length: weeks * 7 }, (_, i) => addDays(weekStart, i)),
    [weekStart, weeks],
  )

  const byDay = useMemo(() => {
    const m = new Map<string, Task[]>()
    for (const t of tasks) {
      if (!t.scheduled_at) continue
      const k = ymd(new Date(t.scheduled_at))
      const arr = m.get(k) ?? []
      arr.push(t); m.set(k, arr)
    }
    return m
  }, [tasks])

  const unscheduled = tasks.filter(
    (t) => !t.scheduled_at && ['pending', 'ready'].includes(t.status))

  /** 同一个号一天两条以上：平台会压，读者也烦 */
  const crowded = (list: Task[]) => {
    const c = new Map<string, number>()
    for (const t of list) c.set(t.account_name, (c.get(t.account_name) ?? 0) + 1)
    return [...c.entries()].filter(([, n]) => n > 1).map(([a, n]) => `${a} ${n} 条`)
  }

  async function moveTo(taskId: string, day: Date) {
    const prev = tasks.find((t) => t.id === taskId)
    if(!prev||!editable(prev)||moving)return
    // 保留原来的时分，只挪日期；没排过就默认早上十点
    const at = new Date(day)
    if (prev?.scheduled_at) {
      const o = new Date(prev.scheduled_at)
      at.setHours(o.getHours(), o.getMinutes(), 0, 0)
    } else at.setHours(10, 0, 0, 0)

    setMoving(true);setError('')
    try {
    const r=await fetch('/api/publish', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: taskId, scheduled_at: at.toISOString() }),
    })
    const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'排期未保存')
    setTasks((ts) => ts.map((t) => t.id === taskId ? { ...t, scheduled_at: at.toISOString() } : t))
    }catch(error){setError(error instanceof Error?error.message:'网络中断，排期未确认保存，请重试')}
    finally{setMoving(false)}
  }

  const today = ymd(new Date())

  return (
    <div>
      <div style={S.head}>
        <div>
          <h1 style={S.h1}>排期日历</h1>
          <p className="mute" style={{ fontSize: 13, marginTop: 4, lineHeight: 1.6 }}>
            尚未交付的任务可拖动改日期。已交付任务请进入发布详情，在发布服务中调整；同账号同日多条会提示。
          </p>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <button className="btn btn-sm" onClick={() => setWeekStart(addDays(weekStart, -7))}>← 上周</button>
          <button className="btn btn-sm" onClick={() => setWeekStart(startOfWeek(new Date()))}>本周</button>
          <button className="btn btn-sm" onClick={() => setWeekStart(addDays(weekStart, 7))}>下周 →</button>
          <select className="input" style={{ maxWidth: 92, height: 30, fontSize: 12 }}
            value={weeks} onChange={(e) => setWeeks(Number(e.target.value))}>
            {[2, 3, 4, 6].map((w) => <option key={w} value={w}>{w} 周</option>)}
          </select>
        </div>
      </div>

      {error&&<div className="alert alert-warn" role="alert">{error} <button className="btn btn-sm" onClick={()=>void load()}>重新读取</button></div>}
      {moving&&<p role="status">正在保存排期…</p>}
      {loading ? (
        <div className="mute" style={{ padding: 40, textAlign: 'center' }}>载入中…</div>
      ) : (
        <>
          <div style={S.grid}>
            {['一', '二', '三', '四', '五', '六', '日'].map((d) => (
              <div key={d} style={S.dowHead}>周{d}</div>
            ))}
            {days.map((d) => {
              const k = ymd(d)
              const list = (byDay.get(k) ?? []).sort((a, b) =>
                (a.scheduled_at ?? '').localeCompare(b.scheduled_at ?? ''))
              const dup = crowded(list)
              const isToday = k === today
              const past = d < new Date(new Date().setHours(0, 0, 0, 0))
              return (
                <div key={k}
                  style={{
                    ...S.cell,
                    ...(isToday ? S.cellToday : {}),
                    ...(past ? S.cellPast : {}),
                    ...(drag ? S.cellDrop : {}),
                  }}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={(e) => {
                    e.preventDefault()
                    const id = e.dataTransfer.getData('text/plain')
                    if (id) void moveTo(id, d)
                    setDrag(null)
                  }}
                >
                  <div style={S.dayNum}>
                    {d.getDate() === 1 || k === ymd(days[0])
                      ? `${d.getMonth() + 1}/${d.getDate()}` : d.getDate()}
                    {isToday && <span style={S.todayTag}>今天</span>}
                  </div>

                  {dup.length > 0 && (
                    <div style={S.dup} title="同一个号当天排了多条">⚠ {dup.join('、')}</div>
                  )}

                  {list.map((t) => (
                    <div key={t.id} draggable={editable(t)&&!moving}
                      onDragStart={(e) => { e.dataTransfer.setData('text/plain', t.id); setDrag(t.id) }}
                      onDragEnd={() => setDrag(null)}
                      style={S.chip} title={`${t.account_name}｜${t.content_title}`}>
                      <span style={{ ...S.dot, background: DOT[t.status] ?? '#999' }} />
                      <span style={S.chipAcc}>{t.account_name}</span>
                      <span style={S.chipTitle}>{t.content_title}</span>
                      <Link href={`/publish?task_id=${encodeURIComponent(t.id)}`} style={{fontSize:11}}>{publicationResult(t).label} →</Link>
                      {!t.render_ok && <span style={S.warn}>未出图</span>}
                    </div>
                  ))}
                </div>
              )
            })}
          </div>

          <div style={S.pool}>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
              未排期 · {unscheduled.length} 条
            </div>
            <div className="mute" style={{ fontSize: 11, marginBottom: 10 }}>
              拖到上面某一天即可排期。
            </div>
            {!unscheduled.length ? (
              <div className="mute" style={{ fontSize: 12 }}>
                当前没有未排期的待交付任务。去<Link href="/content" style={{ color: 'var(--accent)' }}>内容编辑器</Link>
                出新的吧。
              </div>
            ) : (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                {unscheduled.map((t) => (
                  <div key={t.id} draggable
                    onDragStart={(e) => { e.dataTransfer.setData('text/plain', t.id); setDrag(t.id) }}
                    onDragEnd={() => setDrag(null)}
                    style={{ ...S.chip, maxWidth: 240 }}>
                    <span style={{ ...S.dot, background: DOT[t.status] ?? '#999' }} />
                    <span style={S.chipAcc}>{t.account_name}</span>
                    <span style={S.chipTitle}>{t.content_title}</span>
                    <Link href={`/publish?task_id=${encodeURIComponent(t.id)}`} style={{fontSize:11}}>发布详情 →</Link>
                  </div>
                ))}
              </div>
            )}
          </div>
        </>
      )}
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  head: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 20, marginBottom: 16 },
  h1: { fontSize: 20, fontWeight: 700 },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0,1fr))', gap: 6, marginBottom: 18 },
  dowHead: { fontSize: 11, color: 'var(--mute)', textAlign: 'center', padding: '2px 0 4px', fontWeight: 600 },
  cell: {
    minHeight: 104, background: 'var(--panel)', border: '1px solid var(--line)',
    borderRadius: 7, padding: 6, display: 'flex', flexDirection: 'column', gap: 4,
  },
  cellToday: { borderColor: 'var(--accent)', boxShadow: '0 0 0 1px var(--accent)' },
  cellPast: { opacity: 0.62 },
  cellDrop: { borderStyle: 'dashed' },
  dayNum: { fontSize: 11, color: 'var(--mute)', display: 'flex', alignItems: 'center', gap: 5 },
  todayTag: { fontSize: 9.5, color: '#fff', background: 'var(--accent)', padding: '1px 5px', borderRadius: 3 },
  dup: { fontSize: 10, color: '#b4442e', background: '#fbeae6', padding: '2px 5px', borderRadius: 3, lineHeight: 1.4 },
  chip: {
    display: 'flex', alignItems: 'center', gap: 4, cursor: 'grab',
    background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: 5,
    padding: '4px 6px', fontSize: 11, overflow: 'hidden',
  },
  dot: { width: 6, height: 6, borderRadius: '50%', flexShrink: 0 },
  chipAcc: { fontWeight: 600, whiteSpace: 'nowrap', maxWidth: 74, overflow: 'hidden', textOverflow: 'ellipsis' },
  chipTitle: { color: 'var(--mute)', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' },
  warn: { color: '#b4442e', fontSize: 9.5, flexShrink: 0 },
  pool: { background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: 14 },
}
