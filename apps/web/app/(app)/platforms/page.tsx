'use client'

// ============================================================
// 平台与规格
//
// 「上哪个平台」是运营决定，不该每次都排到发版队列里 ——
// 所以平台在这里自助增删改，加完账号页就能选。
//
// 一个平台可以有多条规格（形态）：小红书图文一条、以后要发视频封面
// 再加一条。出图尺寸、单条几张、文案长度上限都跟着规格走。
// ============================================================
import { useEffect, useState } from 'react'
import { useReadFeedback, ReadFeedback, checkedRead } from '../read-feedback'

interface Spec {
  id: string
  platform: string; platform_label: string | null
  form: string; label: string
  width: number; height: number; aspect_ratio: string
  max_images: number | null; caption_limit: number | null; hashtag_limit: number | null
  layout_mode: string; enabled: boolean; sort_order: number
  account_count: number
}

const MODE_LABEL: Record<string, string> = {
  vertical: '竖版（图文轮播）',
  square: '方版',
  horizontal: '横版',
  fullscreen: '满幅（Story / 短视频封面）',
}

// 常见平台的现成参数，省得每次去查
const PRESETS = [
  { platform: 'tiktok', platform_label: 'TikTok', form: 'story', label: 'TikTok 竖屏',
    width: 1080, height: 1920, layout_mode: 'fullscreen', max_images: 2, caption_limit: 2200 },
  { platform: 'douyin', platform_label: '抖音', form: 'story', label: '抖音 竖屏',
    width: 1080, height: 1920, layout_mode: 'fullscreen', max_images: 2, caption_limit: 1000 },
  { platform: 'weibo', platform_label: '微博', form: 'carousel', label: '微博 图文',
    width: 1080, height: 1350, layout_mode: 'vertical', max_images: 9, caption_limit: 2000 },
  { platform: 'youtube', platform_label: 'YouTube', form: 'thumbnail', label: 'YouTube 封面',
    width: 1280, height: 720, layout_mode: 'horizontal', max_images: 1, caption_limit: 5000 },
  { platform: 'x', platform_label: 'X', form: 'single', label: 'X 图文',
    width: 1600, height: 900, layout_mode: 'horizontal', max_images: 4, caption_limit: 280 },
]

type Draft = {
  platform: string; platform_label: string; form: string; label: string
  width: number; height: number; layout_mode: string
  max_images: number; caption_limit: number; hashtag_limit: number
}
const EMPTY: Draft = {
  platform: '', platform_label: '', form: 'carousel', label: '',
  width: 1080, height: 1350, layout_mode: 'vertical',
  max_images: 9, caption_limit: 1000, hashtag_limit: 10,
}

