'use client'

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { TemplatePreview, StylePreview } from './previews'
import { PublicationResult } from '../publication-results'
import type { PublicationState } from '@/lib/publish-delivery'
import { preloadEditor } from '@/lib/editor-preload'
import { contentDate, publicationTiming } from '@/lib/publication-timing'

interface Item {
  id: string
  title: string
  topic_type: string
  status: string
  workspace_archived_at?: string | null
  material_ids: string[]
  account_ids: string[]
  updated_at: string
  created_at: string
  cover: string | null
  template: { id: string; name: string } | null
  gen_mode?: string
  generation_status?: string
  gen_material_ids?: string[]
  story_page_count?: number
  story_done_count?: number
  workflow_status?: WorkflowStatus
  publish_summary?: {
    total: number; published: number; scheduled: number; open: number; failed: number; skipped: number
    next_scheduled_at: string | null
    accounts: (PublicationState & { account_id: string; account_name: string; platform: string })[]
  }
}
interface Tpl {
  id: string; name: string; topic_type: string; page_count: number
  spec?: Record<string, unknown> | null
}
interface Style {
  id: string; name: string; note: string
  anchor?: string; align?: string; accent?: string; frame?: string
}

type WorkflowStatus = 'draft' | 'generating' | 'prepared' | 'ready' | 'scheduled' | 'partial' | 'published' | 'failed' | 'skipped' | 'archived'
const STATUS: Record<WorkflowStatus, { label: string; color: string; bg: string }> = {
  draft:     { label: '草稿',   color: '#7a6a3a', bg: '#fbf3dc' },
  generating:{ label: '生成中', color: '#2b5a7a', bg: '#e2eef7' },
  prepared:  { label: '成品未建任务', color: '#536576', bg: '#edf1f5' },
  ready:     { label: '待发布', color: '#0d4a44', bg: '#e8f3f1' },
  scheduled: { label: '已排期', color: '#73550c', bg: '#fff2c7' },
  partial:   { label: '部分已发', color: '#714b91', bg: '#f1e8f7' },
  published: { label: '交付完成', color: '#3a5a3a', bg: '#e7f2e7' },
  failed:    { label: '失败', color: '#b4442e', bg: '#fbeae6' },
  skipped:   { label: '已跳过', color: '#6a6a6a', bg: '#eee' },
  archived:  { label: '已归档', color: '#6a6a6a', bg: '#eee' },
}
const FILTERS: { value: '' | WorkflowStatus; label: string }[] = [
  { value: '', label: '工作台' }, { value: 'draft', label: '草稿' },
  { value: 'generating', label: '生成中' }, { value: 'prepared', label: '成品未建任务' }, { value: 'ready', label: '待发布' },
  { value: 'scheduled', label: '已排期' }, { value: 'partial', label: '部分已发' },
  { value: 'published', label: '交付完成' }, { value: 'failed', label: '失败' },
  { value: 'skipped', label: '已跳过' }, { value: 'archived', label: '已归档' },
]

