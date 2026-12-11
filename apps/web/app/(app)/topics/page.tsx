'use client'

// ============================================================
// 选题池
//
// 内容生产的上游。以前是想一个写一个 —— 想不起来就断更，
// 想起来的又常常和上个月重复。
//
// AI 建议不是让它凭空想（那种「必去十大景点」谁都写得出来），
// 而是喂给它三样它猜不到的东西：你们的定位、各号面向谁、
// 图库里现在有哪些区域季节的素材。能配上图的选题才写得出来。
// ============================================================
import { useCallback, useEffect, useState } from 'react'
import { useReadFeedback, ReadFeedback, checkedRead } from '../read-feedback'
import { useRouter } from 'next/navigation'
import Link from 'next/link'

interface Topic {
  id: string
  title: string
  note: string
  source: string
  status: string
  region: string | null
  season: string | null
  tags: string[]
  priority: number
  content_id: string | null
}

const STATUS: Record<string, { label: string; color: string; bg: string }> = {
  idea:    { label: '想法', color: '#7a6a3a', bg: '#fbf3dc' },
  picked:  { label: '已选', color: '#2b5a7a', bg: '#e2eef7' },
  used:    { label: '已写', color: '#3a5a3a', bg: '#e7f2e7' },
  dropped: { label: '弃用', color: '#6a6a6a', bg: '#eee' },
}
const SOURCE: Record<string, string> = {
  manual: '手记', ai: 'AI 建议', hotspot: '热点',
  competitor: '对标', question: '客人常问', seasonal: '季节',
}

