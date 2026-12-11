'use client'

// ============================================================
// 分步引导（第二版，按实际使用反馈重做）
//
// · 从选题池过来的，选题自动带入并直接起草，不再问第二遍
// · 写文案拆成小节：封面、各内容段、引导，一次只填一块
// · 选发布目标以【平台】为纲：先选平台，语言挂在平台下面 ——
//   语言不是独立维度，它依附于社媒（用户原话）
// · 选择必须显式保存，不再有「空数组=全部」这种会出事故的默认
// · 出图可点开大图；排发布前有仿真预览，看到的就是发出去的样子
// ============================================================
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import Link from 'next/link'
import { FieldForm, type FieldDef } from './field-form'
import { TemplatePreview, StylePreview } from '../previews'

interface Spec {
  id: string; label: string; platform: string; platform_label?: string | null
  width: number; height: number
}
interface Account { id: string; name: string; spec_id: string; language: string }
interface Render {
  spec_id: string; account_id: string; status: string
  caption: string; hashtags: string[]; urls: string[]
}
interface Material { id: string; title: string; url: string | null }
interface Tpl {
  id: string; name: string; page_count: number; field_schema: FieldDef[]
  spec?: Record<string, unknown> | null
}

const LANG: Record<string, string> = {
  'zh-CN': '简体中文', 'zh-TW': '繁体中文', ja: '日文', en: 'English',
}
// 平台名以 platform_spec.platform_label 为准（后台可自助加平台），
// 这份只兜底老数据
const PLATFORM_LABEL: Record<string, string> = {
  xiaohongshu: '小红书', instagram: 'Instagram', facebook: 'Facebook', shared: '通用',
}
const platNameOf = (sp?: Spec) =>
  sp?.platform_label ?? PLATFORM_LABEL[sp?.platform ?? ''] ?? sp?.label ?? sp?.platform ?? ''

const STEPS = [
  { n: 1, k: 'tpl', t: '版式' },
  { n: 2, k: 'copy', t: '文案' },
  { n: 3, k: 'acc', t: '平台与语言' },
  { n: 4, k: 'mat', t: '配图' },
  { n: 5, k: 'check', t: '确认' },
  { n: 6, k: 'render', t: '出图' },
  { n: 7, k: 'caption', t: '正文' },
  { n: 8, k: 'publish', t: '发布' },
] as const

