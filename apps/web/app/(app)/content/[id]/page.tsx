'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useParams, useRouter, useSearchParams } from 'next/navigation'
import { FieldForm, type FieldDef } from './field-form'
import dynamic from 'next/dynamic'
import Link from 'next/link'
import type { StoryPage } from './story-page-editor'
import type { StoryTiming } from '@/lib/story-timing'
const editorLoading = () => <p role="status" className="mute">正在打开编辑工作台…</p>
const Wizard = dynamic(() => import('./wizard'), { loading: editorLoading })
const AigcWizard = dynamic(() => import('./aigc-wizard'), { loading: editorLoading })
const VideoEditor = dynamic(() => import('./video-editor'), { loading: editorLoading })

interface Spec {
  id: string; platform: string; form: string; label: string
  width: number; height: number; caption_limit: number | null; hashtag_limit: number | null
}
interface Render {
  spec_id: string; account_id: string; status: string; error_msg: string | null
  caption: string; hashtags: string[]; urls: string[]
}
interface Account { id: string; name: string; spec_id: string; language: string }
interface Language { code: string; label: string; market?: string | null }
interface Material {
  id: string; title: string; url: string | null
  ai_orientation: string | null; usable: boolean
  picked_count?: number; rejected_count?: number; used_count?: number; ai_quality?: number
}

type Tab = 'material' | 'preview' | 'caption'

