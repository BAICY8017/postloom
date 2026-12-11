'use client'

// ============================================================
// 发布任务
//
// 一条内容 × 一个账号 = 一个任务。小红书只导出素材供人工发布，其余已授权的
// 图文平台交给 Postiz；公开链接或 TikTok 收件箱送达由后台核实。
// ============================================================
import { useCallback, useEffect, useState, useRef } from 'react'
import { APP_TIMEZONE, localDate, localDateTimeInput, localIso } from '@/lib/timezone'
import Link from 'next/link'
import { PublicationResult } from '../publication-results'
import { ContactNotice } from './contact-notice'
import {NativeSyncStatus} from '../native-sync-status'
import {browserConfirmed,publicationBucket} from '@/lib/publish-delivery'
import type {nativeCoverage} from '@/lib/native-publications'

interface Task {
  id: string
  closed_at?: string | null
  closed_reason?: string | null
  closed_username?: string | null
  native_verified?: boolean
  external_record?: boolean
  snapshot_only?: boolean
  source_url?: string | null
  content_id: string
  account_id: string
  content_title: string
  account_name: string
  platform: string
  scheduled_at: string | null
  status: string
  published_url: string | null
  note: string | null
  cover: string | null
  images: number
  caption: string
  hashtags: string[]
  render_ok: boolean
  render_engine: string
  postiz_post_id: string | null
  postiz_status: string | null
  postiz_synced_at?: string | null
  postiz_checked_at?: string | null
  postiz_sync_error?: string | null
  created_at: string
  submitted_at?: string | null
  publisher_username?: string | null
  created_username?: string | null
  publisher_info_unavailable?: boolean
  error: string | null
  manual_published_url?: string | null
  manual_confirmed_at?: string | null
  manual_confirmed_username?: string | null
  publish_caption: string
  caption_error?: string
  contact_setup_needed?: boolean
  contact_url?: string
  contact_profile_url?: string
}

const STATUS: Record<string, { label: string; color: string; bg: string }> = {
  pending:   { label: '待发', color: '#7a6a3a', bg: '#fbf3dc' },
  ready:     { label: '就绪', color: '#2b5a7a', bg: '#e2eef7' },
  published: { label: '已交付', color: '#3a5a3a', bg: '#e7f2e7' },
  skipped:   { label: '跳过', color: '#6a6a6a', bg: '#eee' },
  failed:    { label: '失败', color: '#b4442e', bg: '#fbeae6' },
}

const POSTIZ_PLATFORMS = new Set(['facebook', 'instagram', 'threads', 'x', 'tiktok', 'youtube'])
const PLATFORM_LABEL: Record<string, string> = {
  facebook: 'Facebook', instagram: 'Instagram', threads: 'Threads', x: 'X',
  tiktok: 'TikTok', youtube: 'YouTube', xiaohongshu: '小红书',
}

/**
 * 今天 / 明天 / 具体日期，比裸时间戳好读。
 * 「今天」按工作区时区算，不按浏览器所在时区：排期、看板、统计都用工作区时区，
 * 出差或远程的同事用本机时区看，会把同一条任务看成另一天、另一个钟点。
 */
function dayLabel(iso: string | null) {
  const ms = iso ? Date.parse(iso) : NaN
  if (!Number.isFinite(ms)) return '未排期'
  const day = localDate(ms), hm = localDateTimeInput(ms).slice(11, 16)
  const diff = Math.round((Date.parse(day + 'T00:00:00Z') - Date.parse(localDate() + 'T00:00:00Z')) / 86400000)
  if (diff === 0) return `今天 ${hm}`
  if (diff === 1) return `明天 ${hm}`
  if (diff === -1) return `昨天 ${hm}`
  if (diff < 0) return `逾期 ${-diff} 天`
  return `${Number(day.slice(5, 7))}/${Number(day.slice(8, 10))} ${hm}`
}