export default function PlatformsPage() {
  const {read,failed}=useReadFeedback()
  const [specs, setSpecs] = useState<Spec[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [adding, setAdding] = useState(false)
  const [d, setD] = useState<Draft>(EMPTY)
  const [edits, setEdits] = useState<Record<string, Partial<Spec>>>({})

  useEffect(() => { void load() }, [])

  async function load() {
    setLoading(true)
    await read(async()=>{try{
    const j = await checkedRead('/api/platform-specs')
    setSpecs(j.specs ?? []); setEdits({}); setLoading(false)
    }finally{setLoading(false)}})
  }

  const v = <K extends keyof Spec>(s: Spec, k: K): Spec[K] =>
    (edits[s.id]?.[k] ?? s[k]) as Spec[K]
  const set = (id: string, p: Partial<Spec>) =>
    setEdits({ ...edits, [id]: { ...edits[id], ...p } })

  async function saveOne(s: Spec) {
    const p = edits[s.id]
    if (!p) return
    setBusy(true); setMsg(null)
    const r = await fetch('/api/platform-specs', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id: s.id, ...p }),
    })
    setBusy(false)
    if (!r.ok) { setMsg({ ok: false, text: (await r.json()).error ?? '保存失败' }); return }
    setMsg({ ok: true, text: '已保存' }); await load()
  }

  async function create() {
    setBusy(true); setMsg(null)
    const r = await fetch('/api/platform-specs', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(d),
    })
    setBusy(false)
    if (!r.ok) { setMsg({ ok: false, text: (await r.json()).error ?? '添加失败' }); return }
    setMsg({ ok: true, text: `已加好「${d.label}」，去账号页就能选它建号了` })
    setD(EMPTY); setAdding(false); await load()
  }

  async function remove(s: Spec) {
    setBusy(true); setMsg(null)
    const r = await fetch(`/api/platform-specs?id=${s.id}`, { method: 'DELETE' })
    setBusy(false)
    if (!r.ok) { setMsg({ ok: false, text: (await r.json()).error ?? '删除失败' }); return }
    await load()
  }

  // 按平台分组，和账号页一个视觉逻辑
  const groups = (() => {
    const g = new Map<string, Spec[]>()
    for (const s of specs) g.set(s.platform, [...(g.get(s.platform) ?? []), s])
    return [...g.entries()]
  })()

  return (
    <div>
      <ReadFeedback failed={failed} retry={()=>void load()}/>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 12, marginBottom: 16 }}>
        <div style={{ flex: 1 }}>
          <h1 style={S.h1}>平台与规格</h1>
          <p className="mute" style={{ fontSize: 13, marginTop: 4, lineHeight: 1.6 }}>
            这里决定<b>能往哪些平台发、出图什么尺寸</b>。加好平台后，去「账号」页就能在它下面建号。
            一个平台可以有多条规格 —— 比如图文一条、Story 一条，各自尺寸不同。
          </p>
        </div>
        <button className="btn btn-primary" onClick={() => setAdding(!adding)}>
          {adding ? '收起' : '+ 加平台'}
        </button>
      </div>

      {msg && (
        <div className={msg.ok ? 'alert alert-ok' : 'alert alert-danger'} style={{ marginBottom: 14 }}>
          {msg.text}
        </div>
      )}

      {adding && (
        <div style={{ ...S.card, marginBottom: 18 }}>
          <div style={S.label}>先套一个现成的，再改（也可以完全自己填）</div>
          <div style={{ display: 'flex', gap: 7, flexWrap: 'wrap', marginBottom: 14 }}>
            {PRESETS.map((p) => (
              <button key={p.platform} style={S.preset}
                onClick={() => setD({ ...EMPTY, ...p, hashtag_limit: 10 })}>
                {p.platform_label}
              </button>
            ))}
          </div>

          <div style={S.formGrid}>
            <Field label="平台名称" hint="显示用，例如 TikTok">
              <input className="input" value={d.platform_label}
                onChange={(e) => setD({ ...d, platform_label: e.target.value })} />
            </Field>
            <Field label="平台代号" hint="小写英文，建号后不可改">
              <input className="input" value={d.platform} placeholder="tiktok"
                onChange={(e) => setD({ ...d, platform: e.target.value })} />
            </Field>
            <Field label="规格名称" hint="这条规格叫什么，例如「TikTok 竖屏」">
              <input className="input" value={d.label}
                onChange={(e) => setD({ ...d, label: e.target.value })} />
            </Field>
            <Field label="形态代号" hint="同平台多条规格靠它区分：carousel / story…">
              <input className="input" value={d.form}
                onChange={(e) => setD({ ...d, form: e.target.value })} />
            </Field>
            <Field label="出图尺寸" hint="比例会自动算好">
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input className="input" type="number" style={{ width: 88 }} value={d.width}
                  onChange={(e) => setD({ ...d, width: Number(e.target.value) })} />
                <span className="mute">×</span>
                <input className="input" type="number" style={{ width: 88 }} value={d.height}
                  onChange={(e) => setD({ ...d, height: Number(e.target.value) })} />
              </div>
            </Field>
            <Field label="版面模式" hint="决定用哪套页面来排版">
              <select className="input" value={d.layout_mode}
                onChange={(e) => setD({ ...d, layout_mode: e.target.value })}>
                {Object.entries(MODE_LABEL).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
              </select>
            </Field>
            <Field label="单条最多几张图" hint="超出的页不会出">
              <input className="input" type="number" value={d.max_images}
                onChange={(e) => setD({ ...d, max_images: Number(e.target.value) })} />
            </Field>
            <Field label="正文字数上限" hint="写文案时按它裁">
              <input className="input" type="number" value={d.caption_limit}
                onChange={(e) => setD({ ...d, caption_limit: Number(e.target.value) })} />
            </Field>
            <Field label="话题标签上限" hint="生成几个 #标签">
              <input className="input" type="number" value={d.hashtag_limit}
                onChange={(e) => setD({ ...d, hashtag_limit: Number(e.target.value) })} />
            </Field>
          </div>

          <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
            <button className="btn btn-primary" disabled={busy} onClick={create}>
              {busy ? '添加中…' : '添加'}
            </button>
            <button className="btn btn-ghost" onClick={() => { setAdding(false); setD(EMPTY) }}>取消</button>
          </div>
        </div>
      )}

      {loading ? (
        <div className="mute" style={{ padding: 40, textAlign: 'center' }}>载入中…</div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
          {groups.map(([plat, list]) => (
            <div key={plat}>
              <div style={S.groupHead}>
                <b style={{ fontSize: 14 }}>{list[0].platform_label ?? plat}</b>
                <span style={S.groupCount}>{list.length} 条规格 · 代号 {plat}</span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {list.map((s) => {
                  const on = v(s, 'enabled')
                  const changed = Boolean(edits[s.id])
                  return (
                    <div key={s.id} style={{ ...S.card, opacity: on ? 1 : 0.55 }}>
                      <div style={S.row}>
                        <input className="input" style={{ maxWidth: 190, fontWeight: 600 }}
                          value={v(s, 'label')} onChange={(e) => set(s.id, { label: e.target.value })} />
                        <span style={S.tag}>{s.form}</span>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                          <input className="input" type="number" style={{ width: 82 }}
                            value={v(s, 'width')} onChange={(e) => set(s.id, { width: Number(e.target.value) })} />
                          <span className="mute">×</span>
                          <input className="input" type="number" style={{ width: 82 }}
                            value={v(s, 'height')} onChange={(e) => set(s.id, { height: Number(e.target.value) })} />
                          <span style={S.tag}>{s.aspect_ratio}</span>
                        </div>
                        <select className="input" style={{ maxWidth: 200, height: 32, fontSize: 12 }}
                          value={v(s, 'layout_mode')}
                          onChange={(e) => set(s.id, { layout_mode: e.target.value })}>
                          {Object.entries(MODE_LABEL).map(([k, t]) => <option key={k} value={k}>{t}</option>)}
                        </select>
                        <div style={{ flex: 1 }} />
                        <label style={S.check}>
                          <input type="checkbox" checked={on}
                            onChange={(e) => set(s.id, { enabled: e.target.checked })} />
                          <span style={{ fontSize: 12 }}>启用</span>
                        </label>
                      </div>

                      <div style={S.row}>
                        <span className="mute" style={{ fontSize: 11 }}>单条最多</span>
                        <input className="input" type="number" style={{ width: 70 }}
                          value={v(s, 'max_images') ?? 9}
                          onChange={(e) => set(s.id, { max_images: Number(e.target.value) })} />
                        <span className="mute" style={{ fontSize: 11 }}>张图 · 正文上限</span>
                        <input className="input" type="number" style={{ width: 84 }}
                          value={v(s, 'caption_limit') ?? 1000}
                          onChange={(e) => set(s.id, { caption_limit: Number(e.target.value) })} />
                        <span className="mute" style={{ fontSize: 11 }}>字 · 标签</span>
                        <input className="input" type="number" style={{ width: 62 }}
                          value={v(s, 'hashtag_limit') ?? 10}
                          onChange={(e) => set(s.id, { hashtag_limit: Number(e.target.value) })} />
                        <span className="mute" style={{ fontSize: 11 }}>个</span>
                        <div style={{ flex: 1 }} />
                        <span className="mute" style={{ fontSize: 11.5 }}>
                          {s.account_count ? `${s.account_count} 个号在用` : '还没有号在用'}
                        </span>
                        {changed && (
                          <button className="btn btn-primary" style={S.mini} disabled={busy}
                            onClick={() => saveOne(s)}>保存</button>
                        )}
                        <button style={S.del} disabled={busy || s.account_count > 0}
                          title={s.account_count ? '还有号在用，先改挂别的规格或停用它' : '删除'}
                          onClick={() => remove(s)}>删除</button>
                      </div>
                    </div>
                  )
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function Field({ label, hint, children }: { label: string; hint: string; children: React.ReactNode }) {
  return (
    <div>
      <label style={S.label}>{label}</label>
      {children}
      <div className="mute" style={{ fontSize: 10.5, marginTop: 3 }}>{hint}</div>
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  h1: { fontSize: 20, fontWeight: 700, margin: 0 },
  card: { background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: 14 },
  row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 8 },
  formGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(200px,1fr))', gap: 12 },
  label: { display: 'block', fontSize: 11, color: 'var(--mute)', marginBottom: 4 },
  groupHead: {
    display: 'flex', alignItems: 'center', gap: 9, marginBottom: 9,
    paddingBottom: 7, borderBottom: '1px solid var(--line)',
  },
  groupCount: { fontSize: 11.5, color: 'var(--mute)' },
  tag: {
    fontSize: 11, padding: '3px 7px', borderRadius: 5,
    background: 'var(--bg)', border: '1px solid var(--line)', color: 'var(--mute)',
  },
  preset: {
    fontSize: 12, padding: '6px 12px', borderRadius: 7, cursor: 'pointer',
    border: '1px solid var(--line)', background: 'var(--bg)', color: 'inherit',
  },
  check: { display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' },
  mini: { height: 28, fontSize: 12, padding: '0 12px' },
  del: {
    fontSize: 12, padding: '5px 10px', borderRadius: 6, cursor: 'pointer',
    border: '1px solid var(--line)', background: 'transparent', color: 'var(--mute)',
  },
}