export default function ContentEditor() {
  const { id } = useParams<{ id: string }>()
  const router = useRouter()
  const params = useSearchParams()

  const [item, setItem] = useState<Record<string, unknown> | null>(null)
  const [loadedId,setLoadedId]=useState('')
  const [loadError,setLoadError]=useState('')
  const loadController=useRef<AbortController|null>(null)
  const [tpl, setTpl] = useState<{ name: string; field_schema: FieldDef[] } | null>(null)
  const [specs, setSpecs] = useState<Spec[]>([])
  const [accounts, setAccounts] = useState<Account[]>([])
  const [languages, setLanguages] = useState<Language[]>([])
  const [workspacePages,setWorkspacePages]=useState<{pages:StoryPage[];timing:StoryTiming}|null>(null)
  const [brandOptions,setBrandOptions]=useState<Record<string,string>|undefined>()
  const [accIds, setAccIds] = useState<string[]>([])
  const [renders, setRenders] = useState<Render[]>([])
  const [materials, setMaterials] = useState<Material[]>([])

  const [title, setTitle] = useState('')
  const [fields, setFields] = useState<Record<string, unknown>>({})
  const [matIds, setMatIds] = useState<string[]>([])
  const [specIds, setSpecIds] = useState<string[]>([])
  const [maxPages, setMaxPages] = useState<number | ''>('')
  const [lightbox, setLightbox] = useState<{ urls: string[]; i: number } | null>(null)
  const [steps, setSteps] = useState<{ name: string; ok: boolean; detail?: string; ms: number }[]>([])
  const [showScope, setShowScope] = useState(false)
  // 默认走分步引导；老手可以切到把所有东西摊开的高级编辑。
  // 选择记在本地，不用每次切
  const [mode, setMode] = useState<'wizard' | 'pro'>('wizard')
  useEffect(() => {
    if (typeof window !== 'undefined' && localStorage.getItem('workbench.editorMode') === 'pro') {
      setMode('pro')
    }
  }, [])
  const setModeSticky = (m: 'wizard' | 'pro') => {
    setMode(m)
    try { localStorage.setItem('workbench.editorMode', m) } catch { /* 隐私模式下写不了，无所谓 */ }
  }
  const [tplList, setTplList] = useState<{ id: string; name: string; page_count: number }[]>([])
  const [switching, setSwitching] = useState(false)

  const [tab, setTab] = useState<Tab>('preview')
  const [dirty, setDirty] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [msg, setMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  // 从选题池点「写这条」过来时，选题已经带在地址里，直接填进输入框
  const [brief, setBrief] = useState(() => params.get('brief') ?? '')
  const [picker, setPicker] = useState(false)

  const load = useCallback(async () => {
    loadController.current?.abort()
    const controller=new AbortController();loadController.current=controller
    setLoadError('')
    try {
    const r = await fetch(`/api/content/${id}?view=workspace`,{signal:controller.signal})
    const j = await r.json()
    if (!r.ok || !j.item || !Array.isArray(j.specs)) throw new Error(j.error || '内容读取失败，请重试')
    if(controller.signal.aborted) return
    setItem(j.item); setTpl(j.template); setSpecs(j.specs); setAccounts(j.accounts ?? []); setLanguages(j.languages ?? [])
    setWorkspacePages(j.workspace_pages??null);setBrandOptions(j.brand_options)
    setAccIds(j.item.account_ids ?? [])
    setRenders(j.renders); setMaterials(j.materials)
    setTitle(j.item.title); setFields(j.item.fields ?? {})
    setMatIds(j.item.material_ids ?? [])
    setSpecIds(j.item.spec_ids ?? [])
    setMaxPages(j.item.max_pages ?? '')
    setDirty(false)
    setLoadedId(id)
    } catch(error) { if(!controller.signal.aborted) setLoadError(error instanceof Error?error.message:'网络中断，请重试') }
  }, [id])

  useEffect(() => { void load();return()=>loadController.current?.abort() }, [load])
  useEffect(() => {
    if(!switching||tplList.length) return
    void fetch('/api/templates').then((r) => r.json()).then((j) => setTplList(j.templates ?? []))
      .catch(()=>setMsg({kind:'err',text:'版式列表读取失败，请重试'}))
  }, [switching,tplList.length])

  /** 换版式：字段对不上的会被丢掉，明确告诉人丢了哪些 */
  async function switchTpl(templateId: string) {
    if (dirty && !(await save())) return
    setBusy('switch')
    const r = await fetch(`/api/content/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ template_id: templateId }),
    })
    const j = await r.json().catch(() => ({}))
    setBusy(null); setSwitching(false)
    setMsg(r.ok
      ? {
          kind: j.dropped?.length ? 'err' : 'ok',
          text: j.dropped?.length
            ? `已换版式。这些字段新版式里没有、已不再使用：${j.dropped.join('、')}`
            : '已换版式，字段完全兼容',
        }
      : { kind: 'err', text: j.error ?? '换版式失败' })
    await load()
  }

  async function save(patch?: Record<string, unknown>) {
    setBusy('save'); setMsg(null)
    const body = patch ?? {
      title, fields, material_ids: matIds,
      spec_ids: specIds, account_ids: accIds,
      max_pages: maxPages === '' ? null : Number(maxPages),
    }
    const r = await fetch(`/api/content/${id}`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    })
    setBusy(null)
    if (!r.ok) { setMsg({ kind: 'err', text: (await r.json()).error ?? '保存失败' }); return false }
    setDirty(false)
    const j = await r.json().catch(() => ({}))
    setMsg({
      kind: 'ok',
      text: j.rejected ? `已保存 · 记下 ${j.rejected} 张被换掉，下次少推这类` : '已保存',
    })
    return true
  }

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

  async function doDraft() {
    if (!brief.trim()) { setMsg({ kind: 'err', text: '先写一句选题' }); return }
    const j = await act('draft', `/api/content/${id}/draft`, { brief, save: false })
    if (!j) return
    setFields(j.fields); setDirty(true)
    setMsg({ kind: 'ok', text: '已生成，检查后点保存' })
  }

  /** 把这条内容的每个目标账号铺成一条发布任务 */
  async function doSchedule() {
    if (dirty && !(await save())) return
    setBusy('schedule'); setMsg(null)
    const r = await fetch('/api/publish', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ content_id: id }),
    })
    const j = await r.json().catch(() => ({}))
    setBusy(null)
    setMsg(r.ok
      ? { kind: 'ok', text: `已排入 ${j.created} 个账号的发布清单，去「发布任务」里跟进` }
      : { kind: 'err', text: j.error ?? '排入失败' })
  }

  async function doAutopilot() {
    if (!brief.trim()) { setMsg({ kind: 'err', text: '先写一句选题' }); return }
    if (dirty && !(await save())) return
    setSteps([])
    const j = await act('autopilot', `/api/content/${id}/autopilot`, { brief })
    if (!j) return
    setSteps(j.steps ?? [])
    const bad = (j.steps ?? []).filter((x: { ok: boolean }) => !x.ok)
    setMsg(bad.length
      ? { kind: 'err', text: `${bad[0].name}未完成：${bad[0].detail}` }
      : { kind: 'ok', text: '出稿完成' })
    setTab('preview'); await load()
  }

  async function doReroll() {
    if (dirty && !(await save())) return
    const j = await act('reroll', `/api/content/${id}/autopick`, { reroll: true, rerender: true })
    if (!j) return
    setMsg({
      kind: j.compromises?.length ? 'err' : 'ok',
      text: j.ids?.length
        ? `已换 ${j.ids.length} 张${j.rendered ? `并重出 ${j.rendered.total} 图` : ''}` +
          (j.compromises?.length ? ` ⚠ ${j.compromises.join('；')}` : '')
        : '没有更多可换的素材了',
    })
    setTab('preview'); await load()
  }

  async function doAutoPick() {
    if (dirty && !(await save())) return
    const j = await act('pick', `/api/content/${id}/autopick`)
    if (!j) return
    setMsg({
      kind: j.compromises?.length ? 'err' : 'ok',
      text: j.ids?.length
        ? `已选 ${j.ids.length} 张` +
          (j.compromises?.length ? ` ⚠ ${j.compromises.join('；')}` : '，不合适可以点「换一批」')
        : '图库里没有合适素材',
    })
    setTab('material'); await load()
  }

  async function doRender() {
    if (dirty && !(await save())) return
    const j = await act('render', `/api/content/${id}/render`)
    if (!j) return
    const bad = (j.outcomes ?? []).filter((o: { status: string }) => o.status === 'failed')
    setMsg(bad.length
      ? { kind: 'err', text: `${j.total} 张已出，${bad.length} 个规格失败：${bad[0].error}` }
      : { kind: 'ok', text: `${j.total} 张图已生成` })
    setTab('preview'); await load()
  }

  async function doCaption() {
    if (dirty && !(await save())) return
    const j = await act('caption', `/api/content/${id}/caption`)
    if (!j) return
    setMsg({ kind: 'ok', text: '各平台文案已生成' })
    setTab('caption'); await load()
  }

  async function saveCaption(accountId: string, caption: string, hashtags: string[]) {
    setRenders((rs) => rs.map((r) => r.account_id === accountId ? { ...r, caption, hashtags } : r))
    const r = await fetch(`/api/content/${id}/caption`, {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ account_id: accountId, caption, hashtags }),
    })
    setMsg(r.ok ? { kind: 'ok', text: '文案已保存' } : { kind: 'err', text: '文案保存失败' })
  }

  // AI 生图的内容没有版式母题，tpl 永远是 null ——
  // 原来这里一并等 tpl，那种内容会永远停在「载入中」（踩过）
  if (item?.gen_mode === 'manual') return <div className="card"><h1>{String(item.title)}</h1><Link href={`/content/manual?id=${id}`} className="btn btn-primary">编辑手动图文</Link></div>
  const isAigc = (item as Record<string, unknown> | null)?.gen_mode === 'aigc'
  if (loadedId!==id || !item || (!tpl && !isAigc && item.gen_mode!=='video')) {
    return <div className="editor-opening" role="status"><Link className="small" href="/content">← 返回内容列表</Link>{loadError ? <><p role="alert">{loadError}</p><button className="btn" onClick={()=>void load()}>重新读取内容</button></> : <><h1>正在打开编辑工作台</h1><p className="mute">正在读取这套内容和页面，请稍候…</p><div className="shell-loading-panel"/></>}</div>
  }
  if (item.gen_mode === 'video') return <VideoEditor key={id} id={id} accounts={accounts} specs={specs} languages={languages} />

  if (mode === 'wizard' || isAigc) {
    return (
      <div>
        <div style={S.head}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <input
              style={S.titleInput} value={title}
              onChange={(e) => { setTitle(e.target.value); setDirty(true) }}
              onBlur={() => { if (dirty) void save({ title }) }}
              placeholder="给这条内容起个名字"
            />
          </div>
          <button className="btn" onClick={() => router.push('/content')}>返回列表</button>
        </div>
        {/* AI 生图那条线是另一套流程：说要求 → 方案 → 生图，
            没有版式和字段可填，所以走独立向导 */}
        {isAigc ? (
          <AigcWizard
            key={id}
            id={id}
            data={{ item: item as Record<string, unknown>, specs: specs as never, accounts, languages, renders, workspacePages,brandOptions }}
            reload={load}
          />
        ) : (
          <Wizard
            id={id}
            data={{
              item: item as Record<string, unknown>,
              template: tpl as never,
              specs, accounts, renders, materials,
            }}
            reload={load}
            onAdvanced={() => setModeSticky('pro')}
            initialBrief={params.get('brief') ?? ''}
          />
        )}
      </div>
    )
  }

  const renderByAcc = new Map(renders.map((r) => [r.account_id, r]))
  // 没指定就是全部启用账号
  const targets = accIds.length ? accounts.filter((a) => accIds.includes(a.id)) : accounts
  const doneCount = renders.filter((r) => r.status === 'done').length

  // 高级编辑整个是围着「版式字段」建的，AI 生图内容没有版式，
  // 放它进来就是一连串 tpl 为 null 的崩溃
  if (isAigc || !tpl) {
    return (
      <div className="mute" style={{ padding: 40, textAlign: 'center', lineHeight: 1.9 }}>
        AI 生图的内容没有版式字段，高级编辑用不上。
        <br />
        <button className="btn" style={{ marginTop: 12 }}
          onClick={() => setModeSticky('wizard')}>回到分步引导</button>
      </div>
    )
  }

  return (
    <div>
      {/* ---------- 顶栏 ---------- */}
      <div style={S.head}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <input
            style={S.titleInput} value={title}
            onChange={(e) => { setTitle(e.target.value); setDirty(true) }}
            placeholder="给这条内容起个名字"
          />
          <div className="mute" style={{ fontSize: 12, marginTop: 3, display: 'flex', alignItems: 'center', gap: 6 }}>
            <span>◈ {tpl.name}</span>
            <button style={S.linkSm} onClick={() => setSwitching(!switching)}>换版式</button>
            <span>· 发往 {targets.length} 个账号 · 已出 {doneCount} 版</span>
          </div>
          {switching && (
            <div style={S.tplSwitch}>
              <div className="mute" style={{ fontSize: 11, marginBottom: 7, lineHeight: 1.6 }}>
                换版式会换掉页序和字段结构。新版式没有的字段会失去意义 ——
                换完会告诉你丢了哪些。已出的图不会自动重渲，需要重新点「生成图片」。
              </div>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                {tplList.map((x) => (
                  <button key={x.id} className="btn btn-sm"
                    disabled={busy !== null || x.name === tpl.name}
                    onClick={() => switchTpl(x.id)}>
                    {x.name}{x.name === tpl.name ? '（当前）' : ''}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
        <div style={S.actions}>
          <button className="btn" onClick={() => setModeSticky('wizard')}>← 分步引导</button>
          <button className="btn" onClick={() => router.push('/content')}>返回</button>
          <button className="btn" disabled={!dirty || busy !== null} onClick={() => save()}>
            {busy === 'save' ? '保存中…' : dirty ? '保存' : '已保存'}
          </button>
          <button className="btn" disabled={busy !== null} onClick={doAutoPick}>
            {busy === 'pick' ? '选图中…' : '自动选图'}
          </button>
          <button className="btn" disabled={busy !== null} onClick={doCaption}>
            {busy === 'caption' ? '写文案中…' : 'AI 写文案'}
          </button>
          <button className="btn" disabled={busy !== null} onClick={doRender}>
            {busy === 'render' ? '渲染中…' : '生成图片'}
          </button>
          <a className="btn" href={`/api/content/${id}/export`}
             style={doneCount ? undefined : S.disabledLink}>导出发布包</a>
          <button className="btn" disabled={busy !== null || !doneCount} onClick={doSchedule}>
            {busy === 'schedule' ? '排入中…' : '排入发布'}
          </button>
        </div>
      </div>

      {msg && (
        <div className={msg.kind === 'ok' ? 'alert alert-ok' : 'alert alert-danger'} style={{ marginBottom: 14 }}>
          {msg.text}
        </div>
      )}

      <div style={S.cols}>
        {/* ---------- 左：文案字段 ---------- */}
        <div style={S.left}>
          <div style={S.aiBox}>
            <div style={S.aiTitle}>一键出稿</div>
            <textarea
              className="input" rows={2} style={{ resize: 'vertical', marginBottom: 8 }}
              placeholder="写一句选题，例：第一次用这款产品，最容易忽略的三件事"
              value={brief} onChange={(e) => setBrief(e.target.value)}
            />
            <button className="btn btn-primary" style={{ width: '100%' }}
              disabled={busy !== null} onClick={doAutopilot}>
              {busy === 'autopilot' ? '出稿中…' : '一键出稿'}
            </button>
            <div style={S.subActions}>
              <button style={S.link} disabled={busy !== null} onClick={doDraft}>
                {busy === 'draft' ? '…' : '只重写文案'}
              </button>
              <button style={S.link} disabled={busy !== null} onClick={doReroll}>
                {busy === 'reroll' ? '…' : '换一批图并重出'}
              </button>
            </div>

            {steps.length > 0 && (
              <div style={S.steps}>
                {steps.map((st) => (
                  <div key={st.name} style={S.step}>
                    <span style={{ color: st.ok ? 'var(--accent)' : '#b4442e' }}>
                      {st.ok ? '✓' : '✕'}
                    </span>
                    <span style={{ fontWeight: 600 }}>{st.name}</span>
                    <span className="mute" style={{ flex: 1 }}>{st.detail}</span>
                    <span className="mute">{(st.ms / 1000).toFixed(1)}s</span>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* 出哪些平台、出几页 —— 默认折叠，多数时候不用管 */}
          <div style={S.aiBox}>
            <button style={S.foldHead} onClick={() => setShowScope(!showScope)}>
              <span style={S.aiTitle}>生成范围</span>
              <span className="mute" style={{ fontSize: 11 }}>
                {accIds.length ? `${accIds.length} 个账号` : `全部 ${accounts.length} 个账号`}
                {maxPages ? ` · ${maxPages} 页` : ''}
              </span>
              <div style={{ flex: 1 }} />
              <span className="mute">{showScope ? '▾' : '▸'}</span>
            </button>
            {showScope && (<>
            <div className="mute" style={{ fontSize: 11, margin: '8px 0' }}>
              发到哪些号。每个号单独出图和写文案 —— 少选几个，出稿快很多。
            </div>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
              <span className={`chip ${accIds.length === 0 ? 'on' : ''}`}
                onClick={() => { setAccIds([]); setDirty(true) }}>全部账号</span>
              {accounts.map((a) => (
                <span key={a.id}
                  className={`chip ${accIds.includes(a.id) ? 'on' : ''}`}
                  onClick={() => {
                    setAccIds(accIds.includes(a.id)
                      ? accIds.filter((x) => x !== a.id) : [...accIds, a.id])
                    setDirty(true)
                  }}>{a.name}</span>
              ))}
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
              <span>页数上限</span>
              <input className="input" type="number" min={1} max={18} style={{ width: 88 }}
                placeholder="按版式"
                value={maxPages}
                onChange={(e) => {
                  setMaxPages(e.target.value === '' ? '' : Number(e.target.value))
                  setDirty(true)
                }} />
              <span className="mute" style={{ fontSize: 11 }}>留空按版式默认</span>
            </label>
            </>)}
          </div>

          <FieldForm
            defs={tpl.field_schema ?? []}
            value={fields}
            onChange={(v) => { setFields(v); setDirty(true) }}
          />
        </div>

        {/* ---------- 右：素材 / 预览 / 文案 ---------- */}
        <div style={S.right}>
          <div style={S.tabs}>
            {([['preview', `成品${doneCount ? ` (${doneCount})` : ''}`],
               ['material', `素材 (${matIds.length})`],
               ['caption', '各平台文案']] as [Tab, string][]).map(([k, label]) => (
              <button key={k} style={{ ...S.tab, ...(tab === k ? S.tabOn : {}) }} onClick={() => setTab(k)}>
                {label}
              </button>
            ))}
          </div>

          {tab === 'material' && (
            <MaterialTab
              materials={materials} matIds={matIds}
              onOpen={() => setPicker(true)}
              onRemove={(mid) => { setMatIds(matIds.filter((x) => x !== mid)); setDirty(true) }}
              onMove={(i, d) => {
                const n = [...matIds]; const j = i + d
                if (j < 0 || j >= n.length) return
                ;[n[i], n[j]] = [n[j], n[i]]; setMatIds(n); setDirty(true)
              }}
            />
          )}

          {tab === 'preview' && (
            <PreviewTab specs={specs} accounts={targets} renderByAcc={renderByAcc}
              onOpen={(urls, i) => setLightbox({ urls, i })} />
          )}

          {tab === 'caption' && (
            <CaptionTab
              specs={specs} accounts={targets} renderByAcc={renderByAcc}
              onChange={(aid, cap, tags) => void saveCaption(aid, cap, tags)}
            />
          )}
        </div>
      </div>

      {lightbox && (
        <Lightbox
          urls={lightbox.urls} index={lightbox.i}
          onClose={() => setLightbox(null)}
          onIndex={(i) => setLightbox({ urls: lightbox.urls, i })}
        />
      )}

      {picker && (
        <MaterialPicker
          selected={matIds}
          onClose={() => setPicker(false)}
          onDone={(ids) => { setMatIds(ids); setDirty(true); setPicker(false) }}
        />
      )}
    </div>
  )
}

// ------------------------------------------------------------
/** 成品大图。左右键翻页，点背景关闭 */
function Lightbox({ urls, index, onClose, onIndex }: {
  urls: string[]; index: number; onClose: () => void; onIndex: (i: number) => void
}) {
  useEffect(() => {
    const h = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
      if (e.key === 'ArrowLeft' && index > 0) onIndex(index - 1)
      if (e.key === 'ArrowRight' && index < urls.length - 1) onIndex(index + 1)
    }
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [index, urls.length, onClose, onIndex])

  return (
    <div style={S.lbBg} onClick={onClose}>
      <div style={S.lbBar} onClick={(e) => e.stopPropagation()}>
        <span style={{ fontSize: 13 }}>{index + 1} / {urls.length}</span>
        <div style={{ flex: 1 }} />
        <a className="btn btn-sm" href={urls[index]} download target="_blank" rel="noreferrer">下载这张</a>
        <button className="btn btn-sm" onClick={onClose}>关闭</button>
      </div>
      <button style={{ ...S.lbNav, left: 16 }} disabled={index === 0}
        onClick={(e) => { e.stopPropagation(); onIndex(index - 1) }}>‹</button>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={urls[index]} alt="" style={S.lbImg} onClick={(e) => e.stopPropagation()} />
      <button style={{ ...S.lbNav, right: 16 }} disabled={index === urls.length - 1}
        onClick={(e) => { e.stopPropagation(); onIndex(index + 1) }}>›</button>
    </div>
  )
}

function MaterialTab({ materials, matIds, onOpen, onRemove, onMove }: {
  materials: Material[]; matIds: string[]
  onOpen: () => void; onRemove: (id: string) => void; onMove: (i: number, d: number) => void
}) {
  return (
    <div>
      <div style={S.tabHint}>
        图按这个顺序依次用在封面和各图文页。封面那张必须能压字（有留白、不繁杂），
        自动选图会照这个挑。换掉哪张会被记下来，下次少推同类。
      </div>
      <button className="btn btn-primary" style={{ marginBottom: 12 }} onClick={onOpen}>选择素材</button>
      {!materials.length ? (
        <div style={S.empty}>还没选素材</div>
      ) : (
        <div style={S.matGrid}>
          {materials.map((m, i) => (
            <div key={m.id} style={S.matCard}>
              <div style={S.matThumb}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {m.url ? <img src={m.url} alt="" style={S.matImg} /> : <div style={S.empty}>无预览</div>}
                <span style={S.matIdx}>{i + 1}</span>
                {!m.usable && <span style={S.matWarn}>已标记不可用</span>}
              </div>
              <div style={S.matMeta} title="被自动选中 / 被换掉 / 已用于发布">
                {m.ai_quality ? `质量 ${m.ai_quality}` : ''}
                {(m.picked_count ?? 0) > 0 && ` · 选中 ${m.picked_count}`}
                {(m.rejected_count ?? 0) > 0 && ` · 被换 ${m.rejected_count}`}
              </div>
              <div style={S.matBar}>
                <button style={S.iconBtn} disabled={i === 0} onClick={() => onMove(i, -1)}>←</button>
                <button style={S.iconBtn} disabled={i === matIds.length - 1} onClick={() => onMove(i, 1)}>→</button>
                <div style={{ flex: 1 }} />
                <button style={{ ...S.iconBtn, color: '#b4442e' }} onClick={() => onRemove(m.id)}>✕</button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function PreviewTab({ specs, accounts, renderByAcc, onOpen }: {
  specs: Spec[]; accounts: Account[]; renderByAcc: Map<string, Render>
  onOpen: (urls: string[], i: number) => void
}) {
  const [open, setOpen] = useState<string | null>(accounts[0]?.id ?? null)
  const specOf = (id: string) => specs.find((x) => x.id === id)
  return (
    <div>
      <div style={S.tabHint}>
        同一份文案按各平台规格重排 —— 横版是左图右文并砍掉次要内容，不是把竖图裁一刀。
      </div>
      {accounts.map((a) => {
        const s = specOf(a.spec_id)
        if (!s) return null
        const r = renderByAcc.get(a.id)
        const on = open === a.id
        return (
          <div key={a.id} style={S.specBlock}>
            <button style={S.specHead} onClick={() => setOpen(on ? null : a.id)}>
              <span style={{ fontWeight: 600, fontSize: 13 }}>{a.name}</span>
              <span className="mute" style={{ fontSize: 11 }}>{s.label} {s.width}×{s.height}</span>
              <div style={{ flex: 1 }} />
              {r?.status === 'done' && <span style={S.okTag}>{r.urls.length} 张</span>}
              {r?.status === 'failed' && <span style={S.errTag}>失败</span>}
              {!r && <span className="mute" style={{ fontSize: 11 }}>未渲染</span>}
              <span className="mute">{on ? '▾' : '▸'}</span>
            </button>
            {on && (
              <div style={{ padding: '10px 12px 14px' }}>
                {r?.status === 'failed' && <div className="alert alert-danger">{r.error_msg}</div>}
                {r?.urls?.length ? (
                  <div style={S.strip}>
                    {r.urls.map((u, i) => (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img key={i} src={u} alt="" title="点击看大图"
                        onClick={() => onOpen(r.urls, i)}
                        style={{
                          ...S.stripImg,
                          aspectRatio: `${s.width}/${s.height}`,
                          width: s.width > s.height ? 260 : 132,
                        }} />
                    ))}
                  </div>
                ) : r?.status !== 'failed' && (
                  <div style={S.empty}>点右上角「生成全平台图」</div>
                )}
              </div>
            )}
          </div>
        )
      })}
    </div>
  )
}

function CaptionTab({ specs, accounts, renderByAcc, onChange }: {
  specs: Spec[]; accounts: Account[]; renderByAcc: Map<string, Render>
  onChange: (accountId: string, caption: string, hashtags: string[]) => void
}) {
  return (
    <div>
      <div style={S.tabHint}>
        每个号一版正文，语气按该号的定位来。同平台几个号发雷同文案会被判重复搬运 ——
        觉得像就改一改。改完点别处即自动保存。
      </div>
      {accounts.map((a) => {
        const sp = specs.find((x) => x.id === a.spec_id)
        if (!sp) return null
        return (
          <CaptionBox
            key={a.id} name={a.name} spec={sp} render={renderByAcc.get(a.id)}
            onSave={(cap, tags) => onChange(a.id, cap, tags)}
          />
        )
      })}
    </div>
  )
}

/** 本地编辑、失焦回存 —— 每敲一个字就发一次请求没有必要 */
function CaptionBox({ name, spec, render, onSave }: {
  name: string; spec: Spec; render?: Render; onSave: (caption: string, hashtags: string[]) => void
}) {
  const saved = render?.caption ?? ''
  const [cap, setCap] = useState(saved)
  useEffect(() => { setCap(saved) }, [saved])

  const limit = spec.caption_limit || 1000
  const over = cap.length > limit

  return (
    <div style={{ ...S.specBlock, padding: '12px 14px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
        <span style={{ fontWeight: 600, fontSize: 13 }}>{name}</span>
        <span className="mute" style={{ fontSize: 11 }}>{spec.label}</span>
        <div style={{ flex: 1 }} />
        <span style={{ fontSize: 11, color: over ? '#b4442e' : 'var(--mute)' }}>
          {cap.length} / {limit}
        </span>
      </div>
      <textarea
        className="input" rows={6} style={{ resize: 'vertical', lineHeight: 1.7, fontSize: 13 }}
        placeholder="点上方「AI 写文案」自动生成，也可以直接手写"
        value={cap}
        onChange={(e) => setCap(e.target.value)}
        onBlur={() => { if (cap !== saved) onSave(cap, render?.hashtags ?? []) }}
      />
      {render?.hashtags?.length ? (
        <div style={S.tags}>
          {render.hashtags.map((t) => <span key={t} style={S.tag}>#{t}</span>)}
        </div>
      ) : null}
    </div>
  )
}

// ------------------------------------------------------------
function MaterialPicker({ selected, onClose, onDone }: {
  selected: string[]; onClose: () => void; onDone: (ids: string[]) => void
}) {
  const [list, setList] = useState<Material[]>([])
  const [picked, setPicked] = useState<string[]>(selected)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    void (async () => {
      const r = await fetch('/api/materials?limit=200')
      const j = await r.json()
      setList(j.materials ?? [])
      setLoading(false)
    })()
  }, [])

  const toggle = (id: string) =>
    setPicked(picked.includes(id) ? picked.filter((x) => x !== id) : [...picked, id])

  return (
    <div style={S.modalBg} onClick={onClose}>
      <div style={S.modal} onClick={(e) => e.stopPropagation()}>
        <div style={S.modalHead}>
          <strong style={{ fontSize: 14 }}>选择素材</strong>
          <span className="mute" style={{ fontSize: 12 }}>已选 {picked.length} 张，点击顺序即排列顺序</span>
          <div style={{ flex: 1 }} />
          <button className="btn" onClick={onClose}>取消</button>
          <button className="btn btn-primary" onClick={() => onDone(picked)}>确定</button>
        </div>
        <div style={S.modalBody}>
          {loading ? <div className="mute">载入中…</div> : !list.length ? (
            <div style={S.empty}>图库还是空的，先去「图库」上传</div>
          ) : (
            <div style={S.pickGrid}>
              {list.map((m) => {
                const i = picked.indexOf(m.id)
                return (
                  <button key={m.id} style={{ ...S.pickCard, ...(i >= 0 ? S.pickOn : {}) }}
                    onClick={() => toggle(m.id)}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {m.url ? <img src={m.url} alt="" style={S.matImg} /> : <div style={S.empty}>无预览</div>}
                    {i >= 0 && <span style={S.pickIdx}>{i + 1}</span>}
                    {!m.usable && <span style={S.matWarn}>已标记不可用</span>}
                  </button>
                )
              })}
            </div>
          )}
        </div>
      </div>
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  head: { display: 'flex', gap: 16, alignItems: 'flex-start', marginBottom: 16 },
  titleInput: {
    width: '100%', fontSize: 19, fontWeight: 700, border: 'none', outline: 'none',
    background: 'transparent', padding: 0, color: 'inherit',
  },
  actions: { display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' },
  disabledLink: { pointerEvents: 'none', opacity: 0.45 },
  cols: { display: 'grid', gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.1fr)', gap: 18, alignItems: 'start' },
  left: {
    background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10,
    padding: 18, display: 'flex', flexDirection: 'column', gap: 18,
  },
  right: { background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, padding: 14 },
  aiBox: { background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: 8, padding: 12 },
  aiTitle: { fontSize: 12, fontWeight: 700 },
  linkSm: {
    background: 'transparent', border: 'none', padding: 0, cursor: 'pointer',
    color: 'var(--accent)', fontSize: 11.5, textDecoration: 'underline',
  },
  tplSwitch: {
    marginTop: 8, padding: 10, borderRadius: 8,
    border: '1px solid var(--line)', background: 'var(--bg)',
  },
  foldHead: {
    display: 'flex', alignItems: 'center', gap: 8, width: '100%',
    background: 'transparent', border: 'none', padding: 0, cursor: 'pointer',
    textAlign: 'left', color: 'inherit',
  },
  subActions: { display: 'flex', gap: 14, marginTop: 8, justifyContent: 'center' },
  link: {
    background: 'transparent', border: 'none', padding: 0, cursor: 'pointer',
    color: 'var(--mute)', fontSize: 11, textDecoration: 'underline',
  },
  tabs: { display: 'flex', gap: 6, marginBottom: 12, borderBottom: '1px solid var(--line)' },
  tab: {
    padding: '7px 12px', fontSize: 13, border: 'none', background: 'transparent',
    cursor: 'pointer', color: 'var(--mute)', borderBottom: '2px solid transparent', marginBottom: -1,
  },
  tabOn: { color: 'var(--accent)', fontWeight: 600, borderBottomColor: 'var(--accent)' },
  tabHint: { fontSize: 11, color: 'var(--mute)', lineHeight: 1.6, marginBottom: 12 },
  empty: { padding: 24, textAlign: 'center', color: 'var(--mute)', fontSize: 12 },
  matGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(110px,1fr))', gap: 10 },
  matCard: { border: '1px solid var(--line)', borderRadius: 7, overflow: 'hidden' },
  matThumb: { position: 'relative', aspectRatio: '1', background: '#eef1f0' },
  matImg: { width: '100%', height: '100%', objectFit: 'cover', display: 'block' },
  matIdx: {
    position: 'absolute', top: 5, left: 5, width: 19, height: 19, borderRadius: '50%',
    background: 'var(--accent)', color: '#fff', fontSize: 11, fontWeight: 700,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  matWarn: {
    position: 'absolute', bottom: 0, left: 0, right: 0, background: 'rgba(180,68,46,.88)',
    color: '#fff', fontSize: 10, textAlign: 'center', padding: '2px 0',
  },
  matBar: { display: 'flex', gap: 3, padding: 5, alignItems: 'center' },
  matMeta: { fontSize: 10, color: 'var(--mute)', padding: '5px 6px 0', lineHeight: 1.4 },
  steps: {
    marginTop: 10, borderTop: '1px solid var(--line)', paddingTop: 8,
    display: 'flex', flexDirection: 'column', gap: 5,
  },
  step: { display: 'flex', gap: 7, alignItems: 'center', fontSize: 11 },
  lbBg: {
    position: 'fixed', inset: 0, background: 'rgba(8,14,14,.92)', zIndex: 60,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  lbBar: {
    position: 'absolute', top: 0, left: 0, right: 0, height: 52,
    display: 'flex', alignItems: 'center', gap: 10, padding: '0 16px',
    color: '#fff', background: 'rgba(0,0,0,.35)',
  },
  lbImg: {
    maxWidth: 'min(92vw, 900px)', maxHeight: '84vh', objectFit: 'contain',
    borderRadius: 6, boxShadow: '0 20px 60px rgba(0,0,0,.5)',
  },
  lbNav: {
    position: 'absolute', top: '50%', transform: 'translateY(-50%)',
    width: 44, height: 44, borderRadius: '50%', border: 'none',
    background: 'rgba(255,255,255,.14)', color: '#fff', fontSize: 26,
    cursor: 'pointer', lineHeight: 1,
  },
  iconBtn: {
    width: 22, height: 22, borderRadius: 4, border: '1px solid var(--line)',
    background: 'var(--panel)', cursor: 'pointer', fontSize: 11, lineHeight: 1,
  },
  specBlock: { border: '1px solid var(--line)', borderRadius: 8, marginBottom: 10, overflow: 'hidden' },
  specHead: {
    display: 'flex', alignItems: 'center', gap: 8, width: '100%', padding: '10px 12px',
    background: 'var(--bg)', border: 'none', cursor: 'pointer', textAlign: 'left',
  },
  okTag: { fontSize: 11, color: '#0d4a44', background: '#e8f3f1', padding: '2px 7px', borderRadius: 4 },
  errTag: { fontSize: 11, color: '#b4442e', background: '#fbeae6', padding: '2px 7px', borderRadius: 4 },
  strip: { display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 6 },
  stripImg: {
    flexShrink: 0, borderRadius: 5, border: '1px solid var(--line)',
    objectFit: 'cover', cursor: 'zoom-in',
  },
  tags: { display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 8 },
  tag: { fontSize: 11, color: 'var(--accent)', background: 'var(--bg)', padding: '2px 7px', borderRadius: 4 },
  modalBg: {
    position: 'fixed', inset: 0, background: 'rgba(10,20,20,.5)', zIndex: 50,
    display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24,
  },
  modal: {
    background: 'var(--panel)', borderRadius: 12, width: 'min(900px,100%)',
    maxHeight: '86vh', display: 'flex', flexDirection: 'column', overflow: 'hidden',
  },
  modalHead: {
    display: 'flex', alignItems: 'center', gap: 10, padding: '14px 16px',
    borderBottom: '1px solid var(--line)',
  },
  modalBody: { padding: 16, overflowY: 'auto' },
  pickGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(110px,1fr))', gap: 10 },
  pickCard: {
    position: 'relative', aspectRatio: '1', padding: 0, borderRadius: 7, overflow: 'hidden',
    border: '2px solid var(--line)', background: '#eef1f0', cursor: 'pointer',
  },
  pickOn: { borderColor: 'var(--accent)' },
  pickIdx: {
    position: 'absolute', top: 5, left: 5, width: 20, height: 20, borderRadius: '50%',
    background: 'var(--accent)', color: '#fff', fontSize: 11, fontWeight: 700,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
}
