'use client'

// ============================================================
// 文案资料
//
// 这些内容会拼进每一次 AI 生成的系统提示词里。
// 改完即时生效，不用重新部署 —— 它决定了所有文案的口径。
// ============================================================
import { useEffect, useState } from 'react'
import { useReadFeedback, ReadFeedback, checkedRead } from '../read-feedback'

interface Block {
  id: string
  key: string
  label: string
  hint: string | null
  content: string
  use_for: string[]
  enabled: boolean
  sort_order: number
}

const TOPICS: { v: string; l: string }[] = [
  { v: 'compare', l: '对比型' },
  { v: 'pitfall', l: '避坑型' },
  { v: 'checklist', l: '清单型' },
  { v: 'case', l: '案例型' },
  { v: 'proof', l: '实力展示' },
  { v: 'timely', l: '时效热点' },
  { v: 'brand', l: '品牌宣传' },
]

export default function CopyBlocksPage() {
  const {read,failed}=useReadFeedback()
  const [blocks, setBlocks] = useState<Block[]>([])
  const [edits, setEdits] = useState<Record<string, Partial<Block>>>({})
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [newLabel, setNewLabel] = useState('')

  useEffect(() => { void load() }, [])

  async function load() {
    setLoading(true)
    await read(async()=>{try{
    const j = await checkedRead('/api/copy-blocks')
    setBlocks(j.blocks ?? [])
    setEdits({})
    }finally{setLoading(false)}})
  }

  const val = <K extends keyof Block>(b: Block, k: K): Block[K] =>
    (edits[b.id]?.[k] ?? b[k]) as Block[K]

  const set = (id: string, patch: Partial<Block>) =>
    setEdits({ ...edits, [id]: { ...edits[id], ...patch } })

  async function save() {
    const list = Object.entries(edits).map(([id, p]) => ({ id, ...p }))
    if (!list.length) return
    setBusy(true); setMsg(null)
    const r = await fetch('/api/copy-blocks', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ blocks: list }),
    })
    setBusy(false)
    if (!r.ok) { setMsg({ ok: false, text: (await r.json()).error ?? '保存失败' }); return }
    setMsg({ ok: true, text: `已保存 ${list.length} 段，下一次生成即生效` })
    await load()
  }

  async function add() {
    if (!newLabel.trim()) return
    setBusy(true)
    await fetch('/api/copy-blocks', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ label: newLabel.trim() }),
    })
    setNewLabel(''); setBusy(false); await load()
  }

  async function remove(b: Block) {
    if (!b.key.startsWith('custom_')) return
    setBusy(true)
    await fetch(`/api/copy-blocks?id=${b.id}`, { method: 'DELETE' })
    setBusy(false); await load()
  }

  const dirty = Object.keys(edits).length

  return (
    <div>
      <ReadFeedback failed={failed} retry={()=>void load()}/>
      <div style={S.head}>
        <div>
          <h1 style={S.h1}>文案资料</h1>
          <p className="mute" style={{ fontSize: 13, marginTop: 4, lineHeight: 1.6 }}>
            这些内容会拼进每一次 AI 生成的提示词。写得越具体，出来的文案越像你们自己说的话。
            改完即时生效。
          </p>
        </div>
        <button className="btn btn-primary" disabled={!dirty || busy} onClick={save}>
          {busy ? '保存中…' : dirty ? `保存 ${dirty} 处改动` : '已保存'}
        </button>
      </div>

      {msg && (
        <div className={msg.ok ? 'alert alert-ok' : 'alert alert-danger'} style={{ marginBottom: 14 }}>
          {msg.text}
        </div>
      )}

      {loading ? (
        <div className="mute" style={{ padding: 40, textAlign: 'center' }}>载入中…</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          {blocks.map((b) => {
            const uf = val(b, 'use_for') ?? []
            const on = val(b, 'enabled')
            return (
              <div key={b.id} style={{ ...S.card, opacity: on ? 1 : 0.55 }}>
                <div style={S.cardHead}>
                  <strong style={{ fontSize: 14 }}>{b.label}</strong>
                  {b.key === 'taboo' && <span style={S.redTag}>硬性红线</span>}
                  <div style={{ flex: 1 }} />
                  <label style={S.check}>
                    <input type="checkbox" checked={on}
                      onChange={(e) => set(b.id, { enabled: e.target.checked })} />
                    <span style={{ fontSize: 12 }}>启用</span>
                  </label>
                  {b.key.startsWith('custom_') && (
                    <button style={S.del} onClick={() => remove(b)}>删除</button>
                  )}
                </div>
                {b.hint && <div style={S.hint}>{b.hint}</div>}

                <textarea
                  className="input" rows={4}
                  style={{ resize: 'vertical', lineHeight: 1.7, fontSize: 13 }}
                  value={val(b, 'content') ?? ''}
                  placeholder="留空则这一段不会进入提示词"
                  onChange={(e) => set(b.id, { content: e.target.value })}
                />

                <div style={S.scope}>
                  <span className="mute" style={{ fontSize: 11 }}>用于：</span>
                  <span
                    className={`chip ${uf.length === 0 ? 'on' : ''}`}
                    onClick={() => set(b.id, { use_for: [] })}
                  >全部任务</span>
                  {TOPICS.map((t) => (
                    <span key={t.v}
                      className={`chip ${uf.includes(t.v) ? 'on' : ''}`}
                      onClick={() => set(b.id, {
                        use_for: uf.includes(t.v) ? uf.filter((x) => x !== t.v) : [...uf, t.v],
                      })}
                    >{t.l}</span>
                  ))}
                </div>
              </div>
            )
          })}

          <div style={{ ...S.card, display: 'flex', gap: 8, alignItems: 'center' }}>
            <input className="input" style={{ maxWidth: 260 }}
              placeholder="新增一段资料，例：客户常见顾虑"
              value={newLabel} onChange={(e) => setNewLabel(e.target.value)} />
            <button className="btn" disabled={!newLabel.trim() || busy} onClick={add}>添加</button>
          </div>
        </div>
      )}
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  head: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 20, marginBottom: 20 },
  h1: { fontSize: 20, fontWeight: 700 },
  card: {
    background: 'var(--panel)', border: '1px solid var(--line)',
    borderRadius: 10, padding: 16,
  },
  cardHead: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 6 },
  redTag: { fontSize: 11, color: '#b4442e', background: '#fbeae6', padding: '2px 7px', borderRadius: 4 },
  hint: { fontSize: 11, color: 'var(--mute)', marginBottom: 8, lineHeight: 1.6 },
  check: { display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' },
  del: {
    fontSize: 11, color: '#b4442e', background: 'transparent',
    border: '1px solid var(--line)', borderRadius: 4, padding: '3px 8px', cursor: 'pointer',
  },
  scope: { display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center', marginTop: 10 },
}
