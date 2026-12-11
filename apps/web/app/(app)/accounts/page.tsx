'use client'

// ============================================================
// 账号
//
// 一个人运营多个号，同一平台上也可能有好几个。
// 这里填的定位和语气会拼进文案生成 —— 三个小红书号发同一条内容时，
// 靠它把文案区分开。雷同会被平台判重复搬运，号会被压。
// ============================================================
import { useEffect, useState } from 'react'
import { ManagementInfoEditor } from './management-info'
import type { ManagementInfo } from '@/lib/account-management'
import { useReadFeedback, ReadFeedback, checkedRead } from '../read-feedback'

interface Spec {
  id: string; label: string; platform: string; platform_label: string | null
  width: number; height: number
}
interface Account {
  id: string; spec_id: string; name: string; handle: string | null
  positioning: string; tone: string; enabled: boolean
  brand: Record<string, string>
  management_info?: ManagementInfo
  language: string
  fixed_cover_id: string | null
  fixed_back_id: string | null
}
interface Mat { id: string; title: string; url: string | null }
interface Lang { code: string; label: string }

// 平台显示名以前写死在前端，加个 TikTok 就得改代码发版。
// 现在跟着 platform_spec.platform_label 走，这份只当老数据的兜底。
const FALLBACK_LABEL: Record<string, string> = {
  xiaohongshu: '小红书', instagram: 'Instagram', facebook: 'Facebook', shared: '通用',
}