export default function ContentListPage() {
  const router = useRouter()
  const [items, setItems] = useState<Item[]>([])
  const [tpls, setTpls] = useState<Tpl[]>([])
  const [loading, setLoading] = useState(true)
  const [creating, setCreating] = useState(false)
  const [showNew, setShowNew] = useState(false)
  // 新建先配置再落库 —— 点一下模板就插一条记录，等于没确认就产生垃圾草稿（真实反馈）
  const [newTpl, setNewTpl] = useState<string>('')
  const [newStyle, setNewStyle] = useState<string>('')
  const [newTitle, setNewTitle] = useState('')
  // 两种创作形式：套版式渲染 / 让 AI 直接生图
  // AI 生图是主路径：运营只管输入内容和参考图。版式模板降为备选
  const [newKind, setNewKind] = useState<'template' | 'aigc' | 'video'>('aigc')
  const [styles, setStyles] = useState<Style[]>([])
  // 示例图另取一次：首次要真渲染十六张，不能让新建面板干等
  const [samples, setSamples] = useState<Record<string, string>>({})
  const [setupLoading,setSetupLoading]=useState(false)
  const [samplesLoading,setSamplesLoading]=useState(false)
  const listController=useRef<AbortController|null>(null)
  const [err, setErr] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [archiveTarget, setArchiveTarget] = useState<Item | null>(null)
  const [workflow, setWorkflow] = useState<'' | WorkflowStatus>('')
  const [counts, setCounts] = useState<Record<string, number>>({})
  const [allTotal, setAllTotal] = useState(0)
  const [page, setPage] = useState(1)
  const [total, setTotal] = useState(0)
  const [search, setSearch] = useState({ q: '', from: '', to: '' })
  const [searchDraft, setSearchDraft] = useState({ q: '', from: '', to: '' })
  const pageSize = 24
  const pageCount = Math.max(1, Math.ceil(total / pageSize))
  const query = new URLSearchParams({ page: String(page), limit: String(pageSize), ...search, ...(workflow ? { workflow } : {}) }).toString()
  const [sourceTopicId, setSourceTopicId] = useState('')
  const [sourceTopicTitle, setSourceTopicTitle] = useState('')
  // 列表点开的是「成品预览」，不是把人扔进编辑流程半中间（真实反馈）
  const [pv, setPv] = useState<{
    id: string; title: string; loading: boolean
    accounts?: { id: string; name: string; spec_id: string; language: string }[]
    specs?: { id: string; label: string; platform: string; width: number; height: number }[]
    renders?: { account_id: string; status: string; caption: string
                hashtags: string[]; urls: string[] }[]
  } | null>(null)
  const [lb, setLb] = useState<{ urls: string[]; i: number } | null>(null)

  async function openPreview(it: Item) {
    // 多页 AIGC 的审核、单页重做和进度都在新向导里，旧的 content_render
    // 预览只认识账号成品，会把已经生成好的 content_page 误报成「还没有出图」。
    if (it.gen_mode === 'aigc' || it.gen_mode === 'video') { router.push(`/content/${it.id}`); return }
    // 还没出过图的直接进编辑
    if (!it.cover) { router.push(`/content/${it.id}`); return }
    setPv({ id: it.id, title: it.title, loading: true })
    const j = await fetch(`/api/content/${it.id}`).then((r) => r.json()).catch(() => null)
    if (!j) { setPv(null); router.push(`/content/${it.id}`); return }
    setPv({
      id: it.id, title: it.title, loading: false,
      accounts: j.accounts, specs: j.specs,
      renders: (j.renders ?? []).filter((r: { urls: string[] }) => r.urls?.length),
    })
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    if (params.get('new') === '1' || params.get('topic_id')) {
      setShowNew(true)
      setNewTitle(params.get('title') ?? '')
      setSourceTopicId(params.get('topic_id') ?? '')
      setSourceTopicTitle(params.get('title') ?? '')
    }
  }, [])

  useEffect(() => { void reload();return()=>listController.current?.abort() }, [query])

  useEffect(()=>{
    if(!showNew||newKind!=='template'||tpls.length) return
    const controller=new AbortController();setSetupLoading(true)
    void Promise.all(['/api/templates','/api/styles'].map(async url=>{
      const r=await fetch(url,{signal:controller.signal});if(!r.ok)throw new Error('版式读取失败');return r.json()
    })).then(([b,c])=>{if(!controller.signal.aborted){setTpls(b.templates??[]);setStyles(c.styles??[])}})
      .catch(()=>{if(!controller.signal.aborted)setErr('版式读取失败，请重新打开新建面板重试')})
      .finally(()=>{if(!controller.signal.aborted)setSetupLoading(false)})
    return()=>controller.abort()
  },[showNew,newKind,tpls.length])

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      try {
        if (document.visibilityState === 'visible') {
          const r = await fetch(`/api/content?publication_only=1&${query}`)
          if (r.ok) {
            const j = await r.json()
            if (!stopped && Array.isArray(j.items)) {
              // 发布状态每半分钟更新，封面沿用原 URL，避免全列表重新签名和重载图片。
              setItems(previous => {
                const covers = new Map(previous.map(item => [item.id, item.cover]))
                return (j.items as Item[]).map(item => ({ ...item, cover: item.cover || covers.get(item.id) || null }))
              })
              setCounts(j.counts || {}); setAllTotal(j.allTotal ?? j.total ?? 0)
              setTotal(j.total ?? 0)
            }
          }
        }
      } catch { /* 保留上次列表，下一轮再读；后台同步不依赖浏览器。 */ }
      if (!stopped) timer = setTimeout(poll, 30_000)
    }
    timer = setTimeout(poll, 30_000)
    return () => { stopped = true; clearTimeout(timer) }
  }, [query])

  async function reload() {
    listController.current?.abort()
    const controller=new AbortController();listController.current=controller
    setLoading(true); setErr(null)
    try {
    const r=await fetch(`/api/content?${query}`,{signal:controller.signal})
    const a=await r.json();if(!r.ok)throw new Error(a.error||'内容列表读取失败')
    if(controller.signal.aborted)return
    setItems(a.items ?? [])
    setCounts(a.counts ?? {})
    setAllTotal(a.allTotal ?? a.total ?? 0)
    setTotal(a.total ?? 0)
    if (page > (a.pageCount || 1)) setPage(a.pageCount || 1)
    }catch(error){if(!controller.signal.aborted)setErr(error instanceof Error?error.message:'网络中断，请重试')}
    finally{if(!controller.signal.aborted)setLoading(false)}
  }

  async function loadSamples(){
    setSamplesLoading(true)
    try {const r=await fetch('/api/styles/samples');const j=await r.json();if(!r.ok||j.error)throw new Error();setSamples(j.samples??{})}
    catch{setErr('实图示例暂时无法读取，可先按版式预览选择')}
    finally{setSamplesLoading(false)}
  }

  async function archive(it: Item) {
    const restore = !!it.workspace_archived_at
    setBusy(it.id); setErr(null); setMsg(null)
    try {
      const r = await fetch(`/api/content/${it.id}`, {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ workspace_archived: !restore }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) { setErr(j.error ?? '操作失败'); return }
      setArchiveTarget(null)
      setMsg(restore ? `已将「${it.title}」恢复到工作台` : `已归档「${it.title}」。平台帖子与 Postiz 任务未改动，文件和记录均已保留。`)
      await reload()
    } catch { setErr('网络异常，请刷新列表确认结果') }
    finally { setBusy(null) }
  }

  async function create() {
    if (newKind === 'template' && !newTpl) return
    setCreating(true); setErr(null)
    const res = await fetch('/api/content', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        gen_mode: newKind,
        template_id: newKind === 'template' ? newTpl : undefined,
        title: newTitle.trim() || undefined,
        style_id: newKind === 'template' ? (newStyle || undefined) : undefined,
        topic_id: sourceTopicId || undefined,
      }),
    })
    const j = await res.json()
    setCreating(false)
    if (!res.ok) { setErr(j.error ?? '创建失败'); return }
    router.push(`/content/${j.id}`)
  }

  return (
    <div>
      <div style={{ ...S.head, flexWrap: 'wrap' }}>
        <div style={{ flex: '1 1 300px', minWidth: 0 }}>
          <h1 style={S.h1}>内容与成品</h1>
          <p className="mute" style={{ fontSize: 13, marginTop: 4 }}>
            从每日排期开始新任务；已有稿件在这里继续制作、检查和交付。
          </p>
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <Link className="btn" href="/content/manual">上传图片与文案</Link>
          <button className="btn btn-primary" onClick={() => setShowNew(!showNew)}>
            {showNew ? '收起' : '+ 新建内容'}
          </button>
        </div>
      </div>

      <p className="small mute" style={{marginBottom:16}}>这是内容列表。<Link href="/schedule">回到每日排期安排任务 →</Link></p>
      {err && <div className="alert alert-danger" style={{ marginBottom: 14 }}>{err}</div>}
      {msg && <div className="alert alert-ok" style={{ marginBottom: 14 }}>{msg}</div>}

      {sourceTopicId && showNew && (
        <div className="alert alert-ok" style={{ marginBottom: 14 }}>
          已从选题池带入“{sourceTopicTitle || '这条选题'}”。选择创作形式后才会建立内容。
        </div>
      )}

      {showNew && (
        <div style={S.picker}>
          <div style={S.pickerTitle}>① 选创作形式</div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 18 }}>
            {([
              { v: 'aigc', t: 'AI 生图（推荐）',
                d: '写需求，逐页选图或生成背景，再调整图上文字和发布正文' },
              { v: 'template', t: '按版式生成',
                d: '选母题、填字段，真实照片当底图套模板渲染。适合要成系列、改字瞬间重出的场合' },
              { v: 'video', t: '海报视频 · 30 秒',
                d: '上传一个或多个视频，自动编排大标题与展开文案。适合 TikTok、Instagram Reels 和 YouTube Shorts' },
            ] as const).map((o) => (
              <button key={o.v}
                style={{ ...S.kindCard, ...(newKind === o.v ? S.kindCardOn : {}) }}
                onClick={() => setNewKind(o.v)}>
                <div style={{ fontWeight: 700, fontSize: 13.5 }}>{o.t}</div>
                <div className="mute" style={{ fontSize: 11.5, lineHeight: 1.6, marginTop: 4 }}>{o.d}</div>
              </button>
            ))}
          </div>

          {newKind === 'aigc' && (
            <div style={S.aigcNote}>
              三步完成：填写需求 → 编辑图文 → 导出或发布。
              每页可以从素材库选图，也可以用提示词和参考图生成背景；
              字体、文字大小、颜色和位置可单独调整，满意的底图可以保留。
            </div>
          )}

          {newKind === 'video' && (
            <div style={S.aigcNote}>
              上传自动存入素材库，也可以直接选用已有素材。选择海报风格后，自动生成 30 秒竖屏视频、封面和发布文案。
            </div>
          )}

          {newKind === 'template' && (
          <>
          <div style={S.pickerTitle}>② 选版式母题　<span className="mute" style={{ fontWeight: 400, fontSize: 12 }}>
            决定出几页、每页讲什么、要填哪些字段</span></div>
          <div style={S.tplGrid}>
            {tpls.map((t) => (
              <button key={t.id}
                style={{ ...S.tplCard, ...(newTpl === t.id ? S.tplCardOn : {}) }}
                onClick={() => setNewTpl(t.id)}>
                <div style={S.tplName}>{t.name}</div>
                <div className="mute" style={{ fontSize: 12 }}>竖版 {t.page_count} 页 · 自动适配四种规格</div>
                <TemplatePreview spec={t.spec} />
              </button>
            ))}
            {!tpls.length && <div className="mute">{setupLoading?'正在读取可用版式…':'还没有可用版式'}</div>}
          </div>

          <div style={{ ...S.pickerTitle, marginTop: 18 }}>③ 选风格　<span className="mute" style={{ fontWeight: 400, fontSize: 12 }}>
            先按版式预览选择，也可以查看同一张底图的实图效果</span></div>
          {!Object.keys(samples).length&&<button className="btn btn-sm" disabled={samplesLoading} onClick={()=>void loadSamples()}>{samplesLoading?'正在准备实图示例…':'查看风格实图示例'}</button>}
          <div style={S.styleGrid}>
            {[{ id: '', name: '自动', note: '每条内容换一种', anchor: 'center', align: 'center', accent: 'rule', frame: 'inset' },
              ...styles].map((st) => (
              <button key={st.id || 'default'}
                style={{ ...S.styleCard, ...(newStyle === st.id ? S.styleCardOn : {}) }}
                onClick={() => setNewStyle(st.id)} title={st.note}>
                {samples[st.id]
                  ? <img src={samples[st.id]} alt={st.name} style={S.styleShot} />
                  : <StylePreview anchor={st.anchor} align={st.align} accent={st.accent}
                      frame={st.frame} w={104} />}
                <div style={{ fontSize: 11.5, fontWeight: 600, marginTop: 5 }}>{st.name}</div>
                <div className="mute" style={{ fontSize: 10, lineHeight: 1.5 }}>{st.note}</div>
              </button>
            ))}
          </div>

          </>
          )}

          {<><div style={{ ...S.pickerTitle, marginTop: 18 }}>{newKind === 'template' ? '④' : '②'} 起个名字　<span className="mute" style={{ fontWeight: 400, fontSize: 12 }}>
            只是列表里好认，可留空</span></div>
          <div style={{ display: 'flex', gap: 9, alignItems: 'center', flexWrap: 'wrap' }}>
            <input className="input" style={{ maxWidth: 320 }}
              placeholder="例：新品上市预告"
              value={newTitle} onChange={(e) => setNewTitle(e.target.value)} />
            {/* 点模板不再直接落库：确认过再创建，列表里不会莫名多出草稿 */}
            <button className="btn btn-primary"
              disabled={creating || (newKind === 'template' && !newTpl)} onClick={create}>
              {creating ? '创建中…' : '创建并开始'}
            </button>
            <button className="btn btn-ghost" onClick={() => { setShowNew(false); setNewTpl('') }}>取消</button>
            {newKind === 'template' && !newTpl && (
              <span className="mute" style={{ fontSize: 12 }}>先选一个版式母题</span>
            )}
          </div></>}
        </div>
      )}

      <div style={S.filters}>
        {FILTERS.map((filter) => {
          const count = filter.value ? (counts[filter.value] ?? 0) : allTotal
          return <button key={filter.value || 'all'} className={`chip ${workflow === filter.value ? 'on' : ''}`}
            onClick={() => { setWorkflow(filter.value); setPage(1) }}>{filter.label} {count}</button>
        })}
      </div>
      {(workflow === 'prepared' || workflow === 'ready') && <p className="mute" style={{fontSize:13,margin:'-5px 0 14px'}}>
        {workflow === 'prepared' ? '已制作，但这份内容尚未建立发布任务。可能是母稿、备用稿或测试稿；其他平台版本的发布结果请查看对应内容。'
          : '已建立发布任务、尚未交付的内容。各平台的实际结果和时间显示在卡片中。'}
      </p>}
      <form onSubmit={e=>{e.preventDefault();setSearch({...searchDraft});setPage(1)}} style={{display:'flex',gap:8,alignItems:'end',flexWrap:'wrap',marginBottom:12}}>
        <label style={{fontSize:12}}>标题搜索<input className="input" aria-label="搜索内容标题" value={searchDraft.q} onChange={e=>setSearchDraft({...searchDraft,q:e.target.value})} placeholder="输入标题关键词" /></label>
        <label style={{fontSize:12}}>创建日期从<input className="input" aria-label="创建开始日期" type="date" value={searchDraft.from} onChange={e=>setSearchDraft({...searchDraft,from:e.target.value})}/></label>
        <label style={{fontSize:12}}>到<input className="input" aria-label="创建结束日期" type="date" value={searchDraft.to} onChange={e=>setSearchDraft({...searchDraft,to:e.target.value})}/></label>
        <button className="btn btn-sm" type="submit">查找</button>
        <button className="btn btn-sm" type="button" onClick={()=>{const empty={q:'',from:'',to:''};setSearchDraft(empty);setSearch(empty);setPage(1)}}>清除筛选</button>
      </form>
      <div style={{display:'flex',gap:12,alignItems:'center',flexWrap:'wrap',marginBottom:12}}>
        <span className="mute" style={{fontSize:12}}>共 {total} 篇 · 第 {page}/{pageCount} 页 · 按创建时间从新到旧（工作区时区）</span>
        <button className="btn btn-sm" disabled={loading||page<=1} onClick={()=>setPage(p=>p-1)}>上一页</button>
        <button className="btn btn-sm" disabled={loading||page>=pageCount} onClick={()=>setPage(p=>p+1)}>下一页</button>
      </div>
      <p className="mute" style={{ fontSize: 12, marginBottom: 16 }}>清理工作台仅归档隐藏，可在「已归档」中恢复。发布记录保留；平台帖子请到对应平台删除，Postiz 定时任务不会因此取消。</p>

      {loading ? (
        <div className="mute" style={{ padding: 40, textAlign: 'center' }}>载入中…</div>
      ) : !items.length ? (
        <div style={S.empty}>
          <div style={{ fontSize: 32, marginBottom: 10 }}>✎</div>
          <div>{workflow === 'archived' ? '暂无已归档内容。' : '当前分类暂无内容，可切换分类或新建内容。'}</div>
        </div>
      ) : (
        <div style={S.grid}>
          {items.map((it) => {
            const workflowState = it.workflow_status ?? 'draft'
            const st = STATUS[workflowState] ?? STATUS.draft
            return (
              <div key={it.id} style={S.card}>
                <div style={{ cursor: 'pointer' }} onClick={() => void openPreview(it)}>
                  <div style={S.thumb}>
                    {it.cover
                      // eslint-disable-next-line @next/next/no-img-element
                      ? <img src={it.cover} alt="" style={S.thumbImg} />
                      : <div style={S.thumbEmpty}>未渲染</div>}
                  </div>
                  <div style={{ padding: '10px 12px 6px' }}>
                    <div style={S.cardTitle}>{it.title}</div>
                    <div style={S.madeAt} title="按内容创建时间显示，工作区时区；不使用后续修改或同步时间">
                      <span className="mute">制作日期</span><time dateTime={it.created_at} style={{fontWeight:700}}>{contentDate(it.created_at)}</time>
                    </div>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 7, marginTop: 7, flexWrap: 'wrap' }}>
                      <span style={{ ...S.badge, color: st.color, background: st.bg }}>{st.label}</span>
                      <span className="mute" style={{ fontSize: 11 }}>
                        {it.gen_mode === 'aigc'
                          ? it.story_page_count
                            ? `${it.story_done_count ?? 0}/${it.story_page_count} 页已生成`
                            : it.gen_material_ids?.length ? '旧版内容 · 需重新策划' : '尚未策划'
                          : it.gen_mode === 'manual' ? '运营上传的成品图文' : it.gen_mode === 'video' ? '30 秒海报视频' : it.material_ids?.length ? `${it.material_ids.length} 张图` : '未选素材'}
                      </span>
                    </div>
                    {/* 用的哪个版式 —— 这是内容和版面的关联，之前看不见 */}
                    <div className="mute" style={S.tplLine} title="这条内容用的版式">
                      {it.gen_mode === 'aigc'
                        ? `✦ AI 多页内容包 · ${it.generation_status === 'running' ? '后台生成中' : '逐页策划与生成'}`
                        : it.gen_mode === 'manual' ? '手动图文' : it.gen_mode === 'video' ? '▶ 海报视频 · 30 秒 · 竖屏' : `◈ ${it.template?.name ?? '版式已删除'}`}
                    </div>
                    {!!it.publish_summary?.accounts.length && (
                      <div style={S.publishLine} onClick={e => e.stopPropagation()}>
                        {it.publish_summary.accounts.map(account => {
                          const timing = publicationTiming(account)
                          return <div key={account.account_id} style={{ borderTop: '1px solid var(--line)', paddingTop: 10, marginTop: 9 }}>
                            <div style={{display:'flex',alignItems:'center',gap:7,flexWrap:'wrap'}}>
                              <b style={S.platformBadge}>{({ x: 'X', instagram: 'Instagram', facebook: 'Facebook', threads: 'Threads', youtube: 'YouTube', tiktok: 'TikTok', xiaohongshu: '小红书' } as Record<string, string>)[account.platform] || '发布账号'}</b>
                              <span>{account.account_name}</span>
                            </div>
                            <div title={timing.note} style={{fontSize:13,fontWeight:650,color:'var(--ink)',margin:'7px 0 4px'}}>
                              {timing.label}{timing.at ? <> · <time dateTime={timing.at}>{contentDate(timing.at)}</time></> : ''}
                            </div>
                            <PublicationResult task={account} compact showCheckedAt={false} />
                          </div>
                        })}
                        <Link href={`/publish?content_id=${it.id}`}>查看发布详情 →</Link>
                      </div>
                    )}
                    {!it.publish_summary?.accounts.length && <div style={S.noPlatform}>发布平台：尚未选择<br />尚未建立发布任务</div>}
                  </div>
                </div>
                <div style={S.cardBar}>
                  <Link href={it.gen_mode === 'manual' ? `/content/manual?id=${it.id}` : `/content/${it.id}`} style={S.act} onPointerEnter={()=>preloadEditor(it.gen_mode)} onFocus={()=>preloadEditor(it.gen_mode)}>编辑</Link>
                  <Link href={`/publish?content_id=${it.id}`} style={S.act}>发布结果</Link>
                  <div style={{ flex: 1 }} />
                  <button style={S.act} disabled={busy !== null}
                    onClick={() => it.workspace_archived_at ? void archive(it) : setArchiveTarget(it)}>
                    {busy === it.id ? '处理中…' : it.workspace_archived_at ? '恢复到工作台' : '移出工作台'}
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
      {!loading && items.length > 0 && pageCount > 1 && <div style={{display:'flex',justifyContent:'center',gap:12,alignItems:'center',marginTop:20}}>
        <button className="btn btn-sm" disabled={page<=1} onClick={()=>setPage(p=>p-1)}>上一页</button>
        <span>第 {page}/{pageCount} 页</span>
        <button className="btn btn-sm" disabled={page>=pageCount} onClick={()=>setPage(p=>p+1)}>下一页</button>
      </div>}
      {archiveTarget && (
        <div style={S.pvBg}>
          <section role="alertdialog" aria-modal="true" aria-labelledby="archive-title" style={{ ...S.pvBox, maxWidth: 480, padding: 24 }}>
            <h2 id="archive-title" style={{ fontSize: 18 }}>移出工作台：{archiveTarget.title}</h2>
            <p>成片、素材和发布记录全部保留，可在「已归档」中恢复。</p>
            <p>不会删除平台帖子，也不会取消 Postiz 中的待发或定时任务；这些任务仍会继续执行。</p>
            {err && <p role="alert">{err}</p>}
            <div style={{ display: 'flex', gap: 12, marginTop: 16 }}>
              <button className="btn" disabled={busy !== null} onClick={() => setArchiveTarget(null)}>取消</button>
              <button className="btn btn-primary" disabled={busy !== null} onClick={() => void archive(archiveTarget)}>{busy ? '处理中…' : '确认归档'}</button>
            </div>
          </section>
        </div>
      )}
      {pv && (
        <div style={S.pvBg} onClick={() => setPv(null)}>
          <div style={S.pvBox} onClick={(e) => e.stopPropagation()}>
            <div style={S.pvHead}>
              <strong style={{ fontSize: 14 }}>{pv.title}</strong>
              <div style={{ flex: 1 }} />
              <Link className="btn btn-sm" href={`/content/${pv.id}`}>进入编辑</Link>
              <a className="btn btn-sm" href={`/api/content/${pv.id}/export`}>下载图包</a>
              <button className="btn btn-sm" onClick={() => setPv(null)}>关闭</button>
            </div>
            <div style={S.pvBody}>
              {pv.loading ? (
                <div className="mute" style={{ padding: 30, textAlign: 'center' }}>
                  <span className="spin" /> 载入成品…
                </div>
              ) : !pv.renders?.length ? (
                <div className="mute" style={{ padding: 30, textAlign: 'center' }}>还没有出图</div>
              ) : pv.renders.map((r) => {
                const a = pv.accounts?.find((x) => x.id === r.account_id)
                const sp = pv.specs?.find((x) => x.id === a?.spec_id)
                const vertical = (sp?.height ?? 0) >= (sp?.width ?? 1)
                return (
                  <div key={r.account_id} style={S.pvGroup}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 8 }}>
                      <span style={S.pvAvatar}>{(a?.name ?? '号')[0]}</span>
                      <div>
                        <div style={{ fontSize: 12.5, fontWeight: 700 }}>{a?.name ?? '—'}</div>
                        <div className="mute" style={{ fontSize: 10.5 }}>
                          {sp?.label} · {r.urls.length} 张
                        </div>
                      </div>
                    </div>
                    <div style={S.pvStrip}>
                      {r.urls.map((u, i) => (
                        <button key={i} style={S.pvImgBtn}
                          onClick={() => setLb({ urls: r.urls, i })}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={u} alt="" style={{
                            height: vertical ? 210 : 130, borderRadius: 6,
                            border: '1px solid var(--line)', display: 'block',
                          }} />
                        </button>
                      ))}
                    </div>
                    {r.caption && (
                      <div style={S.pvCap}>
                        {r.caption.slice(0, 160)}{r.caption.length > 160 ? '…' : ''}
                        {r.hashtags?.length ? (
                          <span style={{ color: 'var(--accent)' }}>
                            {'　'}{r.hashtags.slice(0, 4).map((h) => `#${h}`).join(' ')}
                          </span>
                        ) : null}
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </div>
        </div>
      )}

      {lb && (
        <div style={S.lbBg} onClick={() => setLb(null)}>
          <button style={{ ...S.lbNav, left: 14 }} disabled={lb.i === 0}
            onClick={(e) => { e.stopPropagation(); setLb({ ...lb, i: lb.i - 1 }) }}>‹</button>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={lb.urls[lb.i]} alt="" style={S.lbImg} onClick={(e) => e.stopPropagation()} />
          <button style={{ ...S.lbNav, right: 14 }} disabled={lb.i === lb.urls.length - 1}
            onClick={(e) => { e.stopPropagation(); setLb({ ...lb, i: lb.i + 1 }) }}>›</button>
          <span style={S.lbCount}>{lb.i + 1} / {lb.urls.length}</span>
        </div>
      )}
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  pvBg: {
    position: 'fixed', inset: 0, background: 'rgba(10,18,18,.55)', zIndex: 50,
    display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 20,
  },
  pvBox: {
    background: 'var(--panel)', borderRadius: 12, width: 'min(880px,100%)',
    maxHeight: '88vh', display: 'flex', flexDirection: 'column', overflow: 'hidden',
  },
  pvHead: {
    display: 'flex', alignItems: 'center', gap: 8, padding: '13px 16px',
    borderBottom: '1px solid var(--line)',
  },
  pvBody: { padding: 16, overflowY: 'auto' },
  pvGroup: {
    padding: 12, borderRadius: 9, border: '1px solid var(--line)',
    background: 'var(--bg)', marginBottom: 12,
  },
  pvAvatar: {
    width: 26, height: 26, borderRadius: '50%', background: 'var(--accent)', color: '#fff',
    fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  pvStrip: { display: 'flex', gap: 7, overflowX: 'auto', paddingBottom: 4 },
  pvImgBtn: { flexShrink: 0, padding: 0, border: 'none', background: 'none', cursor: 'zoom-in' },
  pvCap: { marginTop: 8, fontSize: 12, lineHeight: 1.7, whiteSpace: 'pre-wrap' },
  lbBg: {
    position: 'fixed', inset: 0, background: 'rgba(8,14,14,.93)', zIndex: 60,
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  },
  lbImg: { maxWidth: '92vw', maxHeight: '90vh', objectFit: 'contain', borderRadius: 6 },
  lbNav: {
    position: 'absolute', top: '50%', transform: 'translateY(-50%)',
    width: 42, height: 42, borderRadius: '50%', border: 'none',
    background: 'rgba(255,255,255,.14)', color: '#fff', fontSize: 24, cursor: 'pointer',
  },
  lbCount: { position: 'absolute', top: 16, left: 20, color: '#fff', fontSize: 13 },
  head: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 20 },
  h1: { fontSize: 20, fontWeight: 700 },
  picker: {
    background: 'var(--panel)', border: '1px solid var(--line)',
    borderRadius: 10, padding: 16, marginBottom: 20,
  },
  filters: { display: 'flex', flexWrap: 'wrap', gap: 7, marginBottom: 16 },
  madeAt: { display:'flex',gap:8,alignItems:'center',flexWrap:'wrap',fontSize:12,padding:'8px 9px',marginTop:9,background:'var(--bg)',borderRadius:6 },
  platformBadge: { fontSize:12,padding:'2px 7px',borderRadius:5,background:'var(--bg)',color:'var(--ink)',border:'1px solid var(--line)' },
  noPlatform: { fontSize:12,lineHeight:1.7,color:'var(--mute)',borderTop:'1px solid var(--line)',paddingTop:10,marginTop:10 },
  publishLine: { marginTop: 7, fontSize: 12, lineHeight: 1.65, color: 'var(--mute)' },
  pickerTitle: { fontSize: 13, fontWeight: 600, marginBottom: 12 },
  tplGrid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(240px,1fr))', gap: 10 },
  tplCard: {
    textAlign: 'left', padding: '12px 14px', borderRadius: 8,
    border: '1px solid var(--line)', background: 'var(--bg)', cursor: 'pointer',
  },
  kindCard: {
    flex: '1 1 260px', textAlign: 'left', padding: '13px 15px', borderRadius: 9,
    cursor: 'pointer', border: '2px solid var(--line)', background: 'var(--bg)', color: 'inherit',
  },
  kindCardOn: { borderColor: 'var(--accent)' },
  aigcNote: {
    fontSize: 12, lineHeight: 1.8, padding: '10px 13px', borderRadius: 8,
    background: 'var(--bg)', border: '1px dashed var(--accent)', marginBottom: 8,
  },
  tplCardOn: { borderColor: 'var(--accent)', borderWidth: 2, background: 'var(--panel)' },
  tplName: { fontSize: 14, fontWeight: 600, marginBottom: 4 },
  // 示例图是真出图，小了看不出字体和断行；按 104px 宽铺格子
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
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(200px,1fr))', gap: 14 },
  card: {
    display: 'block', background: 'var(--panel)', border: '1px solid var(--line)',
    borderRadius: 10, overflow: 'hidden', textDecoration: 'none', color: 'inherit',
  },
  thumb: { aspectRatio: '3/4', background: '#eef1f0', position: 'relative' },
  thumbImg: { width: '100%', height: '100%', objectFit: 'cover' as const, display: 'block' },
  thumbEmpty: {
    position: 'absolute', inset: 0, display: 'flex', alignItems: 'center',
    justifyContent: 'center', color: 'var(--mute)', fontSize: 12,
  },
  cardTitle: { fontSize: 13, fontWeight: 600, lineHeight: 1.4, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  tplLine: { fontSize: 10.5, marginTop: 5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' },
  cardBar: {
    display: 'flex', alignItems: 'center', gap: 6, padding: '6px 10px',
    borderTop: '1px solid var(--line)', background: 'var(--bg)',
  },
  act: {
    fontSize: 11.5, background: 'transparent', border: 'none', padding: 0,
    cursor: 'pointer', color: 'var(--accent)', textDecoration: 'none',
  },
  badge: { fontSize: 11, padding: '2px 7px', borderRadius: 4, fontWeight: 600 },
  empty: {
    padding: 60, textAlign: 'center', color: 'var(--mute)',
    background: 'var(--panel)', border: '1px dashed var(--line)', borderRadius: 10,
  },
}
