'use client'

// ============================================================
// 版式模板
//
// 页序是数据不是代码：改这里不用重新部署。
// 系统母版只读 —— 要改先复制一份，否则母版升级会覆盖你的改动。
// ============================================================
import { useCallback, useEffect, useState } from 'react'
import { useReadFeedback, ReadFeedback, checkedRead } from '../read-feedback'

interface PageDef { type: string; from?: string; vs?: boolean }
interface Field { key: string; label: string; type: string }
interface Tpl {
  id: string
  tenant_id: string | null
  name: string
  topic_type: string
  page_count: number
  enabled: boolean
  is_customized: boolean
  field_schema: Field[]
  spec: { pages?: Record<string, PageDef[]> }
  color_scheme: Record<string, string>
  version: number
}

const MODES: { k: string; l: string; hint: string }[] = [
  { k: 'vertical', l: '竖版 3:4 / 4:5', hint: '小红书、IG 轮播' },
  { k: 'square', l: '方版 1:1', hint: '通用' },
  { k: 'horizontal', l: '横版 1.91:1', hint: 'Facebook，左图右文' },
  { k: 'fullscreen', l: '全屏 9:16', hint: 'Story，通常只出封面' },
]
const TYPES: { k: string; l: string; needFrom: boolean }[] = [
  { k: 'cover', l: '封面', needFrom: false },
  { k: 'split', l: '图文页', needFrom: true },
  { k: 'stat', l: '数据页', needFrom: false },
  { k: 'cta', l: '引导页', needFrom: false },
]

const TOPIC_LABEL: Record<string, string> = {
  compare: '对比型', pitfall: '避坑型', checklist: '清单型',
  case: '案例型', proof: '实证型', timely: '时效型', brand: '品牌宣传',
}