export default function AccountsPage() {
  const {read,failed}=useReadFeedback()
  const [list, setList] = useState<Account[]>([])
  const [specs, setSpecs] = useState<Spec[]>([])
  const [edits, setEdits] = useState<Record<string, Partial<Account>>>({})
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null)
  const [nn, setNn] = useState(''); const [ns, setNs] = useState('')
  const [mats, setMats] = useState<Mat[]>([])
  const [langs, setLangs] = useState<Lang[]>([])
  const [picking, setPicking] = useState<{ id: string; slot: 'cover' | 'back' } | null>(null)
  // 十几个号全展开有几百行，找一个号要翻半天。默认全收起，点开才展开细节
  const [open, setOpen] = useState<Set<string>>(new Set())
  const [foldedPlatforms, setFoldedPlatforms] = useState<Set<string>>(new Set())
  const toggleOpen = (id: string) => setOpen((prev) => {
    const next = new Set(prev)
    if (next.has(id)) next.delete(id); else next.add(id)
    return next
  })
  const togglePlatform = (p: string) => setFoldedPlatforms((prev) => {
    const next = new Set(prev)
    if (next.has(p)) next.delete(p); else next.add(p)
    return next
  })

  useEffect(() => { void load() }, [])

  async function load() {
    setLoading(true)
    await read(async()=>{
    try {
    const [j, m] = await Promise.all([
      checkedRead('/api/accounts'),
      checkedRead('/api/materials?limit=200'),
    ])
    setList(j.accounts ?? []); setSpecs(j.specs ?? []); setMats(m.materials ?? [])
    setLangs(j.languages ?? [])
    const focusId = new URLSearchParams(window.location.search).get('account_id')
    if (focusId && (j.accounts ?? []).some((a: Account) => a.id === focusId)) {
      setOpen(prev => new Set([...prev, focusId]))
    }
    setEdits({}); setLoading(false)
    if (!ns && j.specs?.length) setNs(j.specs[0].id)
    }finally{setLoading(false)}
    })
  }

  const v = <K extends keyof Account>(a: Account, k: K): Account[K] =>
    (edits[a.id]?.[k] ?? a[k]) as Account[K]
  const set = (id: string, p: Partial<Account>) =>
    setEdits({ ...edits, [id]: { ...edits[id], ...p } })

  async function save() {
    const items = Object.entries(edits).map(([id, p]) => ({ id, ...p }))
    if (!items.length) return
    setBusy(true); setMsg(null)
    const r = await fetch('/api/accounts', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accounts: items }),
    })
    setBusy(false)
    if (!r.ok) { setMsg({ ok: false, text: (await r.json()).error ?? '保存失败' }); return }
    setMsg({ ok: true, text: `已保存 ${items.length} 个账号` }); await load()
  }

  async function add() {
    if (!nn.trim() || !ns) return
    setBusy(true)
    const r = await fetch('/api/accounts', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name: nn.trim(), spec_id: ns }),
    })
    setBusy(false)
    if (!r.ok) { setMsg({ ok: false, text: (await r.json()).error ?? '添加失败' }); return }
    setNn(''); await load()
  }

  async function remove(a: Account) {
    setBusy(true)
    const r = await fetch(`/api/accounts?id=${a.id}`, { method: 'DELETE' })
    setBusy(false)
    if (!r.ok) { setMsg({ ok: false, text: (await r.json()).error ?? '删除失败' }); return }
    await load()
  }

  const specOf = (id: string) => specs.find((s) => s.id === id)
  const dirty = Object.keys(edits).length

  // 按平台分组：一个人手里十几个号，平铺一列根本分不清哪个是哪个平台的。
  // 顺序跟着 specs 的 sort_order（接口已排好序），新加的平台自然排到位
  const platName = (code: string) =>
    specs.find((s) => s.platform === code)?.platform_label ?? FALLBACK_LABEL[code] ?? code
  const groups = (() => {
    const order = specs.map((s) => s.platform)
    const g = new Map<string, Account[]>()
    for (const a of list) {
      const key = specs.find((s) => s.id === a.spec_id)?.platform ?? 'unknown'
      g.set(key, [...(g.get(key) ?? []), a])
    }
    return [...g.entries()].sort(([x], [y]) => {
      const ix = order.indexOf(x); const iy = order.indexOf(y)
      return (ix < 0 ? 99 : ix) - (iy < 0 ? 99 : iy)
    })
  })()

  return (
    <div>
      <ReadFeedback failed={failed} retry={()=>void load()}/>
      <div style={S.head}>
        <div>
          <h1 style={S.h1}>账号</h1>
          <p className="mute" style={{ fontSize: 13, marginTop: 4, lineHeight: 1.6 }}>
            一条内容会给每个号单独出图和写文案。<b>定位和语气填得越具体，各号的文案差异越大</b>——
            同一平台上几个号发雷同内容会被判重复搬运。
          </p>
        </div>
        <button className="btn btn-primary" disabled={!dirty || busy} onClick={save}>
          {busy ? '保存中…' : dirty ? `保存 ${dirty} 处` : '已保存'}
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
        <div style={{ display: 'flex', flexDirection: 'column', gap: 22 }}>
          {groups.map(([plat, accs]) => (
          <div key={plat}>
            <div style={{ ...S.groupHead, cursor: 'pointer' }} onClick={() => togglePlatform(plat)}>
              <span style={{ fontSize: 11, color: 'var(--mute)', width: 12 }}>
                {foldedPlatforms.has(plat) ? '▸' : '▾'}
              </span>
              <b style={{ fontSize: 14 }}>{platName(plat)}</b>
              <span style={S.groupCount}>{accs.length} 个号</span>
              {accs.some((a) => !v(a, 'enabled')) && (
                <span style={S.groupOff}>
                  {accs.filter((a) => !v(a, 'enabled')).length} 个已停用
                </span>
              )}
            </div>
            {!foldedPlatforms.has(plat) && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {accs.map((a, idx) => {
            const sp = specOf(a.spec_id)
            const on = v(a, 'enabled')
            return (
              <div key={a.id} id={`account-${a.id}`} style={{ ...S.card, opacity: on ? 1 : 0.55, scrollMarginTop: 24 }}>
                <span style={S.seq}>{idx + 1}</span>
                <div style={S.row}>
                  <button style={S.fold} onClick={() => toggleOpen(a.id)}
                    title={open.has(a.id) ? '收起' : '展开定位、语气、固定封面'}>
                    {open.has(a.id) ? '▾' : '▸'}
                  </button>
                  <input className="input" style={{ maxWidth: 190, fontWeight: 600 }}
                    value={v(a, 'name') ?? ''} placeholder="账号名称"
                    onChange={(e) => set(a.id, { name: e.target.value })} />
                  <input className="input" style={{ maxWidth: 150 }}
                    value={v(a, 'handle') ?? ''} placeholder="平台上的账号名"
                    onChange={(e) => set(a.id, { handle: e.target.value })} />
                  <span style={S.specTag}>
                    {sp?.label ?? '未知平台'} {sp ? `${sp.width}×${sp.height}` : ''}
                  </span>
                  <select className="input" style={{ maxWidth: 110, height: 32, fontSize: 12 }}
                    value={v(a, 'language') ?? 'zh-CN'}
                    title="这个号发什么语言。渲染选字体、文案选语气都看它"
                    onChange={(e) => set(a.id, { language: e.target.value })}>
                    {langs.map((l) => <option key={l.code} value={l.code}>{l.label}</option>)}
                  </select>
                  <div style={{ flex: 1 }} />
                  <label style={S.check}>
                    <input type="checkbox" checked={on}
                      onChange={(e) => set(a.id, { enabled: e.target.checked })} />
                    <span style={{ fontSize: 12 }}>启用</span>
                  </label>
                  <button className="btn btn-sm" onClick={() => toggleOpen(a.id)}>登录与管理{v(a, 'management_info')?.login_account ? ' · 已登记' : ''}</button>
                  <button style={S.del} onClick={() => remove(a)}>删除</button>
                </div>

                {!open.has(a.id) && (v(a, 'positioning') || v(a, 'tone')) && (
                  <div className="mute" style={S.summary} onClick={() => toggleOpen(a.id)}>
                    {[v(a, 'positioning'), v(a, 'tone')].filter(Boolean).join(' ｜ ').slice(0, 64) || '未填定位'}
                  </div>
                )}

                {open.has(a.id) && (<>
                <ManagementInfoEditor value={v(a, 'management_info') || {}} onChange={management_info => set(a.id, { management_info })} />
                {['instagram', 'tiktok', 'youtube'].includes(plat) && <div style={{ margin: '12px 0', padding: 12, background: '#f1f8f7', borderRadius: 8 }}>
                  <label style={S.label}>主页咨询链接（核对平台实际链接后登记）
                    <input className="input" type="url" placeholder="https://example.com/contact"
                      value={(v(a, 'brand') ?? {}).contactProfileUrl ?? ''}
                      onChange={e => set(a.id, { brand: { ...(v(a, 'brand') ?? {}), contactProfileUrl: e.target.value,
                        contactProfileHandle: v(a, 'handle') || '' } })} />
                  </label>
                  <div className="mute" style={{ fontSize: 12 }}>登记前请核对当前平台账号及链接能否打开。此记录用于生成咨询引导，不影响发布授权或定时任务。只有本篇咨询网址与已确认的主页链接一致时，正文才引导点击主页；网址不同会保留私信或复制网址引导。</div>
                </div>}
                <div style={S.grid2}>
                  <div>
                    <label style={S.label}>定位 —— 这个号是给谁看的、主打什么</label>
                    <textarea className="input" rows={2} style={S.ta}
                      placeholder="例：主攻冬季亲子内容，读者多是第一次带孩子出远门的家长"
                      value={v(a, 'positioning') ?? ''}
                      onChange={(e) => set(a.id, { positioning: e.target.value })} />
                  </div>
                  <div>
                    <label style={S.label}>语气 —— 与通用写作风格冲突时以这条为准</label>
                    <textarea className="input" rows={2} style={S.ta}
                      placeholder="例：口语、短句，多用第二人称，少用感叹号"
                      value={v(a, 'tone') ?? ''}
                      onChange={(e) => set(a.id, { tone: e.target.value })} />
                  </div>
                </div>

                <div style={S.row}>
                  {(['cover', 'back'] as const).map((slot) => {
                    const key = (slot === 'cover' ? 'fixed_cover_id' : 'fixed_back_id') as 'fixed_cover_id'
                    const mid = v(a, key)
                    const m = mats.find((x) => x.id === mid)
                    return (
                      <div key={slot} style={S.pin}>
                        <div className="mute" style={{ fontSize: 10.5, marginBottom: 3 }}>
                          {slot === 'cover' ? '固定封面' : '固定封底'}
                        </div>
                        <button style={S.pinBox} onClick={() => setPicking({ id: a.id, slot })}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          {m?.url ? <img src={m.url} alt="" style={S.pinImg} />
                                  : <span style={{ fontSize: 10, color: 'var(--mute)' }}>不固定</span>}
                        </button>
                        {mid && (
                          <button style={S.clear} onClick={() => set(a.id, { [key]: null })}>取消</button>
                        )}
                      </div>
                    )
                  })}
                  <span className="mute" style={{ fontSize: 11 }}>图上角标</span>
                  <input className="input" style={{ maxWidth: 170 }}
                    placeholder="留空用公司统一角标"
                    value={(v(a, 'brand') ?? {}).badge ?? ''}
                    onChange={(e) => set(a.id, {
                      brand: { ...(v(a, 'brand') ?? {}), badge: e.target.value },
                    })} />
                  <span className="mute" style={{ fontSize: 11, flex: 1, minWidth: 160 }}>
                    不同号用不同角标，图看起来才不像同一个号发的。
                    固定封面封底让系列内容的头尾保持一致 —— 那是账号识别度的来源。
                  </span>
                </div>
                </>)}
              </div>
            )
          })}
            </div>
            )}
          </div>
          ))}

          <div style={{ ...S.card, display: 'flex', gap: 8, alignItems: 'center' }}>
            <input className="input" style={{ maxWidth: 220 }} placeholder="新账号名称，例：亲子内容号"
              value={nn} onChange={(e) => setNn(e.target.value)} />
            <select className="input" style={{ maxWidth: 180 }} value={ns} onChange={(e) => setNs(e.target.value)}>
              {specs.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
            </select>
            <button className="btn" disabled={!nn.trim() || busy} onClick={add}>添加</button>
          </div>
        </div>
      )}

      {picking && (
        <div style={S.modalBg} onClick={() => setPicking(null)}>
          <div style={S.modal} onClick={(e) => e.stopPropagation()}>
            <div style={S.modalHead}>
              <strong style={{ fontSize: 14 }}>
                选一张{picking.slot === 'cover' ? '固定封面' : '固定封底'}
              </strong>
              <span className="mute" style={{ fontSize: 11 }}>选完记得点右上角保存</span>
              <div style={{ flex: 1 }} />
              <button className="btn btn-sm" onClick={() => setPicking(null)}>取消</button>
            </div>
            <div style={S.modalBody}>
              <div style={S.pickGrid}>
                {mats.map((m) => (
                  <button key={m.id} style={S.pickCard} onClick={() => {
                    const key = (picking.slot === 'cover' ? 'fixed_cover_id' : 'fixed_back_id') as 'fixed_cover_id'
                    set(picking.id, { [key]: m.id })
                    setPicking(null)
                  }}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {m.url ? <img src={m.url} alt="" style={S.pinImg} />
                           : <span style={{ fontSize: 10 }}>无预览</span>}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  pin: { display: 'flex', flexDirection: 'column', gap: 2 },
  pinBox: {
    width: 44, height: 58, borderRadius: 5, border: '1px solid var(--line)',
    background: 'var(--bg)', cursor: 'pointer', padding: 0, overflow: 'hidden',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  pinImg: { width: '100%', height: '100%', objectFit: 'cover' },
  clear: { fontSize: 10, color: 'var(--mute)', background: 'none', border: 'none', cursor: 'pointer', padding: 0 },
  modalBg: {
    position: 'fixed', inset: 0, background: 'rgba(10,20,20,.5)', zIndex: 50,
    display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
  },
  modal: {
    background: 'var(--panel)', borderRadius: 12, width: 'min(860px,100%)',
    maxHeight: '84vh', display: 'flex', flexDirection: 'column', overflow: 'hidden',
  },
  modalHead: { display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px', borderBottom: '1px solid var(--line)' },
  modalBody: { padding: 16, overflowY: 'auto' },
  pickGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(92px,1fr))', gap: 8 },
  pickCard: {
    aspectRatio: '3/4', padding: 0, borderRadius: 6, overflow: 'hidden',
    border: '2px solid var(--line)', background: '#eef1f0', cursor: 'pointer',
  },
  head: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 20, marginBottom: 20 },
  h1: { fontSize: 20, fontWeight: 700 },
  card: {
    background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: 14,
    position: 'relative',
  },
  fold: {
    width: 22, height: 22, borderRadius: 5, flexShrink: 0, cursor: 'pointer',
    border: '1px solid var(--line)', background: 'var(--bg)', color: 'var(--mute)', fontSize: 11,
  },
  summary: {
    fontSize: 11.5, lineHeight: 1.6, cursor: 'pointer', paddingLeft: 30,
    marginTop: -4, marginBottom: 2,
  },
  groupHead: {
    display: 'flex', alignItems: 'center', gap: 9, marginBottom: 9,
    paddingBottom: 7, borderBottom: '1px solid var(--line)',
  },
  groupCount: { fontSize: 11.5, color: 'var(--mute)' },
  groupOff: { fontSize: 11, color: 'var(--mute)', opacity: 0.8 },
  // 组内序号：贴在卡片左上角，一眼看出这是这个平台的第几个号
  seq: {
    position: 'absolute', top: -8, left: -8,
    width: 21, height: 21, borderRadius: '50%',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
    fontSize: 11, fontWeight: 700,
    background: 'var(--bg)', border: '1px solid var(--line)', color: 'var(--mute)',
  },
  row: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 10 },
  grid2: { display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 10 },
  label: { display: 'block', fontSize: 11, color: 'var(--mute)', marginBottom: 4 },
  ta: { resize: 'vertical', lineHeight: 1.6, fontSize: 12.5 },
  specTag: { fontSize: 11, color: 'var(--accent)', background: 'var(--bg)', padding: '4px 8px', borderRadius: 4 },
  check: { display: 'flex', alignItems: 'center', gap: 5, cursor: 'pointer' },
  del: { fontSize: 11, color: '#b4442e', background: 'transparent', border: '1px solid var(--line)', borderRadius: 4, padding: '4px 9px', cursor: 'pointer' },
}