export default function Wizard({
  id, data, reload, onAdvanced, initialBrief,
}: {
  id: string
  data: {
    item: Record<string, unknown>
    template: Tpl | null
    specs: Spec[]
    accounts: Account[]
    renders: Render[]
    materials: Material[]
  }
  reload: () => Promise<void>
  onAdvanced: () => void
  initialBrief?: string
}) {
  const { item, template, specs, accounts, renders, materials } = data

  const copyDone = Object.keys((item.fields ?? {}) as object).length > 0
  const accDone = ((item.account_ids ?? []) as string[]).length > 0
  const matDone = ((item.material_ids ?? []) as string[]).length > 0

  // 已经出过图的内容，再进来多半是「回头改某一处」，不是接着往下走。
  // 直接把人扔在「第 5 步 · 确认」上，看着像流程停在半中间 ——
  // 所以先给一张总览（step 0），由人自己挑要改哪一步（真实反馈）
  const produced = renders.some((r) => r.status === 'done' && r.urls.length > 0)

  const [step, setStep] = useState(() => {
    if (produced) return 0
    // 还没写文案的一律先到第 1 步。新建进来直接落在「文案」上，
    // 人会问「我在哪儿选版式」—— 版式和风格要先确认，
    // 它决定第二步要填什么、出来长什么样（真实反馈）
    if (!copyDone) return 1
    if (!accDone) return 3
    if (!matDone) return 4
    return 5
  })
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  // 已存的选题优先回填 —— 换版式重来时不用把选题重打一遍
  const [brief, setBrief] = useState(
    (item.brief as string) || initialBrief || '')
  const [fields, setFields] = useState<Record<string, unknown>>({})
  const [accIds, setAccIds] = useState<string[]>([])
  const [tpls, setTpls] = useState<Tpl[]>([])
  const [styles, setStyles] = useState<
    { id: string; name: string; note: string
      anchor?: string; align?: string; accent?: string; frame?: string }[]>([])
  const [styleId, setStyleId] = useState<string>((item.style_id as string) ?? '')
  // 风格示例图。首次要真渲染十六张，所以和卡片列表分两次取 ——
  // 列表先出来，图慢几秒补上，而不是整块空白
  const [samples, setSamples] = useState<Record<string, string>>({})
  const [copySec, setCopySec] = useState(0)
  const [lightbox, setLightbox] = useState<{ urls: string[]; i: number } | null>(null)

  useEffect(() => {
    setFields((item.fields ?? {}) as Record<string, unknown>)
    setAccIds((item.account_ids ?? []) as string[])
  }, [item])

  useEffect(() => {
    void fetch('/api/templates').then((r) => r.json()).then((j) => setTpls(j.templates ?? []))
    void fetch('/api/styles').then((r) => r.json()).then((j) => setStyles(j.styles ?? []))
    void fetch('/api/styles/samples').then((r) => r.json())
      .then((j) => setSamples(j.samples ?? {})).catch(() => {})
  }, [])

  async function pickStyle(sid: string) {
    setStyleId(sid)
    await patch({ style_id: sid || null })
    await reload()
  }

  // 选中的账号 —— 显式列表，不再有「空=全部」
  const targets = accounts.filter((a) => accIds.includes(a.id))
  const doneRenders = renders.filter((r) => r.status === 'done' && r.urls.length)
  const withCaption = renders.filter((r) => (r.caption ?? '').trim())
  const translations = (item.translations ?? {}) as Record<string, unknown>
  const srcLang = (item.source_language as string) ?? 'zh-CN'
  const needLangs = [...new Set(targets.map((a) => a.language))]
    .filter((l) => l !== srcLang && !translations[l])

  const done = useMemo(() => ({
    tpl: Boolean(item.template_id),
    copy: copyDone,
    acc: accDone,
    mat: matDone,
    check: copyDone && accDone,
    render: doneRenders.length > 0,
    caption: withCaption.length > 0,
    publish: false,
  }), [item.template_id, copyDone, accDone, matDone, doneRenders.length, withCaption.length])

  const patch = useCallback(async (body: Record<string, unknown>) => {
    const r = await fetch(`/api/content/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    if (!r.ok) { setMsg({ kind: 'err', text: (await r.json()).error ?? '保存失败' }); return false }
    return true
  }, [id])

  async function act(kind: string, url: string, body?: unknown) {
    setBusy(kind); setMsg(null)
    const r = await fetch(url, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body ?? {}),
    })
    const j = await r.json().catch(() => ({}))
    setBusy(null)
    if (!r.ok) { setMsg({ kind: 'err', text: j.error ?? '操作失败' }); return null }
    return j
  }

  const runDraft = useCallback(async (text: string) => {
    setBusy('draft'); setMsg(null)
    const r = await fetch(`/api/content/${id}/draft`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brief: text, save: true }),
    })
    const j = await r.json().catch(() => ({}))
    setBusy(null)
    if (!r.ok) { setMsg({ kind: 'err', text: j.error ?? '起草失败' }); return }
    setMsg({ kind: 'ok', text: '文案已铺好，逐节检查、想改就改' })
    await reload()
  }, [id, reload])

  // 从选题池带着选题进来：选完版式、进到第二步的那一刻自动起草，
  // 不让人把选题重新打一遍
  const autoRan = useRef(false)
  useEffect(() => {
    if (autoRan.current || step !== 2 || !initialBrief || copyDone || !template) return
    autoRan.current = true
    void runDraft(initialBrief)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step, initialBrief, copyDone, template])

  /**
   * 文案小节：封面文字一节，之后每个大块（条目/数据/引导）各一节。
   * 一次只填一块 —— 全堆在一起谁都不想填。
   */
  const copySections = useMemo(() => {
    const defs = template?.field_schema ?? []
    const flat = defs.filter((f) => !['group', 'list'].includes(f.type))
    const big = defs.filter((f) => ['group', 'list'].includes(f.type))
    const out: { title: string; defs: FieldDef[] }[] = []
    if (flat.length) out.push({ title: '封面文字', defs: flat })
    for (const b of big) out.push({ title: b.label, defs: [b] })
    return out
  }, [template])

  /** 按平台分组账号：语言依附于社媒，不是独立维度 */
  const byPlatform = useMemo(() => {
    const g = new Map<string, { label: string; accounts: Account[] }>()
    for (const a of accounts) {
      const sp = specs.find((s) => s.id === a.spec_id)
      const key = sp?.platform ?? 'shared'
      const cur = g.get(key) ?? { label: platNameOf(sp) || key, accounts: [] }
      cur.accounts.push(a)
      g.set(key, cur)
    }
    return [...g.entries()]
  }, [accounts, specs])

  async function toggleAccount(aid: string) {
    const next = accIds.includes(aid) ? accIds.filter((x) => x !== aid) : [...accIds, aid]
    setAccIds(next)
    // 立即落库，出图排发布都以库里为准
    await patch({ account_ids: next })
    await reload()
  }

  const go = (n: number) => { setStep(Math.min(Math.max(n, 1), 8)); setMsg(null) }

  return (
    <div>
      {/* 流程线：一条实线贯穿，圆点在上、字在下 */}
      <div style={S.rail}>
        <div style={S.railLine} />
        {/* 总览态（step 0）不点亮任何一段，避免暗示「流程停在这儿」 */}
        {step > 0 && (
          <div style={{
            ...S.railLine,
            background: 'var(--accent)',
            right: `${((8 - Math.max(step, 1)) / 7) * 88 + 6}%`,
          }} />
        )}
        {STEPS.map((s) => {
          const ok = done[s.k as keyof typeof done]
          const cur = step === s.n
          return (
            <div key={s.k} style={S.railCell}>
              <button
                style={{ ...S.dot, ...(cur ? S.dotCur : ok ? S.dotOk : {}) }}
                onClick={() => go(s.n)}>
                {ok && !cur ? '✓' : s.n}
              </button>
              <div style={{ ...S.dotLabel, ...(cur ? { color: 'var(--accent)', fontWeight: 700 } : {}) }}>
                {s.t}
              </div>
            </div>
          )
        })}
      </div>

      {msg && (
        <div className={msg.kind === 'ok' ? 'alert alert-ok' : 'alert alert-danger'} style={{ marginBottom: 14 }}>
          {msg.text}
        </div>
      )}

      <div style={S.panel}>
        <div style={S.panelHead}>
          <strong style={{ fontSize: 15 }}>
            {step === 0 ? '总览 · 这条内容已经出图了' : `第 ${step} 步 · ${STEPS[step - 1].t}`}
          </strong>
          <div style={{ flex: 1 }} />
          {produced && step > 0 && (
            <button style={S.link} onClick={() => { setStep(0); setMsg(null) }}>← 回总览</button>
          )}
          <button style={S.link} onClick={onAdvanced}>高级编辑</button>
        </div>

        {/* ⓪ 总览：只在已出图的内容上出现，负责把人送到该去的那一步 */}
        {step === 0 && (
          <>
            <div style={S.hint}>
              想改哪一步，<b>点上面那一排步骤图标</b>就能跳过去改；
              改完这一步的东西会即时保存，不用从头走一遍。
            </div>
            <div style={S.ovGrid}>
              {[
                { n: 1, t: '版式', v: template?.name ?? '未选', d: '决定出几页、每页什么样' },
                { n: 2, t: '文案', v: copyDone ? '已填好' : '还没写', d: '标题、要点、正文分节改' },
                { n: 3, t: '平台与语言', v: targets.length ? `${targets.length} 个账号` : '未选', d: '语言跟着账号走' },
                { n: 4, t: '配图', v: matDone ? `${((item.material_ids ?? []) as string[]).length} 张` : '未选', d: '换一批或手动挑' },
                { n: 6, t: '成品', v: `${doneRenders.length} 套`, d: '改完上面任意一步要重出图' },
                { n: 7, t: '正文', v: withCaption.length ? `${withCaption.length} 条` : '还没生成', d: '各账号语言的发布文案' },
              ].map((c) => (
                <button key={c.n} style={S.ovCard} onClick={() => go(c.n)}>
                  <div style={S.ovTop}>
                    <span style={S.ovNum}>{c.n}</span>
                    <b style={{ fontSize: 13 }}>{c.t}</b>
                  </div>
                  <div style={{ fontSize: 13, margin: '6px 0 3px' }}>{c.v}</div>
                  <div style={{ fontSize: 11, color: 'var(--mute)' }}>{c.d}</div>
                </button>
              ))}
            </div>
            <div style={{ display: 'flex', gap: 9, marginTop: 14, flexWrap: 'wrap' }}>
              <button className="btn" onClick={() => go(6)}>看成品 / 重新出图</button>
              <button className="btn btn-ghost" onClick={() => go(8)}>去发布</button>
            </div>
          </>
        )}

        {/* ① 版式 */}
        {step === 1 && (
          <>
            <div style={S.hint}>
              版式决定出几页、每页什么样，也决定第 2 步要填哪些内容。
              {initialBrief && !copyDone && (
                <>　选好后点「下一步」，会自动按选题「<b>{initialBrief.slice(0, 24)}</b>…」起草。</>
              )}
            </div>
            {/* 风格：和版式正交 —— 版式决定出几页讲什么，风格决定长什么样 */}
            {styles.length > 0 && (
              <div style={{ marginBottom: 16 }}>
                <div style={S.hint}>
                  <b>风格</b>　下面是同一句标题、同一张底图在每种风格下的真实出图效果，
                  点一张即可。不选的话每条内容会自动落到不同的一种，同一条内容重新出图仍是同一种。
                </div>
                <div style={S.styleGrid}>
                  {[{ id: '', name: '自动', note: '每条内容换一种', anchor: 'center', align: 'center', accent: 'rule', frame: 'inset' },
                    ...styles].map((s) => (
                    <button key={s.id || 'default'}
                      style={{ ...S.styleCard, ...(styleId === s.id ? S.styleCardOn : {}) }}
                      title={s.note}
                      onClick={() => pickStyle(s.id)}>
                      {/* 示例图还没回来、或者这张出图失败时退回 CSS 缩略图，
                          不让卡片空着 */}
                      {samples[s.id] ? (
                        <img src={samples[s.id]} alt={s.name} style={S.styleShot} />
                      ) : (
                        <StylePreview anchor={s.anchor} align={s.align} accent={s.accent}
                          frame={s.frame} w={104} />
                      )}
                      <div style={{ fontSize: 11.5, fontWeight: 600, marginTop: 5 }}>{s.name}</div>
                      <div className="mute" style={{ fontSize: 10, lineHeight: 1.5 }}>{s.note}</div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div style={S.cards}>
              {tpls.map((t) => {
                const on = t.id === item.template_id
                return (
                  <button key={t.id} style={{ ...S.pick, ...(on ? S.pickOn : {}) }}
                    disabled={busy !== null}
                    onClick={async () => {
                      if (on) { go(2); return }
                      setBusy('tpl')
                      const r = await fetch(`/api/content/${id}`, {
                        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({ template_id: t.id }),
                      })
                      const j = await r.json().catch(() => ({}))
                      setBusy(null)
                      if (j.dropped?.length) {
                        setMsg({ kind: 'err', text: `已换。这些字段新版式没有：${j.dropped.join('、')}` })
                      }
                      await reload()
                    }}>
                    <div style={{ fontWeight: 700, fontSize: 14 }}>
                      {t.name}{on && <span style={S.tick}>✓ 当前</span>}
                    </div>
                    <div className="mute" style={{ fontSize: 11.5, marginTop: 4 }}>
                      竖版 {t.page_count} 页 · 自动适配各平台
                    </div>
                    <TemplatePreview spec={t.spec} />
                  </button>
                )
              })}
            </div>
          </>
        )}

        {/* ② 文案：分小节，一次只填一块 */}
        {step === 2 && template && (
          <>
            {/* 起草框常驻。原来只在「还没文案」时显示，写过一版之后整块消失，
                想重新起草根本找不到入口（真实反馈：「没有重新起草的按钮」） */}
            <div style={S.draftBox}>
              <div style={{ fontSize: 12.5, fontWeight: 700, marginBottom: 6 }}>
                {copyDone ? '选题（改完可以重新起草）' : '先让 AI 铺一版'}
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <input className="input" style={{ flex: 1 }}
                  placeholder="一句话说清楚这条要讲什么"
                  value={brief} onChange={(e) => setBrief(e.target.value)} />
                <button className="btn btn-primary" disabled={busy !== null || !brief.trim()}
                  onClick={() => {
                    // 重新起草会覆盖已填的文案，这是破坏性动作，先问一句
                    if (copyDone && !window.confirm('重新起草会覆盖下面已有的文案，确定吗？')) return
                    void runDraft(brief)
                  }}>
                  {busy === 'draft' ? '起草中…' : copyDone ? '重新起草' : '起草'}
                </button>
              </div>
              {copyDone && (
                <div className="mute" style={{ fontSize: 11, marginTop: 6, lineHeight: 1.6 }}>
                  会按这句话把下面所有小节重写一遍。只想改某一处的话，直接在下面改更快。
                </div>
              )}
            </div>

            {copySections.length > 0 && (
              <>
                <div style={S.secTabs}>
                  {copySections.map((sec, i) => (
                    <button key={sec.title}
                      style={{ ...S.secTab, ...(copySec === i ? S.secTabOn : {}) }}
                      onClick={() => setCopySec(i)}>
                      {i + 1}. {sec.title}
                    </button>
                  ))}
                </div>
                <FieldForm
                  defs={copySections[Math.min(copySec, copySections.length - 1)].defs}
                  value={fields}
                  onChange={setFields}
                />
                <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
                  <button className="btn" disabled={copySec === 0}
                    onClick={() => setCopySec(copySec - 1)}>上一节</button>
                  <button className="btn" disabled={copySec >= copySections.length - 1}
                    onClick={() => setCopySec(copySec + 1)}>下一节</button>
                  <div style={{ flex: 1 }} />
                  <button className="btn btn-primary" disabled={busy !== null}
                    onClick={async () => {
                      setBusy('save')
                      const ok = await patch({ fields })
                      setBusy(null)
                      if (ok) { setMsg({ kind: 'ok', text: '已保存' }); await reload() }
                    }}>
                    {busy === 'save' ? '保存中…' : '保存这一节'}
                  </button>
                </div>
              </>
            )}
          </>
        )}

        {/* ③ 平台与语言 */}
        {step === 3 && (
          <>
            <div style={S.hint}>
              先选平台，再在平台下面勾语言。同一平台可以勾多个 ——
              每个勾选各出一套图、各写一版正文，互不雷同。
            </div>
            {byPlatform.map(([key, g]) => {
              const anyOn = g.accounts.some((a) => accIds.includes(a.id))
              return (
                <div key={key} style={{ ...S.platBox, ...(anyOn ? S.platBoxOn : {}) }}>
                  <div style={S.platHead}>
                    <strong style={{ fontSize: 13.5 }}>{g.label}</strong>
                    <span className="mute" style={{ fontSize: 11 }}>
                      {g.accounts.length} 个账号
                    </span>
                  </div>
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {g.accounts.map((a) => {
                      const on = accIds.includes(a.id)
                      return (
                        <button key={a.id}
                          style={{ ...S.langChip, ...(on ? S.langChipOn : {}) }}
                          disabled={busy !== null}
                          onClick={() => void toggleAccount(a.id)}>
                          {on ? '✓ ' : ''}{LANG[a.language] ?? a.language}
                          <span style={{ opacity: .65, marginLeft: 5 }}>{a.name}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
              )
            })}
            <div className="mute" style={{ fontSize: 11.5, marginTop: 4 }}>
              想在某个平台加一种语言？去<Link href="/accounts" style={S.link}>账号</Link>页
              给那个平台建一个对应语言的号。
            </div>
            {needLangs.length > 0 && (
              <div className="alert alert-warn" style={{ marginTop: 12, fontSize: 12 }}>
                勾了 {needLangs.map((l) => LANG[l] ?? l).join('、')}，还没有对应译文，
                出图前会自动补译。
              </div>
            )}
          </>
        )}

        {/* ④ 配图 */}
        {step === 4 && (
          <>
            <div style={S.hint}>
              按文案和目标平台自动挑：封面那张必须能压字，比例按平台来。
              不满意就换一批，被换掉的会记下来、下次少推同类。
            </div>
            {!targets.length && (
              <div className="alert alert-warn" style={{ marginBottom: 12, fontSize: 12 }}>
                还没选平台。配图要按平台比例挑，
                <button style={S.link} onClick={() => go(3)}>先回第 3 步</button>。
              </div>
            )}
            <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
              <button className="btn btn-primary" disabled={busy !== null || !targets.length}
                onClick={async () => {
                  const j = await act('pick', `/api/content/${id}/autopick`)
                  if (!j) return
                  setMsg({
                    kind: j.compromises?.length ? 'err' : 'ok',
                    text: j.ids?.length
                      ? `已选 ${j.ids.length} 张` + (j.compromises?.length ? ` ⚠ ${j.compromises.join('；')}` : '')
                      : '图库里没有合适素材',
                  })
                  await reload()
                }}>
                {busy === 'pick' ? '选图中…' : matDone ? '重新自动选' : '自动选图'}
              </button>
              {matDone && (
                <button className="btn" disabled={busy !== null}
                  onClick={async () => {
                    const j = await act('reroll', `/api/content/${id}/autopick`, { reroll: true })
                    if (!j) return
                    setMsg({ kind: 'ok', text: j.ids?.length ? `已换 ${j.ids.length} 张` : '没有更多可换的了' })
                    await reload()
                  }}>
                  {busy === 'reroll' ? '换图中…' : '换一批'}
                </button>
              )}
            </div>
            {materials.length > 0 && (
              <div style={S.matGrid}>
                {materials.map((m, i) => (
                  <button key={m.id} style={S.matCard}
                    onClick={() => m.url && setLightbox({ urls: materials.map((x) => x.url!).filter(Boolean), i })}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {m.url ? <img src={m.url} alt="" style={S.matImg} /> : <span>—</span>}
                    <span style={S.matIdx}>{i + 1}</span>
                  </button>
                ))}
              </div>
            )}
          </>
        )}

        {/* ⑤ 确认 */}
        {step === 5 && (
          <>
            <div style={S.hint}>出图前最后过一遍，哪项不对点「去改」。</div>
            <table style={S.table}>
              <tbody>
                {[
                  ['版式', template?.name ?? '—', 1],
                  ['文案', copyDone ? '已填好' : '还没写', 2],
                  ['发布目标', targets.length
                    ? byPlatform
                        .filter(([, g]) => g.accounts.some((a) => accIds.includes(a.id)))
                        .map(([, g]) =>
                          `${g.label}（${g.accounts.filter((a) => accIds.includes(a.id))
                            .map((a) => LANG[a.language] ?? a.language).join('、')}）`)
                        .join('　')
                    : '未选', 3],
                  ['配图', matDone ? `${materials.length} 张` : '未选', 4],
                  ['待补译', needLangs.length ? needLangs.map((l) => LANG[l]).join('、') + '（出图前自动补）' : '无', 3],
                ].map(([l, v, s]) => (
                  <tr key={l as string}>
                    <td style={S.th}>{l as string}</td>
                    <td style={S.td}>{v as string}</td>
                    <td style={S.tdR}><button style={S.link} onClick={() => go(s as number)}>去改</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button className="btn btn-primary" style={{ marginTop: 14 }}
              disabled={busy !== null || !copyDone || !targets.length}
              onClick={() => go(6)}>
              没问题，去出图 →
            </button>
          </>
        )}

        {/* ⑥ 出图 */}
        {step === 6 && (
          <>
            <div style={S.hint}>
              每个勾选各出一整套（按平台尺寸、语言字体、账号角标）。缺译文会先补。
              点图可看大图。
            </div>
            {!targets.length ? (
              <div className="alert alert-warn" style={{ fontSize: 12 }}>
                还没选平台，<button style={S.link} onClick={() => go(3)}>回第 3 步</button>。
              </div>
            ) : (
              <button className="btn btn-primary" disabled={busy !== null}
                onClick={async () => {
                  setBusy('render'); setMsg(null)
                  // 缺译文先补，否则那个语言的号出的是原文
                  if (needLangs.length) {
                    await fetch(`/api/content/${id}/translate`, {
                      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
                    }).catch(() => {})
                  }
                  const r = await fetch(`/api/content/${id}/render`, { method: 'POST' })
                  const j = await r.json().catch(() => ({}))
                  setBusy(null)
                  if (!r.ok) { setMsg({ kind: 'err', text: j.error ?? '出图失败' }); return }
                  const bad = (j.outcomes ?? []).filter((o: { status: string }) => o.status === 'failed')
                  setMsg(bad.length
                    ? { kind: 'err', text: `${j.total} 张已出，${bad.length} 个失败：${bad[0].error}` }
                    : { kind: 'ok', text: `${j.total} 张图已生成` })
                  await reload()
                }}>
                {busy === 'render'
                  ? (needLangs.length ? '补译并出图中…' : '出图中…')
                  : doneRenders.length ? '重新出图' : '开始出图'}
              </button>
            )}

            {doneRenders.map((r) => {
              const a = accounts.find((x) => x.id === r.account_id)
              return (
                <div key={r.account_id + r.spec_id} style={{ marginTop: 14 }}>
                  <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 6 }}>
                    {a?.name ?? '—'}
                    <span className="mute" style={{ fontWeight: 400, marginLeft: 6 }}>{r.urls.length} 张</span>
                  </div>
                  <div style={S.strip}>
                    {r.urls.map((u, i) => (
                      <button key={i} style={S.stripBtn}
                        onClick={() => setLightbox({ urls: r.urls, i })}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={u} alt="" style={S.stripImg} />
                      </button>
                    ))}
                  </div>
                </div>
              )
            })}
          </>
        )}

        {/* ⑦ 正文 */}
        {step === 7 && (
          <>
            <div style={S.hint}>每个勾选一版，按该号的语言、定位和语气写。可直接改，改完点别处即保存。</div>
            {!targets.length && (
              <div className="alert alert-danger" style={{ marginBottom: 12, fontSize: 12.5 }}>
                还没选账号，所以「AI 写正文」点不动 —— 正文是按账号的语言和定位一个个写的。
                <button style={S.link} onClick={() => go(3)}>去第 3 步选账号</button>
              </div>
            )}
            <button className="btn btn-primary" disabled={busy !== null || !targets.length}
              onClick={async () => {
                const j = await act('caption', `/api/content/${id}/caption`)
                if (j) { setMsg({ kind: 'ok', text: '正文已生成' }); await reload() }
              }}>
              {busy === 'caption' ? '写正文中…' : withCaption.length ? '重新生成' : 'AI 写正文'}
            </button>
            {renders.filter((r) => targets.some((a) => a.id === r.account_id)).map((r) => {
              const a = accounts.find((x) => x.id === r.account_id)
              if (!a) return null
              return (
                <div key={r.account_id + r.spec_id} style={S.capBox}>
                  <div style={{ fontSize: 12.5, fontWeight: 600, marginBottom: 5 }}>
                    {a.name}
                    <span className="mute" style={{ fontWeight: 400, marginLeft: 6 }}>
                      {LANG[a.language] ?? a.language} · {(r.caption ?? '').length} 字
                    </span>
                  </div>
                  <textarea className="input" rows={4}
                    style={{ resize: 'vertical', fontSize: 12.5, lineHeight: 1.7 }}
                    defaultValue={r.caption ?? ''}
                    onBlur={async (e) => {
                      if (e.target.value === (r.caption ?? '')) return
                      const response = await fetch(`/api/content/${id}/caption`, {
                        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
                        body: JSON.stringify({
                          account_id: a.id, caption: e.target.value, hashtags: r.hashtags ?? [],
                        }),
                      })
                      if (!response.ok) {
                        const failure = await response.json().catch(() => ({}))
                        setMsg({ kind: 'err', text: failure.error ?? '正文保存失败，请重试' }); return
                      }
                      setMsg({ kind: 'ok', text: '已保存' }); await reload()
                    }} />
                </div>
              )
            })}
          </>
        )}

        {/* ⑧ 发布：先仿真预览，再排任务 */}
        {step === 8 && (
          <>
            <div style={S.hint}>
              下面是发出去大概的样子（图 + 正文）。确认没问题再排进发布清单 ——
              小红书账号连接一次后可在发布清单里直接发送；其他平台照着清单手工发、发完贴回链接。
            </div>

            <div style={S.previewRow}>
              {targets.map((a) => {
                const r = renders.find((x) => x.account_id === a.id)
                if (!r) return null
                const sp = specs.find((s) => s.id === a.spec_id)
                return (
                  <div key={a.id} style={S.phone}>
                    <div style={S.phoneHead}>
                      <span style={S.avatar}>{(a.name || '号')[0]}</span>
                      <div>
                        <div style={{ fontSize: 11.5, fontWeight: 700 }}>{a.name}</div>
                        <div className="mute" style={{ fontSize: 9.5 }}>
                          {platNameOf(sp)} · {LANG[a.language]}
                        </div>
                      </div>
                    </div>
                    <div style={S.phoneImg}>
                      {r.urls[0]
                        // eslint-disable-next-line @next/next/no-img-element
                        ? <img src={r.urls[0]} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        : <span className="mute" style={{ fontSize: 11 }}>未出图</span>}
                      {r.urls.length > 1 && <span style={S.pageBadge}>1/{r.urls.length}</span>}
                    </div>
                    <div style={S.phoneCap}>
                      {(r.caption || '（还没写正文）').slice(0, 90)}
                      {(r.caption ?? '').length > 90 ? '…' : ''}
                      {r.hashtags?.length ? (
                        <div style={{ color: 'var(--accent)', marginTop: 3 }}>
                          {r.hashtags.slice(0, 3).map((h) => `#${h}`).join(' ')}
                        </div>
                      ) : null}
                    </div>
                  </div>
                )
              })}
            </div>

            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 14 }}>
              <button className="btn btn-primary" disabled={busy !== null || !doneRenders.length}
                onClick={async () => {
                  setBusy('sched')
                  const r = await fetch('/api/publish', {
                    method: 'POST', headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({ content_id: id }),
                  })
                  const j = await r.json().catch(() => ({}))
                  setBusy(null)
                  setMsg(r.ok
                    ? { kind: 'ok', text: `已排入 ${j.created} 条，去「发布任务」跟进` }
                    : { kind: 'err', text: j.error ?? '排入失败' })
                }}>
                {busy === 'sched' ? '排入中…' : '确认无误，排入发布清单'}
              </button>
              <a className="btn" href={`/api/content/${id}/export`}
                 style={doneRenders.length ? undefined : S.disabled}>下载图包</a>
              <Link className="btn" href="/publish">去发布任务</Link>
            </div>
          </>
        )}

        {/* 上下步 */}
        <div style={S.nav}>
          <button className="btn" disabled={step === 1} onClick={() => go(step - 1)}>← 上一步</button>
          <div style={{ flex: 1 }} />
          <span className="mute" style={{ fontSize: 11.5 }}>{step} / 8</span>
          <div style={{ flex: 1 }} />
          <button className="btn btn-primary" disabled={step === 8} onClick={() => go(step + 1)}>
            下一步 →
          </button>
        </div>
      </div>

      {/* 大图预览 */}
      {lightbox && (
        <div style={S.lbBg} onClick={() => setLightbox(null)}>
          <div style={S.lbBar} onClick={(e) => e.stopPropagation()}>
            <span style={{ fontSize: 13 }}>{lightbox.i + 1} / {lightbox.urls.length}</span>
            <div style={{ flex: 1 }} />
            <button className="btn btn-sm" onClick={() => setLightbox(null)}>关闭</button>
          </div>
          <button style={{ ...S.lbNav, left: 14 }} disabled={lightbox.i === 0}
            onClick={(e) => { e.stopPropagation(); setLightbox({ ...lightbox, i: lightbox.i - 1 }) }}>‹</button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={lightbox.urls[lightbox.i]} alt="" style={S.lbImg}
            onClick={(e) => e.stopPropagation()} />
          <button style={{ ...S.lbNav, right: 14 }} disabled={lightbox.i === lightbox.urls.length - 1}
            onClick={(e) => { e.stopPropagation(); setLightbox({ ...lightbox, i: lightbox.i + 1 }) }}>›</button>
        </div>
      )}
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  rail: {
    position: 'relative', display: 'grid', gridTemplateColumns: 'repeat(8,1fr)',
    marginBottom: 18, paddingTop: 2,
  },
  railLine: { position: 'absolute', top: 15, left: '6%', right: '6%', height: 2, background: 'var(--line)' },
  railCell: { display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5, zIndex: 1 },
  dot: {
    width: 28, height: 28, borderRadius: '50%', cursor: 'pointer',
    border: '2px solid var(--line)', background: 'var(--bg)',
    fontSize: 12, fontWeight: 700, color: 'var(--mute)',
  },
  dotOk: { borderColor: 'var(--accent)', color: 'var(--accent)', background: 'var(--panel)' },
  dotCur: { borderColor: 'var(--accent)', background: 'var(--accent)', color: '#fff' },
  dotLabel: { fontSize: 11, color: 'var(--mute)', whiteSpace: 'nowrap' },
  panel: { background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: 18 },
  panelHead: { display: 'flex', alignItems: 'center', gap: 9, marginBottom: 10 },
  hint: { fontSize: 12, color: 'var(--mute)', lineHeight: 1.8, marginBottom: 14 },
  // 示例图是真出图，小了就看不出字体和断行 —— 卡片按 104px 宽排，
  // 一行放得下四五张，又还看得清
  styleGrid: {
    display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(124px,1fr))', gap: 10,
  },
  styleCard: {
    textAlign: 'center', padding: 8, borderRadius: 8, cursor: 'pointer',
    border: '1px solid var(--line)', background: 'var(--bg)', color: 'inherit',
    display: 'flex', flexDirection: 'column', alignItems: 'center',
  },
  styleShot: {
    width: 104, aspectRatio: '3 / 4', objectFit: 'cover',
    borderRadius: 4, border: '1px solid var(--line)',
  },
  styleCardOn: { borderColor: 'var(--accent)', borderWidth: 2 },
  cards: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(210px,1fr))', gap: 10 },
  ovGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(190px,1fr))', gap: 10 },
  ovCard: {
    textAlign: 'left', padding: '11px 13px', borderRadius: 9, cursor: 'pointer',
    border: '1px solid var(--line)', background: 'var(--bg)', color: 'inherit',
  },
  ovTop: { display: 'flex', alignItems: 'center', gap: 7 },
  ovNum: {
    display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
    width: 19, height: 19, borderRadius: '50%', fontSize: 11, fontWeight: 700,
    border: '1px solid var(--accent)', color: 'var(--accent)',
  },
  pick: {
    textAlign: 'left', padding: '12px 14px', borderRadius: 9, cursor: 'pointer',
    border: '2px solid var(--line)', background: 'var(--bg)', color: 'inherit',
  },
  pickOn: { borderColor: 'var(--accent)' },
  tick: { color: 'var(--accent)', marginLeft: 6, fontSize: 11 },
  draftBox: {
    padding: 12, borderRadius: 9, border: '1px dashed var(--accent)',
    background: 'var(--bg)', marginBottom: 14,
  },
  secTabs: { display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 14 },
  secTab: {
    padding: '6px 12px', borderRadius: 6, fontSize: 12, cursor: 'pointer',
    border: '1px solid var(--line)', background: 'var(--bg)', color: 'var(--mute)',
  },
  secTabOn: { borderColor: 'var(--accent)', color: 'var(--accent)', fontWeight: 700 },
  platBox: {
    border: '2px solid var(--line)', borderRadius: 9, padding: 12, marginBottom: 10,
    background: 'var(--bg)',
  },
  platBoxOn: { borderColor: 'var(--accent)' },
  platHead: { display: 'flex', alignItems: 'center', gap: 8, marginBottom: 9 },
  langChip: {
    padding: '7px 12px', borderRadius: 7, fontSize: 12.5, cursor: 'pointer',
    border: '1.5px solid var(--line)', background: 'var(--panel)', color: 'inherit',
  },
  langChipOn: { borderColor: 'var(--accent)', color: 'var(--accent)', fontWeight: 700 },
  matGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(96px,1fr))', gap: 8 },
  matCard: {
    position: 'relative', aspectRatio: '3/4', borderRadius: 6, overflow: 'hidden',
    background: '#eef1f0', border: 'none', padding: 0, cursor: 'zoom-in',
  },
  matImg: { width: '100%', height: '100%', objectFit: 'cover' },
  matIdx: {
    position: 'absolute', top: 4, left: 4, width: 18, height: 18, borderRadius: '50%',
    background: 'var(--accent)', color: '#fff', fontSize: 10, fontWeight: 700,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  table: { width: '100%', borderCollapse: 'collapse', fontSize: 13 },
  th: { textAlign: 'left', padding: '8px 10px', borderBottom: '1px solid var(--line)', color: 'var(--mute)', fontSize: 12, width: 76 },
  td: { padding: '8px 10px', borderBottom: '1px solid var(--line)', lineHeight: 1.6 },
  tdR: { padding: '8px 10px', borderBottom: '1px solid var(--line)', textAlign: 'right', width: 56 },
  strip: { display: 'flex', gap: 6, overflowX: 'auto', paddingBottom: 4 },
  stripBtn: { flexShrink: 0, padding: 0, border: 'none', background: 'none', cursor: 'zoom-in' },
  stripImg: { height: 150, borderRadius: 5, border: '1px solid var(--line)', objectFit: 'cover', display: 'block' },
  capBox: { marginTop: 12, padding: 12, borderRadius: 8, border: '1px solid var(--line)', background: 'var(--bg)' },
  previewRow: { display: 'flex', gap: 14, flexWrap: 'wrap' },
  phone: {
    width: 210, borderRadius: 14, border: '1px solid var(--line)',
    background: 'var(--bg)', overflow: 'hidden',
  },
  phoneHead: { display: 'flex', alignItems: 'center', gap: 7, padding: '8px 10px' },
  avatar: {
    width: 24, height: 24, borderRadius: '50%', background: 'var(--accent)', color: '#fff',
    fontSize: 11, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  phoneImg: {
    position: 'relative', aspectRatio: '3/4', background: '#e8ecea',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  pageBadge: {
    position: 'absolute', top: 6, right: 6, fontSize: 9.5, color: '#fff',
    background: 'rgba(0,0,0,.5)', padding: '1px 6px', borderRadius: 8,
  },
  phoneCap: { padding: '8px 10px 10px', fontSize: 10.5, lineHeight: 1.6, whiteSpace: 'pre-wrap' },
  nav: { display: 'flex', alignItems: 'center', gap: 10, marginTop: 20, paddingTop: 14, borderTop: '1px solid var(--line)' },
  link: {
    background: 'transparent', border: 'none', padding: 0, cursor: 'pointer',
    color: 'var(--accent)', fontSize: 11.5, textDecoration: 'underline',
  },
  disabled: { pointerEvents: 'none', opacity: 0.45 },
  lbBg: {
    position: 'fixed', inset: 0, background: 'rgba(8,14,14,.92)', zIndex: 60,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  lbBar: {
    position: 'absolute', top: 0, left: 0, right: 0, height: 50,
    display: 'flex', alignItems: 'center', gap: 10, padding: '0 16px',
    color: '#fff', background: 'rgba(0,0,0,.35)',
  },
  lbImg: { maxWidth: 'min(92vw,860px)', maxHeight: '84vh', objectFit: 'contain', borderRadius: 6 },
  lbNav: {
    position: 'absolute', top: '50%', transform: 'translateY(-50%)',
    width: 42, height: 42, borderRadius: '50%', border: 'none',
    background: 'rgba(255,255,255,.14)', color: '#fff', fontSize: 24, cursor: 'pointer',
  },
}