export default function TemplatesPage() {
  const {read,failed}=useReadFeedback()
  const [list, setList] = useState<Tpl[]>([])
  const [cur, setCur] = useState<Tpl | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)

  const load = useCallback(async (keep?: string) => {
    setLoading(true)
    await read(async()=>{try{
    // 管理页要看到停用的版式才能重新启用
    const j = await checkedRead('/api/templates?all=1')
    const arr: Tpl[] = j.templates ?? []
    setList(arr)
    const pick = arr.find((t) => t.id === keep) ?? arr[0] ?? null
    if (pick) {
      const d = await checkedRead(`/api/templates/${pick.id}`)
      setCur(d.template ?? null)
    } else setCur(null)
    }finally{setLoading(false)}})
  }, [read])
  useEffect(() => { void load() }, [load])

  async function open(id: string) {
    await read(async()=>{
    const d = await checkedRead(`/api/templates/${id}`)
    setCur(d.template ?? null); setMsg(null)
    })
  }

  const readonly = cur?.tenant_id === null

  async function fork() {
    if (!cur) return
    setBusy(true)
    const r = await fetch(`/api/templates/${cur.id}`, { method: 'POST' })
    const j = await r.json(); setBusy(false)
    if (!r.ok) { setMsg({ ok: false, text: j.error ?? '复制失败' }); return }
    setMsg({ ok: true, text: '已复制一份，现在可以改了' })
    await load(j.id)
  }

  async function remove() {
    if (!cur || readonly) return
    setBusy(true); setMsg(null)
    const r = await fetch(`/api/templates/${cur.id}`, { method: 'DELETE' })
    const j = await r.json().catch(() => ({})); setBusy(false)
    if (!r.ok) { setMsg({ ok: false, text: j.error ?? '删除失败' }); return }
    setMsg({ ok: true, text: '已删除' })
    setCur(null); await load()
  }

  /** 停用/启用是单独一个动作，不用先改再点保存 —— 这是最常用的操作 */
  async function toggle(t: Tpl) {
    if (t.tenant_id === null) {
      setMsg({ ok: false, text: '系统母版不能停用，复制一份改副本' })
      return
    }
    setBusy(true)
    await fetch(`/api/templates/${t.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: !t.enabled }),
    })
    setBusy(false); await load(t.id)
  }

  async function save(patch: Partial<Tpl>) {
    if (!cur) return
    setBusy(true); setMsg(null)
    const r = await fetch(`/api/templates/${cur.id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(patch),
    })
    const j = await r.json().catch(() => ({})); setBusy(false)
    if (!r.ok) { setMsg({ ok: false, text: j.error ?? '保存失败' }); return }
    setMsg({ ok: true, text: '已保存，下次渲染即生效' })
    await load(cur.id)
  }

  function editPages(mode: string, fn: (defs: PageDef[]) => PageDef[]) {
    if (!cur) return
    const pages = { ...(cur.spec?.pages ?? {}) }
    pages[mode] = fn([...(pages[mode] ?? [])])
    setCur({ ...cur, spec: { ...cur.spec, pages } })
  }

  // split 页要指定取哪段数据；能作为数据源的是列表和分组字段
  const sources = (cur?.field_schema ?? [])
    .filter((f) => ['list', 'group'].includes(f.type))
    .map((f) => f.key)

  return (
    <div>
      <ReadFeedback failed={failed} retry={()=>void load(cur?.id)}/>
      <div style={S.head}>
        <div>
          <h1 style={S.h1}>版式模板</h1>
          <p className="mute" style={{ fontSize: 13, marginTop: 4, lineHeight: 1.6 }}>
            页序是数据不是代码，改完下次渲染即生效、不用重新部署。
            系统母版只读 —— 要改先复制一份。
          </p>
        </div>
      </div>

      {msg && (
        <div className={msg.ok ? 'alert alert-ok' : 'alert alert-danger'} style={{ marginBottom: 14 }}>
          {msg.text}
        </div>
      )}

      {loading ? (
        <div className="mute" style={{ padding: 40, textAlign: 'center' }}>载入中…</div>
      ) : (
        <div style={S.cols}>
          <div style={S.side}>
            {list.map((t) => (
              <div key={t.id} style={{ ...S.item, ...(cur?.id === t.id ? S.itemOn : {}), opacity: t.enabled ? 1 : 0.55 }}>
                <button style={S.itemMain} onClick={() => open(t.id)}>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{t.name}</div>
                  <div className="mute" style={{ fontSize: 11, marginTop: 2 }}>
                    {t.tenant_id === null ? '系统母版' : '我的副本'} · {TOPIC_LABEL[t.topic_type] ?? t.topic_type}
                  </div>
                </button>
                {t.tenant_id !== null && (
                  <button style={{ ...S.toggle, ...(t.enabled ? S.toggleOn : {}) }}
                    disabled={busy} title={t.enabled ? '点击停用' : '点击启用'}
                    onClick={() => toggle(t)}>
                    {t.enabled ? '启用中' : '已停用'}
                  </button>
                )}
              </div>
            ))}
          </div>

          {!cur ? (
            <div style={S.empty}>没有版式</div>
          ) : (
            <div style={S.main}>
              <div style={S.mainHead}>
                <input className="input" style={{ maxWidth: 260, fontWeight: 600 }}
                  value={cur.name} disabled={readonly}
                  onChange={(e) => setCur({ ...cur, name: e.target.value })} />
                <span className="mute" style={{ fontSize: 11 }}>v{cur.version}</span>
                <div style={{ flex: 1 }} />
                {readonly ? (
                  <button className="btn btn-primary" disabled={busy} onClick={fork}>复制一份再改</button>
                ) : (
                  <>
                    <label style={S.check}>
                      <input type="checkbox" checked={cur.enabled}
                        onChange={(e) => setCur({ ...cur, enabled: e.target.checked })} />
                      <span style={{ fontSize: 12 }}>启用</span>
                    </label>
                    <button className="btn btn-primary" disabled={busy}
                      onClick={() => save({
                        name: cur.name, enabled: cur.enabled,
                        spec: cur.spec, color_scheme: cur.color_scheme,
                      })}>
                      {busy ? '保存中…' : '保存'}
                    </button>
                    <button className="btn btn-sm" disabled={busy} style={{ color: '#b4442e' }}
                      title="已有内容在用的版式删不掉，停用即可"
                      onClick={remove}>删除</button>
                  </>
                )}
              </div>

              {readonly && (
                <div className="alert alert-info" style={{ fontSize: 12, marginBottom: 14 }}>
                  这是所有租户共用的母版，直接改会在升级时被覆盖。点右上角复制一份。
                </div>
              )}

              {/* 页序 */}
              {MODES.map((m) => {
                const defs = cur.spec?.pages?.[m.k] ?? []
                return (
                  <fieldset key={m.k} style={S.group}>
                    <legend style={S.legend}>
                      {m.l}<span className="mute" style={{ fontWeight: 400 }}>　{m.hint}　共 {defs.length} 页</span>
                    </legend>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {defs.map((d, i) => (
                        <div key={i} style={S.pageRow}>
                          <span style={S.no}>{i + 1}</span>
                          <select className="input" style={S.sel} value={d.type} disabled={readonly}
                            onChange={(e) => editPages(m.k, (a) => {
                              a[i] = { ...a[i], type: e.target.value }
                              if (e.target.value !== 'split') delete a[i].from
                              return a
                            })}>
                            {TYPES.map((t) => <option key={t.k} value={t.k}>{t.l}</option>)}
                          </select>

                          {d.type === 'split' && (
                            <>
                              <select className="input" style={S.sel} value={d.from ?? ''} disabled={readonly}
                                onChange={(e) => editPages(m.k, (a) => {
                                  a[i] = { ...a[i], from: e.target.value || undefined }; return a
                                })}>
                                <option value="">选数据段…</option>
                                {sources.flatMap((s) =>
                                  s === 'compares'
                                    ? [0, 1, 2, 3].map((n) => (
                                        <option key={`${s}.${n}`} value={`${s}.${n}`}>{s} 第 {n + 1} 条</option>))
                                    : [<option key={s} value={s}>{s}</option>])}
                              </select>
                              <label style={S.check}>
                                <input type="checkbox" checked={d.vs !== false} disabled={readonly}
                                  onChange={(e) => editPages(m.k, (a) => {
                                    a[i] = { ...a[i], vs: e.target.checked }; return a
                                  })} />
                                <span style={{ fontSize: 11 }}>对比块</span>
                              </label>
                            </>
                          )}

                          <div style={{ flex: 1 }} />
                          {!readonly && (
                            <>
                              <button style={S.icon} disabled={i === 0}
                                onClick={() => editPages(m.k, (a) => {
                                  ;[a[i - 1], a[i]] = [a[i], a[i - 1]]; return a })}>↑</button>
                              <button style={S.icon} disabled={i === defs.length - 1}
                                onClick={() => editPages(m.k, (a) => {
                                  ;[a[i + 1], a[i]] = [a[i], a[i + 1]]; return a })}>↓</button>
                              <button style={{ ...S.icon, color: '#b4442e' }}
                                onClick={() => editPages(m.k, (a) => a.filter((_, j) => j !== i))}>✕</button>
                            </>
                          )}
                        </div>
                      ))}
                    </div>

                    {!readonly && (
                      <button style={S.add}
                        onClick={() => editPages(m.k, (a) => [...a, { type: 'split', from: sources[0] }])}>
                        + 加一页
                      </button>
                    )}
                  </fieldset>
                )
              })}

              {/* 配色 */}
              <fieldset style={S.group}>
                <legend style={S.legend}>配色<span className="mute" style={{ fontWeight: 400 }}>　留空用公司统一配色</span></legend>
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {([['deep', '深色底'], ['main', '主色'], ['light', '浅色块'], ['gold', '强调色']] as const).map(([k, l]) => (
                    <label key={k} style={{ fontSize: 11 }}>
                      <div className="mute" style={{ marginBottom: 4 }}>{l}</div>
                      <input className="input" style={{ width: 116 }} placeholder="#0b6b6b" disabled={readonly}
                        value={cur.color_scheme?.[k] ?? ''}
                        onChange={(e) => setCur({
                          ...cur, color_scheme: { ...cur.color_scheme, [k]: e.target.value },
                        })} />
                    </label>
                  ))}
                </div>
              </fieldset>

              <fieldset style={S.group}>
                <legend style={S.legend}>字段<span className="mute" style={{ fontWeight: 400 }}>　决定编辑器的表单长什么样</span></legend>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                  {(cur.field_schema ?? []).map((f) => (
                    <span key={f.key} style={S.fieldTag}>{f.label}<code style={S.code}>{f.key}</code></span>
                  ))}
                </div>
                <div className="mute" style={{ fontSize: 11, marginTop: 8, lineHeight: 1.6 }}>
                  字段增删会同时影响 AI 起草的输出结构和已有内容的兼容性，
                  目前只读。要加新母题告诉我。
                </div>
              </fieldset>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  head: { marginBottom: 16 },
  h1: { fontSize: 20, fontWeight: 700 },
  cols: { display: 'grid', gridTemplateColumns: '210px minmax(0,1fr)', gap: 16, alignItems: 'start' },
  side: { display: 'flex', flexDirection: 'column', gap: 6 },
  item: {
    borderRadius: 8, border: '1px solid var(--line)', background: 'var(--panel)',
    overflow: 'hidden',
  },
  itemMain: {
    display: 'block', width: '100%', textAlign: 'left', padding: '10px 12px',
    background: 'transparent', border: 'none', cursor: 'pointer', color: 'inherit',
  },
  toggle: {
    display: 'block', width: '100%', padding: '5px 0', fontSize: 11,
    border: 'none', borderTop: '1px solid var(--line)', cursor: 'pointer',
    background: 'var(--bg)', color: 'var(--mute)',
  },
  toggleOn: { color: 'var(--accent)', fontWeight: 600 },
  itemOn: { borderColor: 'var(--accent)', boxShadow: '0 0 0 1px var(--accent)' },
  main: { background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: 16 },
  mainHead: { display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 },
  group: { border: '1px solid var(--line)', borderRadius: 8, padding: '12px 14px 14px', marginBottom: 12, background: 'var(--bg)' },
  legend: { fontSize: 12, fontWeight: 700, padding: '0 6px' },
  pageRow: {
    display: 'flex', alignItems: 'center', gap: 6,
    background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 6, padding: 6,
  },
  no: { fontSize: 11, fontWeight: 700, color: 'var(--mute)', width: 16, textAlign: 'center' },
  sel: { maxWidth: 150, height: 28, fontSize: 12, padding: '0 8px' },
  check: { display: 'flex', alignItems: 'center', gap: 4, cursor: 'pointer' },
  icon: { width: 22, height: 22, borderRadius: 4, border: '1px solid var(--line)', background: 'var(--panel)', cursor: 'pointer', fontSize: 11 },
  add: { marginTop: 8, width: '100%', padding: '6px 0', borderRadius: 6, border: '1px dashed var(--line)', background: 'transparent', color: 'var(--mute)', cursor: 'pointer', fontSize: 12 },
  fieldTag: { fontSize: 11, background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 4, padding: '3px 8px', display: 'flex', gap: 6, alignItems: 'center' },
  code: { fontFamily: 'ui-monospace, Menlo, monospace', fontSize: 10, color: 'var(--mute)' },
  empty: { padding: 40, textAlign: 'center', color: 'var(--mute)' },
}