export default function TopicsPage() {
  const {read,failed}=useReadFeedback()
  const router = useRouter()
  const [list, setList] = useState<Topic[]>([])
  const [filter, setFilter] = useState<'open' | 'used' | ''>('open')
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [hint, setHint] = useState('')
  // 选题取向：常青内容 / 时事热点 / 一半一半
  const [focus, setFocus] = useState<'travel' | 'hotspot' | 'mix'>('travel')
  // 模型不上网，近期消息靠运营贴进来
  const [news, setNews] = useState('')
  const [title, setTitle] = useState('')

  const load = useCallback(async () => {
    setLoading(true)
    await read(async()=>{try{
    const j = await checkedRead(`/api/topics?status=${filter}`)
    setList(j.topics ?? []); setLoading(false)
    }finally{setLoading(false)}})
  }, [filter,read])

  useEffect(() => { void load() }, [load])

  async function suggest() {
    setBusy('suggest'); setMsg(null)
    const r = await fetch('/api/topics', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ suggest: true, count: 8, hint, focus, news }),
    })
    const j = await r.json()
    setBusy(null)
    if (!r.ok) { setMsg({ ok: false, text: j.error ?? '生成失败' }); return }
    setMsg({ ok: true, text: `新增 ${j.created} 个选题，不合适的直接弃用` })
    setHint(''); await load()
  }

  async function add() {
    if (!title.trim()) return
    setBusy('add')
    await fetch('/api/topics', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title: title.trim() }),
    })
    setTitle(''); setBusy(null); await load()
  }

  async function patch(id: string, body: Record<string, unknown>) {
    setList((ts) => ts.map((t) => t.id === id ? { ...t, ...body } as Topic : t))
    await fetch('/api/topics', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...body }),
    })
  }

  async function use(t: Topic) {
    // 先进入内容编辑器选择创作形式，确认后才落库；不能点一下就留下垃圾草稿。
    const query = new URLSearchParams({
      new: '1', topic_id: t.id, title: t.title,
      brief: [t.title, t.note].filter(Boolean).join('。'),
    })
    router.push(`/content?${query.toString()}`)
  }

  async function remove(id: string) {
    setBusy(id)
    await fetch(`/api/topics?id=${id}`, { method: 'DELETE' })
    setBusy(null); await load()
  }

  return (
    <div>
      <ReadFeedback failed={failed} retry={()=>void load()}/>
      <div style={S.head}>
        <div>
          <h1 style={S.h1}>选题池</h1>
          <p className="mute" style={{ fontSize: 13, marginTop: 4, lineHeight: 1.6 }}>
            有想法先攒着。已写过的会标出来 —— 同一个角度反复发，账号会掉量。
          </p>
        </div>
        <div style={{ display: 'flex', gap: 6 }}>
          {([['open', '待写'], ['used', '已写'], ['', '全部']] as const).map(([v, l]) => (
            <span key={v} className={`chip ${filter === v ? 'on' : ''}`}
              onClick={() => setFilter(v as typeof filter)}>{l}</span>
          ))}
        </div>
      </div>

      {msg && (
        <div className={msg.ok ? 'alert alert-ok' : 'alert alert-danger'} style={{ marginBottom: 14 }}>
          {msg.text}
        </div>
      )}

      <div style={S.tools}>
        <div style={S.aiBox}>
          <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 5 }}>让 AI 想一批</div>
          <div className="mute" style={{ fontSize: 11, marginBottom: 8, lineHeight: 1.6 }}>
            会参考你们的定位、各号面向谁、以及图库里现有素材的区域和季节 ——
            配不上图的方向不会提。已在池子里的不会重复。
          </div>

          <div style={{ display: 'flex', gap: 6, marginBottom: 8, flexWrap: 'wrap' }}>
            {([
              { v: 'travel', t: '常青内容', d: '做法、经验、避坑、季节' },
              { v: 'mix', t: '一半一半', d: '常青内容 + 时事各一半' },
              { v: 'hotspot', t: '时事热点', d: '政策、行情、平台规则、社会现象' },
            ] as const).map((o) => (
              <button key={o.v} className={`chip ${focus === o.v ? 'on' : ''}`}
                title={o.d} onClick={() => setFocus(o.v)}>{o.t}</button>
            ))}
          </div>

          {focus !== 'travel' && (
            <div style={{ marginBottom: 8 }}>
              <textarea className="input" rows={3}
                style={{ resize: 'vertical', fontSize: 12, lineHeight: 1.6 }}
                placeholder={'把最近看到的新闻、公告、平台上讨论多的话题贴进来，一行一条。\n例：行业新规本月生效；某平台调整推荐规则'}
                value={news} onChange={(e) => setNews(e.target.value)} />
              <div className="mute" style={{ fontSize: 10.5, marginTop: 4, lineHeight: 1.6 }}>
                <b>AI 不能上网</b>，它只知道行业政策、市场行情、平台规则这类
                「变化慢」的大方向。这周具体发生了什么，得你贴进来它才知道。
                留空也能出题，但只会是结构性角度，不会有具体新闻。
              </div>
            </div>
          )}

          <div style={{ display: 'flex', gap: 8 }}>
            <input className="input" style={{ flex: 1 }}
              placeholder="可留空。或指定方向，例：冬季亲子、本地深度"
              value={hint} onChange={(e) => setHint(e.target.value)} />
            <button className="btn btn-primary" disabled={busy !== null} onClick={suggest}>
              {busy === 'suggest' ? '想中…' : '给我 8 个'}
            </button>
          </div>
        </div>

        <div style={S.aiBox}>
          <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 5 }}>自己记一个</div>
          <div className="mute" style={{ fontSize: 11, marginBottom: 8, lineHeight: 1.6 }}>
            客人问到的、同行发过的、临时想到的，先记下来再说。
          </div>
          <div style={{ display: 'flex', gap: 8 }}>
            <input className="input" style={{ flex: 1 }} placeholder="一句话说清楚这条要讲什么"
              value={title} onChange={(e) => setTitle(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void add() }} />
            <button className="btn" disabled={!title.trim() || busy !== null} onClick={add}>记下</button>
          </div>
        </div>
      </div>

      {loading ? (
        <div className="mute" style={{ padding: 40, textAlign: 'center' }}>载入中…</div>
      ) : !list.length ? (
        <div style={S.empty}>池子是空的。点上面「给我 8 个」试试。</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {list.map((t) => {
            const st = STATUS[t.status] ?? STATUS.idea
            return (
              <div key={t.id} style={S.card}>
                <div style={S.cardTop}>
                  <div style={S.prio} title="优先级">{t.priority}</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={S.title}>{t.title}</div>
                    {t.note && <div style={S.note}>{t.note}</div>}
                    <div style={S.meta}>
                      <span style={{ ...S.badge, color: st.color, background: st.bg }}>{st.label}</span>
                      <span className="mute" style={{ fontSize: 11 }}>{SOURCE[t.source] ?? t.source}</span>
                      {t.region && <span style={S.tag}>{t.region}</span>}
                      {t.season && <span style={S.tag}>{t.season}</span>}
                    </div>
                  </div>
                </div>
                <div style={S.actions}>
                  {t.content_id ? (
                    <Link className="btn btn-sm" href={`/content/${t.content_id}`}>打开已写的内容</Link>
                  ) : (
                    <button className="btn btn-sm btn-primary" disabled={busy !== null}
                      onClick={() => use(t)}>
                      {busy === t.id ? '建中…' : '写这条'}
                    </button>
                  )}
                  <select className="input" style={S.sel} value={t.status}
                    onChange={(e) => void patch(t.id, { status: e.target.value })}>
                    {Object.entries(STATUS).map(([v, s]) =>
                      <option key={v} value={v}>{s.label}</option>)}
                  </select>
                  <select className="input" style={S.sel} value={t.priority}
                    onChange={(e) => void patch(t.id, { priority: Number(e.target.value) })}>
                    {[5, 4, 3, 2, 1].map((p) => <option key={p} value={p}>优先级 {p}</option>)}
                  </select>
                  <div style={{ flex: 1 }} />
                  {!t.content_id && (
                    <button style={S.del} disabled={busy !== null}
                      onClick={() => remove(t.id)}>删除</button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  head: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 20, marginBottom: 16 },
  h1: { fontSize: 20, fontWeight: 700 },
  tools: { display: 'grid', gridTemplateColumns: '1.3fr 1fr', gap: 12, marginBottom: 18 },
  aiBox: { background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: 14 },
  card: { background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: 12 },
  cardTop: { display: 'flex', gap: 12, alignItems: 'flex-start' },
  prio: {
    width: 26, height: 26, borderRadius: 6, background: 'var(--bg)',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: 13, fontWeight: 700, color: 'var(--accent)', flexShrink: 0,
  },
  title: { fontSize: 14, fontWeight: 600, lineHeight: 1.45 },
  note: { fontSize: 12, color: 'var(--mute)', lineHeight: 1.7, marginTop: 4 },
  meta: { display: 'flex', gap: 7, alignItems: 'center', marginTop: 7, flexWrap: 'wrap' },
  badge: { fontSize: 11, padding: '2px 7px', borderRadius: 4, fontWeight: 600 },
  tag: { fontSize: 11, color: 'var(--accent)', background: 'var(--bg)', padding: '2px 7px', borderRadius: 4 },
  actions: { display: 'flex', gap: 6, alignItems: 'center', marginTop: 10, flexWrap: 'wrap' },
  sel: { maxWidth: 104, height: 28, fontSize: 12, padding: '0 8px' },
  del: {
    fontSize: 11, color: '#b4442e', background: 'transparent',
    border: '1px solid var(--line)', borderRadius: 4, padding: '4px 9px', cursor: 'pointer',
  },
  empty: { padding: 56, textAlign: 'center', color: 'var(--mute)', background: 'var(--panel)', border: '1px dashed var(--line)', borderRadius: 10 },
}