function dateTime(value?: string | null) {
  if (!value || !Number.isFinite(Date.parse(value))) return '未记录'
  return new Date(value).toLocaleString('zh-CN', { timeZone: APP_TIMEZONE, hour12: false,
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

// 计划时间输入框里的值是工作区时区的钟点，回填和保存必须用同一个时区换算，否则存进去的时间会偏几个小时。
function localDateTime(value:string|null) {
  return value&&Number.isFinite(Date.parse(value))?localDateTimeInput(value):''
}
const completeDateTime=(value:string)=>/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(value)&&Number.isFinite(Date.parse(value))

export default function PublishPage() {
  const [tasks, setTasks] = useState<Task[]>([])
  const [search,setSearch]=useState({q:'',from:'',to:''})
  const [searchDraft,setSearchDraft]=useState({q:'',from:'',to:''})
  const [page,setPage]=useState(1)
  const [pages,setPages]=useState(1)
  const [total,setTotal]=useState(0)
  const [counts,setCounts]=useState<Record<string,number>>({})
  const loadSequence=useRef(0)
  const [filter, setFilter] = useState('')
  const [platformFilter, setPlatformFilter] = useState('')
  const [synchronization,setSynchronization]=useState<{synced_at:string|null;state:string;message:string}|null>(null)
  const [native,setNative]=useState<ReturnType<typeof nativeCoverage>>()
  const [syncing, setSyncing] = useState(false)
  const [loading, setLoading] = useState(true)
  const [open, setOpen] = useState<string | null>(null)
  const [msg, setMsg] = useState<string | null>(null)
  const [msgError, setMsgError] = useState(false)
  const [publishing, setPublishing] = useState<string | null>(null)
  const [publishConfirm, setPublishConfirm] = useState<string | null>(null)
  const [focusContentId, setFocusContentId] = useState<string | null>(null)
  const [queryReady, setQueryReady] = useState(false)
  const [focusTaskId,setFocusTaskId]=useState<string|null>(null)
  const [closeReasons,setCloseReasons]=useState<Record<string,string>>({})
  const [confirmUrls,setConfirmUrls]=useState<Record<string,string>>({})
  const [scheduleDrafts,setScheduleDrafts]=useState<Record<string,string>>({})
  const [revokeId,setRevokeId]=useState<string|null>(null)
  const [captionDrafts,setCaptionDrafts]=useState<Record<string,string>>({})
  const [tagDrafts,setTagDrafts]=useState<Record<string,string>>({})

  useEffect(() => {
    const readLocation = () => {
    const params = new URLSearchParams(window.location.search)
    const find={q:params.get('q')||'',from:params.get('from')||'',to:params.get('to')||''}
    setSearch(find);setSearchDraft(find);setPlatformFilter(params.get('platform')||'');setPage(Math.max(1,Number(params.get('page'))||1))
    const contentId = params.get('content_id')
    const status = params.get('status') || ''
    setFilter(['open','processing','success','public','inbox','attention','manual'].includes(status)?status:'')
    const taskId=params.get('task_id');setFocusTaskId(taskId)
    setOpen(taskId||null)
    setFocusContentId(contentId)
    if (contentId) {
      const created = Number(params.get('created') ?? 0)
      setMsg(params.get('copy_warning') === '1'
        ? created
          ? `已建立 ${created} 个发布任务；账号文案改写失败，暂时使用统一母文案`
          : '发布任务已建立；账号文案改写失败，暂时使用统一母文案'
        : created ? `已建立 ${created} 个发布任务，已为你打开这套内容` : '已为你打开这套内容的发布任务')
      setMsgError(params.get('copy_warning') === '1')
    }
    setQueryReady(true)
    }
    readLocation()
    window.addEventListener('popstate',readLocation)
    return()=>window.removeEventListener('popstate',readLocation)
  }, [])

  useEffect(()=>{
    if(!queryReady)return
    const params=new URLSearchParams()
    if(focusTaskId)params.set('task_id',focusTaskId)
    else if(focusContentId)params.set('content_id',focusContentId)
    else if(filter)params.set('status',filter)
    if(platformFilter)params.set('platform',platformFilter)
    for(const [key,value] of Object.entries(search))if(value)params.set(key,value)
    if(page>1)params.set('page',String(page))
    window.history.replaceState(null,'',params.size?`/publish?${params}`:'/publish')
  },[queryReady,focusTaskId,focusContentId,filter,platformFilter,search,page])

  function clearFilters(){
    const empty={q:'',from:'',to:''};setSearch(empty);setSearchDraft(empty);setFilter('');setPlatformFilter('');setPage(1);setFocusContentId(null);setFocusTaskId(null);setOpen(null)
  }

  const load = useCallback(async (quiet = false) => {
    if (!queryReady) return
    if (!quiet) setLoading(true)
    const sequence=++loadSequence.current
    const query=new URLSearchParams({...search,page:String(page)})
    if(focusTaskId)query.set('task_id',focusTaskId)
    else if(focusContentId)query.set('content_id',focusContentId)
    else if(filter)query.set('status',filter)
    if(platformFilter)query.set('platform',platformFilter)
    try {
    const response = await fetch(`/api/publish?${query}`)
    const j = await response.json()
    if (!response.ok) throw new Error('发布列表读取失败，请重试')
    if(sequence!==loadSequence.current)return
    const next = (j.tasks ?? []) as Task[]
    setTotal(j.total??next.length);setPages(j.pages??1);setCounts(j.counts??{})
    if(j.page&&j.page!==page)setPage(j.page)
    setTasks(next)
    setSynchronization(j.synchronization ?? null)
    setNative(j.native)
    if (focusContentId && next.length) setOpen((current) => current ?? next[0].id)
    } catch (e) { if (!quiet && sequence===loadSequence.current) { setMsg(e instanceof Error ? e.message : '读取失败'); setMsgError(true) } }
    finally { if (sequence===loadSequence.current) setLoading(false) }
  }, [filter, focusContentId, focusTaskId, queryReady, search, platformFilter, page])

  useEffect(() => { void load() }, [load])

  useEffect(() => {
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const poll = async () => {
      if (document.visibilityState === 'visible') await load(true)
      if (!stopped) timer = setTimeout(poll, 30_000)
    }
    timer = setTimeout(poll, 30_000)
    return () => { stopped = true; clearTimeout(timer) }
  }, [load])

  async function syncAll() {
    setSyncing(true)
    try {
      const response = await fetch('/api/publish/sync', { method: 'POST' })
      const j = await response.json()
      if (!response.ok) throw new Error(j.error || '核对失败')
      setMsg(`已同步发布服务记录，并请求后台更新社媒账号原帖。已核对 ${j.checked} 条待更新任务${j.failed ? `，其中 ${j.failed} 条暂未核实，已保留上次结果` : ''}`)
      setMsgError(j.failed > 0)
      await load(true)
    } catch (e) { setMsg(e instanceof Error ? e.message : '核对失败'); setMsgError(true) }
    finally { setSyncing(false) }
  }

  async function submitToPostiz(t: Task) {
    setPublishing(t.id); setMsg(null); setMsgError(false)
    try {
      const response = await fetch('/api/publish/postiz', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task_id: t.id }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || '提交 Postiz 失败')
      setMsg(body.warning || (t.platform === 'tiktok' ? 'Postiz 已接收，正在等待 TikTok 确认收件箱送达。' : 'Postiz 已接收，正在核对平台发布结果。'))
      setMsgError(Boolean(body.warning))
      await load()
    } catch (error) {
      setMsg(error instanceof Error ? error.message : '提交 Postiz 失败')
      setMsgError(true)
    } finally {
      setPublishing(null)
    }
  }

  async function syncPostiz(t: Task) {
    setPublishing(t.id); setMsg(null); setMsgError(false)
    try {
      const response = await fetch('/api/publish/postiz', {
        method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ task_id: t.id }),
      })
      const body = await response.json().catch(() => ({}))
      if (!response.ok) throw new Error(body.error || '刷新发布结果失败')
      setMsg(body.published ? '平台已发布，链接已自动写回' : (body.message || 'Postiz 仍在处理中'))
      setMsgError(Boolean(body.failed || body.platform_warning))
      await load()
    } catch (error) {
      setMsg(error instanceof Error ? error.message : '刷新发布结果失败')
      setMsgError(true)
    } finally {
      setPublishing(null)
    }
  }

  async function patch(id: string, body: Record<string, unknown>) {
    setPublishing(id)
    setMsg(null);setMsgError(false)
    try {
    const r = await fetch('/api/publish', {
      method: 'PATCH', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, ...body }),
    })
    const j=await r.json().catch(()=>({}))
    if (!r.ok) throw new Error(j.error||'保存失败')
    setTasks(ts=>ts.map(t=>t.id===id?{...t,...body} as Task:t))
    setMsg('已保存');await load(true);return true
    }catch(error){setMsg(error instanceof Error?error.message:'网络异常，未确认保存成功，请重试');setMsgError(true);return false}
    finally{setPublishing(null)}
  }

  async function confirmMobile(t:Task,source:'mobile'|'browser'|'youtube_studio'='mobile') {
    const url=(confirmUrls[t.id]??t.manual_published_url??'').trim()
    if(!url){setMsg(source==='browser'?'请先粘贴已核对的完整 X 原帖链接':'请先粘贴已发布视频的完整链接');setMsgError(true);return}
    setPublishing(t.id);setMsg(null);setMsgError(false)
    try{
      const r=await fetch('/api/publish/confirm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({task_id:t.id,url,source})})
      const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'确认保存失败')
      if(j.confirmation)setTasks(ts=>ts.map(task=>task.id===t.id?{...task,...j.confirmation}:task))
      setMsg(j.message);await load(true)
    }catch(error){setMsg(error instanceof Error?error.message:'网络异常，请重试');setMsgError(true)}
    finally{setPublishing(null)}
  }

  async function editPendingCaption(t: Task) {
    setPublishing(t.id); setMsg(null); setMsgError(false)
    try {
      const caption=captionDrafts[t.id] ?? t.caption
      const hashtags=(tagDrafts[t.id] ?? t.hashtags.join(' ')).split(/\s+/).filter(Boolean)
      const r=await fetch('/api/publish/edit-caption',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({task_id:t.id,caption,hashtags})})
      const j=await r.json().catch(()=>({})); if(!r.ok)throw new Error(j.error||'保存失败')
      setMsg('正文已保存，请核对预览后发布'); await load(true)
    } catch(e) { setMsg(e instanceof Error?e.message:'保存失败');setMsgError(true) }
    finally {setPublishing(null)}
  }

  async function revokeMobile(t:Task) {
    setPublishing(t.id)
    try{
      const r=await fetch(`/api/publish/confirm?task_id=${encodeURIComponent(t.id)}`,{method:'DELETE'})
      const j=await r.json().catch(()=>({}));if(!r.ok)throw new Error(j.error||'撤销失败')
      setTasks(ts=>ts.map(task=>task.id===t.id?{...task,manual_confirmed_at:null,manual_published_url:null,manual_confirmed_username:null}:task))
      setConfirmUrls(v=>({...v,[t.id]:''}));setRevokeId(null);setMsg('人工登记已撤销，请核对后重新确认');setMsgError(false);await load(true)
    }catch(error){setMsg(error instanceof Error?error.message:'撤销失败，请重试');setMsgError(true)}
    finally{setPublishing(null)}
  }

  async function copy(text: string) {
    try {
      await navigator.clipboard.writeText(text)
      setMsg('正文已复制，去平台粘贴即可')
      setMsgError(false)
      setTimeout(() => { setMsg(null); setMsgError(false) }, 2500)
    } catch {
      setMsg('复制失败，请手动选中')
      setMsgError(true)
    }
  }

  const due = tasks.filter((t) =>
    ['pending', 'ready'].includes(t.status) && t.scheduled_at &&
    new Date(t.scheduled_at) <= new Date())
  const visibleTasks=tasks.filter(t=>!platformFilter||t.platform===platformFilter)

  return (
    <div className="ops-page publish-page">

      <header className="ops-head"><div><div className="ops-kicker">内容运营 / 发布记录</div><h1>发布中心</h1><p>查找原帖、下载成品，或继续处理待发任务。</p></div><div className="ops-actions"><Link className="btn" href="/content">内容与成品</Link><button className="btn btn-primary" disabled={syncing} onClick={()=>void syncAll()}>{syncing?'正在核对…':'核对最新结果'}</button></div></header>
      <section className="ops-panel ops-filter-panel" aria-label="发布记录筛选">
        <div className="ops-tabs" aria-label="发布状态">{([['','全部记录'],['open','待交付'],['attention','需要处理'],['processing','处理中'],['public','实际公开'],['manual','人工已发'],['inbox','收件箱'],['success','交付成功'],['skipped','已结案 / 跳过']] as const).map(([v,l])=><button key={v} type="button" aria-pressed={!focusContentId&&!focusTaskId&&filter===v} onClick={()=>{setFocusContentId(null);setFocusTaskId(null);setOpen(null);setPage(1);setFilter(v)}}>{l}<small>{counts[v||'all']??'—'}</small></button>)}</div>
        <form className="ops-filters" onSubmit={e=>{e.preventDefault();setSearch(searchDraft);setPage(1)}}>
          <label className="ops-search">主题、账号或原帖链接<input className="input" aria-label="搜索发布记录" placeholder="如：新品、开业活动，或粘贴原帖链接" value={searchDraft.q} onChange={e=>setSearchDraft({...searchDraft,q:e.target.value})}/></label>
          <label>记录日期从<input className="input" type="date" aria-label="记录开始日期" value={searchDraft.from} onChange={e=>setSearchDraft({...searchDraft,from:e.target.value})}/></label>
          <label>到<input className="input" type="date" aria-label="记录结束日期" value={searchDraft.to} min={searchDraft.from||undefined} onChange={e=>setSearchDraft({...searchDraft,to:e.target.value})}/></label>
          <button className="btn btn-primary" type="submit">搜索</button><button className="btn" type="button" onClick={clearFilters}>清除筛选</button>
        </form>
        <div className="ops-tabs" aria-label="发布平台"><button aria-pressed={!platformFilter} onClick={()=>{setPlatformFilter('');setPage(1)}}>全部平台</button>{Object.entries(PLATFORM_LABEL).map(([key,label])=><button key={key} aria-pressed={platformFilter===key} onClick={()=>{setPlatformFilter(key);setPage(1)}}>{label}</button>)}<button onClick={()=>{const day=new Date(Date.now()+9*3600_000).toISOString().slice(0,10);const next={...search,q:'',from:day,to:day};setSearch(next);setSearchDraft(next);setPage(1)}}>今天记录</button></div>
      </section>
      {(focusTaskId||focusContentId) && <div className="ops-sync">正在查看{focusTaskId?'指定任务':'这套内容的任务'}。<button className="btn btn-sm" style={{marginLeft:12}} onClick={clearFilters}>返回全部记录</button></div>}
      <div className="ops-section-head"><span className="ops-support">找到 <b>{total}</b> 条记录 · 第 {page} / {pages} 页</span><div className="ops-actions"><button className="btn btn-sm" aria-label="上一页记录" disabled={loading||page<=1} onClick={()=>{setPage(p=>p-1);setOpen(null)}}>上一页</button><button className="btn btn-sm" aria-label="下一页记录" disabled={loading||page>=pages} onClick={()=>{setPage(p=>p+1);setOpen(null)}}>下一页</button><details className="ops-support"><summary>日期说明</summary><p>按记录时间从新到旧。本站任务按创建时间，原生同步记录按平台返回时间；均为工作区时区。</p></details></div></div>

      {msg && <div className={`alert ${msgError ? 'alert-warn' : 'alert-ok'}`} style={{ marginBottom: 14 }}>{msg}</div>}
      <details className="ops-sync"><summary>同步状态与使用说明{native?.channels.some(c=>c.state!=='ok'||c.stale)?' · 有账号待检查':''}</summary>
        {synchronization && <p className={synchronization.state==='ok'?'mute':'alert alert-warn'}>{synchronization.message} 最近完整同步：{dateTime(synchronization.synced_at)}（工作区时区）。</p>}
        <NativeSyncStatus data={native}/><p>后台每分钟核对处理中任务，每五分钟同步完整记录。<Link href="/connections">查看平台连接</Link></p>
        <p>实际公开包含平台核实与附有效原帖链接的人工确认；人工登记、收件箱是交付来源，数量可能与公开重叠，不能相加。仅送达收件箱或人工标已发但无原帖，不计公开。小红书手动发布后，在原任务保存原帖链接即可同步统计。</p>
      </details>
      {due.length > 0 && (
        <div className="alert alert-warn" style={{ marginBottom: 14 }}>
          <b>{due.length} 条已到点还没发</b>：{due.slice(0, 3).map((t) => t.account_name).join('、')}
          {due.length > 3 ? ' 等' : ''}
        </div>
      )}

      {loading ? (
        <div className="mute" style={{ padding: 40, textAlign: 'center' }}>载入中…</div>
      ) : !visibleTasks.length ? (
        <div style={S.empty}>
          <div style={{ fontSize: 30, marginBottom: 10 }}>↑</div>
          <div>{filter || platformFilter || search.q || search.from || search.to || focusContentId || focusTaskId ? '当前范围没有待显示的任务。' : '还没有发布任务。'}</div>
          <div className="mute" style={{ fontSize: 12, marginTop: 6 }}>
            {filter || platformFilter || search.q || search.from || search.to || focusContentId || focusTaskId ? <>TikTok 已送达任务可在“发布成功”或“已送达收件箱”查看，其他任务请切换“全部”和“全部平台”。</> : <>去<Link href="/content" style={{ color: 'var(--accent)' }}>内容编辑器</Link>里
            出完图，点「排入发布」即可。</>}
          </div><button className="btn" onClick={clearFilters}>查看全部记录</button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {visibleTasks.map((t) => {
            const on = open === t.id
            const scheduleDraft = scheduleDrafts[t.id] ?? localDateTime(t.scheduled_at)
            const scheduleDirty = scheduleDraft !== localDateTime(t.scheduled_at)
            const overdue = ['pending', 'ready'].includes(t.status) &&
              t.scheduled_at && new Date(t.scheduled_at) <= new Date()
            return (
              <div key={t.id} style={S.card}>
                <div className="publish-task-row" onClick={() => setOpen(on ? null : t.id)}>
                  <div style={S.thumb}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {t.cover ? <img src={t.cover} alt="" style={S.thumbImg} />
                             : <span className="mute" style={{ fontSize: 10 }}>{t.external_record?'已同步':'未出图'}</span>}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={S.title}>{t.content_title}</div>
                    <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center', marginTop: 5 }}>
                      <span style={S.acc}>{PLATFORM_LABEL[t.platform]||t.platform} · {t.account_name}</span>
                      <span className="mute" style={{ fontSize: 11 }}>{t.external_record ? '同步记录' : t.render_engine === 'video' ? '1 个视频' : `${t.images} 张图`}</span>
                      <span style={{ fontSize: 11, color: overdue ? '#b4442e' : 'var(--mute)' }}>
                        {dayLabel(t.scheduled_at)}
                      </span>
                    </div>
                    <div className="mute" style={{ fontSize: 11, marginTop: 6, lineHeight: 1.7 }}>
                      <div>{t.external_record?'平台记录时间':'创建时间'}：{dateTime(t.created_at)}</div>
                      {on && <><div>发布人：{t.publisher_username || (t.publisher_info_unavailable ? '暂时无法读取' : t.postiz_post_id || t.submitted_at || t.status === 'published' ? '未记录' : '尚未提交')}</div>
                      {t.submitted_at && <div>发布操作时间：{dateTime(t.submitted_at)}</div>}
                      {!t.publisher_username && t.created_username && <div>任务创建人：{t.created_username}</div>}</>}
                    </div>
                  </div>
                  <div className="publish-task-result" onClick={e => e.stopPropagation()}><PublicationResult task={t} actionLink={false} showCheckedAt={on} compact={!on} /></div>
                  <button className="btn btn-sm publish-task-arrow" aria-expanded={on} aria-label={`${on?'收起':'查看'}${t.content_title}详情`} onClick={e=>{e.stopPropagation();setOpen(on?null:t.id)}}>{on?'收起':'详情'}</button>
                </div>

                {on && (t.external_record ? <div style={S.body}>
                  <p className="mute" style={{fontSize:13,lineHeight:1.8}}>这条记录由{t.native_verified?'社媒账号接口':'发布服务'}同步，尚未关联本站内容。状态会自动核对；查看上方原帖即可确认发布结果。</p>
                  <button className="btn btn-sm" disabled={syncing} onClick={()=>void syncAll()}>核对最新结果</button>
                  {t.source_url && t.postiz_status !== 'published' && <a className="btn btn-sm" href={t.source_url} target="_blank" rel="noreferrer">查看历史原帖</a>}
                  {t.caption && <p style={S.caption}>{t.caption}</p>}
                </div> : <div style={S.body}>
                    {t.note && <details style={{marginBottom:12,fontSize:13}}><summary>处理记录</summary><p style={{whiteSpace:'pre-wrap',lineHeight:1.7}}>{t.note}</p></details>}
                    {publicationBucket(t)==='attention' && <details style={{marginBottom:14,fontSize:13}}><summary>已核对，保留记录并结案</summary><p>适用于确认已删除、已撤下或决定不再补发的旧任务。结案不等于公开成功，不会取消平台任务或删除原帖。</p><textarea className="input" aria-label="结案原因" placeholder="填写核对结果和不再补发的原因" value={closeReasons[t.id]||''} onChange={e=>setCloseReasons(v=>({...v,[t.id]:e.target.value}))} /><button className="btn btn-sm" disabled={publishing===t.id||(closeReasons[t.id]||'').trim().length<8} onClick={()=>void patch(t.id,{close_reason:closeReasons[t.id]})}>保存结案，不再发送</button></details>}
                    {!t.render_ok && (
                      <div className="alert alert-warn" style={{ marginBottom: 10, fontSize: 12 }}>
                        这个号还没出图，先去内容里生成
                      </div>
                    )}

                    <div style={S.tools}>
                      <button className="btn btn-sm" disabled={!!t.caption_error} onClick={() => copy(t.publish_caption)}>
                        复制正文
                      </button>
                      <a className="btn btn-sm" href={`/api/content/${t.content_id}/export`}>{t.render_engine === 'video' ? '下载成片包' : '下载图包'}</a>
                      <Link className="btn btn-sm" href={`/content/${t.content_id}`}>打开内容</Link>
                      {POSTIZ_PLATFORMS.has(t.platform) && (t.postiz_post_id
                        ? <button className="btn btn-sm btn-primary" disabled={publishing === t.id}
                            onClick={() => void (t.snapshot_only ? syncAll() : syncPostiz(t))}>
                            {publishing === t.id ? '正在刷新…' : '刷新发布结果'}
                          </button>
                        : <button className="btn btn-sm btn-primary"
                            disabled={scheduleDirty || !t.render_ok || !!t.caption_error || publishing === t.id || Boolean(t.postiz_status && t.postiz_status !== 'failed')}
                            onClick={() => setPublishConfirm(t.id)}>
                            {publishing === t.id ? '正在提交…' : t.postiz_status === 'failed'
                              ? '授权修复后重新发布'
                              : t.scheduled_at && new Date(t.scheduled_at).getTime() > Date.now() + 30_000
                              ? '交给 Postiz 定时发'
                              : t.platform === 'tiktok' ? '发送到 TikTok 收件箱' : `立即发布到 ${PLATFORM_LABEL[t.platform] ?? t.platform}`}
                          </button>)}
                      <div style={{ flex: 1 }} />
                      <select aria-label="手动发布任务状态" className="input" style={{ maxWidth: 110, height: 30, fontSize: 12 }}
                        disabled={!!t.postiz_post_id || !!t.postiz_status || t.status === 'published' || publishing===t.id}
                        value={t.status}
                        onChange={(e) => void patch(t.id, { status: e.target.value })}>
                        {Object.entries(STATUS).filter(([v])=>v!=='published'||t.status==='published').map(([v, s]) =>
                          <option key={v} value={v}>{s.label}</option>)}
                      </select>
                    </div>

                    {publishConfirm === t.id && !t.postiz_post_id && (!t.postiz_status || t.postiz_status === 'failed') && <div role="alertdialog" aria-label="确认发布" className="alert alert-warn" style={{marginBottom:12}}>
                      <p>确认将「{t.content_title}」发布到「{t.account_name}」？{t.scheduled_at && new Date(t.scheduled_at).getTime() > Date.now()+30000 ? '将按已保存的计划时间发送。' : '将立即提交。'}{t.platform === 'tiktok' ? '平台确认送达收件匣后仍由用户完成公开。' : '这会发送到对外平台。'}</p>
                      <button className="btn btn-primary btn-sm" disabled={!!publishing || scheduleDirty || !t.render_ok || !!t.caption_error} onClick={()=>{setPublishConfirm(null);void submitToPostiz(t)}}>确认提交</button>
                      <button className="btn btn-sm" disabled={!!publishing} onClick={()=>setPublishConfirm(null)}>取消</button>
                    </div>}

                    {t.platform === 'xiaohongshu' && (
                      <div className="alert alert-warn" style={{ marginBottom: 10, fontSize: 12 }}>
                        为降低账号风控和封禁风险，小红书固定为手动发布：下载图包、复制正文后在小红书 App 上传，发完把笔记链接贴回下方。
                      </div>
                    )}

                    {!t.closed_at && !browserConfirmed(t) && t.postiz_post_id && t.postiz_status === 'failed' && (
                      <div className="alert alert-warn" style={{ marginBottom: 10, fontSize: 12 }}>
                        <strong>本站已交付；以下是平台后续处理提醒，不是传送失败。</strong><br />
                        {t.error || '平台后续处理异常，请打开 Postiz 日历查看原因。'}
                        <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
                          <button className="btn btn-sm" disabled={publishing === t.id} onClick={() => void (t.snapshot_only ? syncAll() : syncPostiz(t))}>重新核对结果（不重发）</button>
                          <a className="btn btn-sm" href="/connections">核对平台连接</a>
                        </div>
                      </div>
                    )}
                    {t.caption_error && <div className="alert alert-warn">{t.caption_error}</div>}
                    {!t.external_record && t.render_engine !== 'video' && !t.closed_at && !t.postiz_post_id && !t.postiz_status && ['pending','ready'].includes(t.status) && <details style={{marginBottom:14,fontSize:13}}>
                      <summary>修改尚未提交的正文</summary>
                      <p>保留原任务、排期和图片。保存后重新核对完整预览；任务提交后不可修改。</p>
                      <label>正文<textarea className="input" aria-label="修改待发正文" value={captionDrafts[t.id]??t.caption} onChange={e=>setCaptionDrafts(v=>({...v,[t.id]:e.target.value}))}/></label>
                      <label>话题标签<input className="input" aria-label="修改待发标签" value={tagDrafts[t.id]??t.hashtags.join(' ')} onChange={e=>setTagDrafts(v=>({...v,[t.id]:e.target.value}))}/></label>
                      <button className="btn btn-sm" disabled={publishing===t.id} onClick={()=>void editPendingCaption(t)}>保存正文</button>
                    </details>}
                    {t.status === 'published' && <p className="mute" style={{ fontSize: 12 }}>下方是按当前规则整理的可复制文案，不会自动修改平台上已经发布的帖子。如需替换，请在原帖子编辑正文，不要重新发布。</p>}
                    {t.contact_setup_needed && <ContactNotice account_id={t.account_id} platform={t.platform}
                      platformLabel={PLATFORM_LABEL[t.platform] || t.platform} contact_url={t.contact_url}
                      contact_profile_url={t.contact_profile_url} />}

                    {t.postiz_post_id && ['queued', 'scheduled', 'inbox'].includes(t.postiz_status || '') && (
                      <div className="alert alert-ok" style={{ marginBottom: 10, fontSize: 12 }}>
                        {t.postiz_status === 'inbox'
                          ? t.manual_confirmed_at ? '发布成功，已送达 TikTok 收件箱。你还补充了手机公开的视频链接，送达和公开记录分别保留。' : '发布成功，平台已确认送达 TikTok 收件箱，本次任务已完成。后续手机公开操作及视频链接登记可按需进行。'
                          : `本站交付成功，Postiz 已接收${t.postiz_status === 'scheduled' ? '，等待计划时间' : '，正在处理'}。这不代表平台已经公开发布。`}
                      </div>
                    )}

                    {!t.closed_at && t.platform==='x' && t.postiz_post_id && t.postiz_status==='failed' && <details style={{marginBottom:14,fontSize:13}}>
                      <summary>{browserConfirmed(t)?'已登记浏览器发布 · 查看或更正':'已通过浏览器发布？登记原帖'}</summary>
                      <p>先打开原帖，核对品牌账号、正文和图片，再登记完整链接。这里只更新本站记录，不会上传或重发；自动通道的失败记录保留。</p>
                      <label>X 原帖完整链接<input className="input" type="url" aria-label="X 原帖完整链接" placeholder="https://x.com/账号/status/帖子编号" value={confirmUrls[t.id]??t.manual_published_url??''} onChange={e=>setConfirmUrls(v=>({...v,[t.id]:e.target.value}))}/></label>
                      <button className="btn btn-primary btn-sm" style={{marginTop:8}} disabled={publishing===t.id} onClick={()=>void confirmMobile(t,'browser')}>{publishing===t.id?'正在保存…':browserConfirmed(t)?'保存更正链接':'确认已在浏览器发布'}</button>
                      {browserConfirmed(t)&&<button className="btn btn-sm" style={{marginLeft:8}} disabled={publishing===t.id} onClick={()=>setRevokeId(t.id)}>撤销浏览器登记</button>}
                      {revokeId===t.id&&<div role="alert">只撤销本站登记，不删除 X 原帖。<button className="btn btn-sm" onClick={()=>void revokeMobile(t)}>确认撤销登记</button><button className="btn btn-sm" onClick={()=>setRevokeId(null)}>保留登记</button></div>}
                    </details>}

                    {!t.closed_at && t.platform==='youtube' && t.postiz_post_id && t.postiz_status==='failed' && <details style={{marginBottom:14,fontSize:13}}>
                      <summary>{browserConfirmed(t)?'已登记 YouTube Studio 发布':'已通过 YouTube Studio 发布？登记原帖'}</summary>
                      <p>先在频道核对视频、标题和公开状态。登记只记录原帖，保留自动通道失败历史，不上传或重发。</p>
                      <label>YouTube 公开视频链接<input className="input" type="url" aria-label="YouTube 公开视频链接" placeholder="https://www.youtube.com/shorts/视频编号" value={confirmUrls[t.id]??t.manual_published_url??''} onChange={e=>setConfirmUrls(v=>({...v,[t.id]:e.target.value}))}/></label>
                      <button className="btn btn-primary btn-sm" style={{marginTop:8}} disabled={publishing===t.id} onClick={()=>void confirmMobile(t,'youtube_studio')}>确认已在 YouTube Studio 发布</button>
                      {browserConfirmed(t)&&<button className="btn btn-sm" style={{marginLeft:8}} disabled={publishing===t.id} onClick={()=>setRevokeId(t.id)}>撤销登记</button>}
                      {revokeId===t.id&&<div role="alert">只撤销本站登记，不删除 YouTube 视频。<button className="btn btn-sm" onClick={()=>void revokeMobile(t)}>确认撤销登记</button><button className="btn btn-sm" onClick={()=>setRevokeId(null)}>保留登记</button></div>}
                    </details>}

                    {t.postiz_post_id && t.postiz_status === 'inbox' && <details style={{marginBottom:14,fontSize:13}}>
                      <summary>{t.manual_confirmed_at?'已补充手机公开视频链接 · 查看或更正':'可选：补充手机公开视频链接'}</summary>
                      <p style={{fontSize:13,lineHeight:1.7}}>1. 登录「{t.account_name}」对应的 TikTok 手机账号，打开收件箱上传通知并发布。<br/>2. 打开已发布视频，复制完整视频链接。<br/>3. 粘贴到下方并确认。本站将补充“人工确认已公开”记录；收件箱送达始终计为发布成功。</p>
                      <label style={{display:'block',fontSize:13}}>TikTok 公开视频完整链接
                        <input className="input" type="url" placeholder="https://www.tiktok.com/@用户名/video/视频编号" value={confirmUrls[t.id]??t.manual_published_url??''} onChange={e=>setConfirmUrls(v=>({...v,[t.id]:e.target.value}))}/>
                      </label>
                      <button className="btn btn-primary btn-sm" style={{marginTop:8}} disabled={publishing===t.id} onClick={()=>void confirmMobile(t)}>{publishing===t.id?'正在保存…':t.manual_confirmed_at?'保存更正链接':'确认已在手机发布'}</button>
                      {t.manual_confirmed_at&&<button className="btn btn-sm" disabled={publishing===t.id} style={{marginLeft:8,marginTop:8}} onClick={()=>setRevokeId(t.id)}>撤销人工登记</button>}
                      {revokeId===t.id&&<div style={{marginTop:10}} role="alert">只撤销本站人工登记，不删除 TikTok 视频，也不撤回外部任务。<div><button className="btn btn-sm" disabled={publishing===t.id} onClick={()=>void revokeMobile(t)}>确认撤销登记</button> <button className="btn btn-sm" onClick={()=>setRevokeId(null)}>保留登记</button></div></div>}
                    </details>}

                    {!t.postiz_post_id && t.postiz_status && POSTIZ_PLATFORMS.has(t.platform) && (
                      <div className="alert alert-warn" style={{ marginBottom: 10, fontSize: 12 }}>
                        {t.postiz_status === 'submission_unknown'
                          ? '上次提交时连接中断，无法确认外部是否已创建任务。请先在 Postiz 日历核对，避免重复发布。'
                          : '正在把任务交给 Postiz，请勿重复提交。'}
                      </div>
                    )}

                    {['tiktok', 'youtube'].includes(t.platform) && !t.postiz_post_id && (
                      <div className="alert alert-ok" style={{ marginBottom: 10, fontSize: 12 }}>
                        {t.platform === 'tiktok' ? 'TikTok 使用收件箱模式，平台确认送达即计为发布成功。若之后在手机公开视频，可复制本站正文并粘贴。' : t.render_engine === 'video'
                          ? `将把已审核短视频成片交给 Postiz 发布到 ${PLATFORM_LABEL[t.platform]}。`
                          : `提交时会把这套已审核图片自动合成为 ${PLATFORM_LABEL[t.platform]} 尺寸的 MP4，再交给 Postiz 发布。`}
                      </div>
                    )}

                    <div style={S.grid}>
                      <div>
                        <label style={S.label}>计划时间</label>
                        {/* 日期分段输入时不能逐位回写服务器，否则重渲染会把 17 改成 7。 */}
                        <input className="input" type="datetime-local" aria-label="计划时间"
                          disabled={publishing === t.id || !!t.postiz_post_id || !!t.postiz_status || t.status === 'published'}
                          value={scheduleDraft}
                          onChange={(e) => setScheduleDrafts(v=>({...v,[t.id]:e.target.value}))} />
                        {!t.postiz_post_id && !t.postiz_status && t.status !== 'published' && <button
                          className="btn btn-sm" style={{marginTop:8}}
                          disabled={!scheduleDirty || publishing === t.id || (!!scheduleDraft && !completeDateTime(scheduleDraft))}
                          onClick={async()=>{
                            const saved = await patch(t.id,{scheduled_at:scheduleDraft?new Date(localIso(scheduleDraft.slice(0,10),scheduleDraft.slice(11,16))).toISOString():null})
                            if(saved)setScheduleDrafts(v=>{const next={...v};delete next[t.id];return next})
                          }}>{publishing===t.id?'正在保存时间…':'保存时间'}</button>}
                        {scheduleDirty && <p className="mute" style={{fontSize:12}}>选好日期和时间后，先保存时间再提交发布。</p>}
                      </div>
                      <div>
                        <label style={S.label}>{t.postiz_post_id?'平台接口返回的公开链接（可能尚无）':'手动发布的公开帖子链接'}</label>
                        <input className="input" type="url" placeholder="发完把公开帖子链接贴回来"
                          disabled={!!t.postiz_post_id || !!t.postiz_status || t.status === 'published' || publishing===t.id}
                          value={t.postiz_post_id||t.postiz_status?t.published_url??'':confirmUrls[t.id]??t.published_url??''}
                          onChange={e=>setConfirmUrls(v=>({...v,[t.id]:e.target.value}))} />
                        {!t.postiz_post_id&&!t.postiz_status&&t.status!=='published'&&<button className="btn btn-primary btn-sm" style={{marginTop:8}} disabled={publishing===t.id||!(confirmUrls[t.id]??t.published_url??'').trim()} onClick={()=>void patch(t.id,{status:'published',published_url:(confirmUrls[t.id]??t.published_url??'').trim()})}>{publishing===t.id?'正在保存…':'保存链接并标记已手动发布'}</button>}
                      </div>
                    </div>

                    <label style={S.label}>正文预览</label>
                    <div style={S.caption}>{t.publish_caption || '（还没写文案）'}</div>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      <div className="ops-pagination"><span>共 {total} 条 · 每页 24 条</span><div className="ops-actions"><button className="btn" disabled={loading||page<=1} onClick={()=>{setPage(p=>p-1);setOpen(null)}}>上一页</button><span>{page} / {pages}</span><button className="btn" disabled={loading||page>=pages} onClick={()=>{setPage(p=>p+1);setOpen(null)}}>下一页</button></div></div>
      <style jsx>{`
        .publish-task-row { display: grid; grid-template-columns: 44px minmax(0, 1fr) minmax(180px, 260px) 54px; align-items: center; gap: 16px; padding: 16px; cursor: pointer; }
        .publish-task-row:hover { background: var(--panel-2); }
        @media (max-width: 640px) {
          .publish-task-row { grid-template-columns: 44px minmax(0, 1fr) 54px; }
          .publish-task-result { grid-column: 2 / -1; }
          .publish-task-arrow { grid-column: 3; grid-row: 1; }
        }
      `}</style>
    </div>
  )
}

const S: Record<string, React.CSSProperties> = {
  head: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', flexWrap: 'wrap', gap: 20, marginBottom: 18 },
  h1: { fontSize: 20, fontWeight: 700 },
  card: { background: 'var(--panel)', border: '1px solid var(--line)', borderRadius: 10, overflow: 'hidden' },
  row: { display: 'flex', alignItems: 'center', flexWrap: 'wrap', gap: 12, padding: 10, cursor: 'pointer' },
  thumb: {
    width: 42, height: 56, borderRadius: 5, background: '#eef1f0', flexShrink: 0,
    display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden',
  },
  thumbImg: { width: '100%', height: '100%', objectFit: 'cover' },
  title: { fontSize: 14, fontWeight: 600, overflowWrap: 'anywhere', lineHeight: 1.6 },
  acc: { fontSize: 11, color: 'var(--accent)', background: 'var(--bg)', padding: '2px 7px', borderRadius: 4 },
  badge: { fontSize: 11, padding: '3px 8px', borderRadius: 4, fontWeight: 600, flexShrink: 0 },
  body: { padding: '0 12px 14px', borderTop: '1px solid var(--line)' },
  tools: { display: 'flex', gap: 6, alignItems: 'center', padding: '10px 0', flexWrap: 'wrap' },
  grid: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit,minmax(min(100%,260px),1fr))', gap: 14, marginBottom: 14 },
  label: { display: 'block', fontSize: 11, color: 'var(--mute)', marginBottom: 4 },
  caption: {
    background: 'var(--bg)', border: '1px solid var(--line)', borderRadius: 6,
    padding: 10, fontSize: 12.5, lineHeight: 1.7, whiteSpace: 'pre-wrap',
    maxHeight: 200, overflowY: 'auto',
  },
  tags: { display: 'flex', flexWrap: 'wrap', gap: 5, marginTop: 8 },
  tag: { fontSize: 11, color: 'var(--accent)', background: 'var(--bg)', padding: '2px 7px', borderRadius: 4 },
  empty: { padding: 56, textAlign: 'center', color: 'var(--mute)', background: 'var(--panel)', border: '1px dashed var(--line)', borderRadius: 10 },
}
