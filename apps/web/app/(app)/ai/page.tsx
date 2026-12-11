'use client'

// ============================================================
// AI 模型分工
//
// 按用途分开配：打标要能读图、起草要长文能力、正文要语感、
// 转译要跨语言 —— 对模型的要求和成本完全不同。
//
// 三项都可留空，留空就走「系统配置 → AI 模型」的全局值。
// 所以现在一把 key 走天下也成立，以后想按能力和成本拆开
// 再各配各的，不用改代码。
// ============================================================
import { useCallback, useEffect, useState } from 'react'
import { useReadFeedback, ReadFeedback } from '../read-feedback'
import Link from 'next/link'

interface Profile {
  id: string
  purpose: string
  label: string
  hint: string | null
  base_url: string | null
  model: string | null
  temperature: number | null
  max_tokens: number | null
  enabled: boolean
  has_key: boolean
  usage: { tokens: number; calls: number }
}

export default function AiPage() {
  const {read,failed}=useReadFeedback()
  const [list, setList] = useState<Profile[]>([])
  const [edits, setEdits] = useState<Record<string, Partial<Profile> & { api_key?: string }>>({})
  const [loading, setLoading] = useState(true)
  const [forbidden, setForbidden] = useState(false)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async () => {
    setLoading(true)
    await read(async()=>{try{
    const r = await fetch('/api/ai-profiles')
    if (r.status === 403) { setForbidden(true); setLoading(false); return }
    const j = await r.json()
    if(!r.ok)throw new Error('读取失败')
    setList(j.profiles ?? []); setEdits({}); setLoading(false)
    }finally{setLoading(false)}})
  }, [read])
  useEffect(() => { void load() }, [load])

  const v = <K extends keyof Profile>(p: Profile, k: K): Profile[K] =>
    (edits[p.id]?.[k] ?? p[k]) as Profile[K]
  const set = (id: string, patch: Partial<Profile> & { api_key?: string }) =>
    setEdits({ ...edits, [id]: { ...edits[id], ...patch } })

  async function save() {
    const items = Object.entries(edits).map(([id, p]) => ({ id, ...p }))
    if (!items.length) return
    setBusy(true); setMsg(null)
    const r = await fetch('/api/ai-profiles', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ profiles: items }),
    })
    const j = await r.json().catch(() => ({})); setBusy(false)
    if (!r.ok) { setMsg({ ok: false, text: j.error ?? '保存失败' }); return }
    setMsg({ ok: true, text: `已保存 ${j.updated} 项，下次调用即生效` })
    await load()
  }

  async function clearKey(id: string) {
    setBusy(true)
    await fetch(`/api/ai-profiles?id=${id}`, { method: 'DELETE' })
    setBusy(false); setMsg({ ok: true, text: '已清除，这一项回落到全局密钥' }); await load()
  }

  if (forbidden) {
    return (
      <div style={{ padding: 56, textAlign: 'center' }}>
        <div style={{ fontSize: 30, marginBottom: 12 }}>◇</div>
        <div style={{ fontWeight: 600, marginBottom: 8 }}>只有管理员能配模型</div>
        <div className="mute" style={{ fontSize: 13 }}>这里能填 API 密钥。</div>
      </div>
    )
  }

  const dirty = Object.keys(edits).length
  const totalTokens = list.reduce((n, p) => n + p.usage.tokens, 0)

  return (
    <div style={{ maxWidth: 900 }}>
      <ReadFeedback failed={failed} retry={()=>void load()}/>
      <div style={S.head}>
        <div>
          <h1 style={S.h1}>AI 模型分工</h1>
          <p className="mute" style={{ fontSize: 13, marginTop: 4, lineHeight: 1.7 }}>
            每一项都可以留空 —— 留空就走
            <Link href="/settings" style={{ color: 'var(--accent)' }}>系统配置</Link>
            里的全局地址、密钥和模型。现在一把 key 走天下没问题，
            以后想给贵的环节换好模型、给量大的换便宜的，在这里单独配即可。
          </p>
        </div>
        <button className="btn btn-primary" disabled={!dirty || busy} onClick={save}>
          {busy ? '保存中…' : dirty ? `保存 ${dirty} 项` : '已保存'}
        </button>
      </div>

      {msg && (
        <div className={msg.ok ? 'alert alert-ok' : 'alert alert-danger'} style={{ marginBottom: 12 }}>
          {msg.text}
        </div>
      )}

      {loading ? (
        <div className="mute" style={{ padding: 40, textAlign: 'center' }}>载入中…</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {list.map((p) => {
            const share = totalTokens ? (p.usage.tokens / totalTokens) * 100 : 0
            const on = v(p, 'enabled')
            return (
              <div key={p.id} style={{ ...S.card, opacity: on ? 1 : 0.55 }}>
                <div style={S.cardHead}>
                  <span style={{ fontSize: 14, fontWeight: 700 }}>{p.label}</span>
                  <code style={S.code}>{p.purpose}</code>
                  {p.usage.calls > 0 && (
                    <span style={S.usage}>
                      30 天 {p.usage.calls} 次 · {p.usage.tokens.toLocaleString()} token
                      {share >= 5 && <b style={{ marginLeft: 5 }}>占 {share.toFixed(0)}%</b>}
                    </span>
                  )}
                  <div style={{ flex: 1 }} />
                  <label style={S.check}>
                    <input type="checkbox" checked={on}
                      onChange={(e) => set(p.id, { enabled: e.target.checked })} />
                    <span style={{ fontSize: 12 }}>用独立配置</span>
                  </label>
                </div>
                {p.hint && <div style={S.hint}>{p.hint}</div>}

                <div style={S.grid}>
                  <div style={{ gridColumn: 'span 2' }}>
                    <label style={S.label}>模型名<span className="mute">　留空用全局</span></label>
                    <input className="input" placeholder="留空 = 跟随全局"
                      value={v(p, 'model') ?? ''}
                      onChange={(e) => set(p.id, { model: e.target.value })} />
                  </div>
                  <div>
                    <label style={S.label}>温度<span className="mute">　留空用默认</span></label>
                    <input className="input" type="number" step="0.1" min="0" max="2"
                      placeholder="0.3–0.9"
                      value={v(p, 'temperature') ?? ''}
                      onChange={(e) => set(p.id, {
                        temperature: e.target.value === '' ? null : Number(e.target.value),
                      })} />
                  </div>
                  <div>
                    <label style={S.label}>最大输出</label>
                    <input className="input" type="number" min="256" step="256" placeholder="留空用默认"
                      value={v(p, 'max_tokens') ?? ''}
                      onChange={(e) => set(p.id, {
                        max_tokens: e.target.value === '' ? null : Number(e.target.value),
                      })} />
                  </div>
                </div>

                <details style={S.fold}>
                  <summary style={S.summary}>
                    单独用别的服务商
                    {(p.base_url || p.has_key) && <span style={S.on}>已配</span>}
                  </summary>
                  <div style={{ ...S.grid, marginTop: 10 }}>
                    <div style={{ gridColumn: 'span 2' }}>
                      <label style={S.label}>API 地址</label>
                      <input className="input" placeholder="留空 = 跟随全局"
                        value={v(p, 'base_url') ?? ''}
                        onChange={(e) => set(p.id, { base_url: e.target.value })} />
                    </div>
                    <div style={{ gridColumn: 'span 2' }}>
                      <label style={S.label}>
                        API 密钥
                        {p.has_key && <span style={S.on}>已配置 · 留空则不修改</span>}
                      </label>
                      <div style={{ display: 'flex', gap: 6 }}>
                        <input className="input" type="password" placeholder={p.has_key ? '已配置' : '留空 = 跟随全局'}
                          value={edits[p.id]?.api_key ?? ''}
                          onChange={(e) => set(p.id, { api_key: e.target.value })} />
                        {p.has_key && (
                          <button className="btn btn-sm" disabled={busy}
                            onClick={() => clearKey(p.id)}>清除</button>
                        )}
                      </div>
                    </div>
                  </div>
                </details>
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
  card: { background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: 14 },
  cardHead: { display: 'flex', alignItems: 'center', gap: 9, flexWrap: 'wrap', marginBottom: 4 },
  code: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 10.5, color: 'var(--mute)' },
  usage: { fontSize: 11, color: 'var(--mute)', background: 'var(--bg)', padding: '2px 7px', borderRadius: 4 },
  hint: { fontSize: 11, color: 'var(--mute)', lineHeight: 1.6, marginBottom: 10 },
  check: { display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 10 },
  label: { display: 'block', fontSize: 11, fontWeight: 600, marginBottom: 4 },
  fold: { marginTop: 10, borderTop: '1px solid var(--line)', paddingTop: 8 },
  summary: { fontSize: 11.5, color: 'var(--mute)', cursor: 'pointer' },
  on: { fontSize: 10.5, color: 'var(--accent)', marginLeft: 6 },
}
