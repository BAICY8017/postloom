'use client'

import { useEffect, useState } from 'react'
import { APP_TIMEZONE } from '@/lib/timezone'
import Link from 'next/link'
import './analytics.css'
import type { Metric, MetricsResult } from '@/lib/analytics'

interface Account { id: string; name: string; platform: string; handle: string }
interface Payload {
  accounts: Account[]; selected_account_id: string | null; task_id: string | null
  result: MetricsResult | null
  tasks: { id: string; title: string; content_id: string; published_url: string | null }[]
}
const PLATFORM: Record<string,string> = { x:'X',facebook:'Facebook',instagram:'Instagram',threads:'Threads',tiktok:'TikTok',youtube:'YouTube' }
const format = (n: number) => n.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
function MetricCard({ metric }: { metric: Metric }) {
  const points = metric.points
  const max = Math.max(...points.map(p => p.value), 1)
  const line = points.map((p, i) => `${10 + i * 280 / Math.max(points.length - 1, 1)},${75 - p.value * 60 / max}`).join(' ')
  return <article className="metric-card">
    <div style={{ color: 'var(--mute)', fontSize: 13 }} title={metric.source_label}>{metric.label}</div>
    <strong style={{ display: 'block', fontSize: 30, marginTop: 8 }}>{format(metric.summary.value)}</strong>
    <div style={{ fontSize: 12, marginTop: 5 }}>{metric.summary.label}</div>
    <p className="mute" style={{ fontSize: 11, lineHeight: 1.7 }}>{metric.summary.detail}</p>
    {points.length > 1 && <svg viewBox="0 0 300 90" role="img" aria-label={`${metric.label}趋势，${points.length}条记录`} style={{ display: 'block', width: '100%', marginTop: 12 }}>
      <line x1="10" y1="75" x2="290" y2="75" stroke="var(--line)" />
      <polyline points={line} fill="none" stroke="var(--accent)" strokeWidth="2" />
      {points.map((p,i) => <circle key={`${p.date}-${i}`} cx={10 + i * 280 / Math.max(points.length - 1, 1)} cy={75 - p.value * 60 / max} r="3" fill="var(--accent)"><title>{new Date(p.date).toLocaleDateString('zh-CN',{timeZone:APP_TIMEZONE})}：{format(p.value)}</title></circle>)}
    </svg>}
    <details style={{ marginTop: 10, fontSize: 12 }}>
      <summary>查看记录（{points.length}）</summary>
      <div style={{ maxHeight: 180, overflow: 'auto', marginTop: 8 }}>
        {points.map((p,i) => <div key={`${p.date}-${i}`} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '4px 0' }}><span>{new Date(p.date).toLocaleDateString('zh-CN',{timeZone:APP_TIMEZONE})}</span><b>{format(p.value)}</b></div>)}
      </div>
    </details>
    <style jsx>{`.metric-card { padding: 20px; background: var(--panel); border: 1px solid var(--line); border-radius: 12px; min-width: 0; }`}</style>
  </article>
}

export default function AnalyticsPage() {
  const [search,setSearch]=useState('')
  const [listPage,setListPage]=useState(1)
  const [accountId, setAccountId] = useState('')
  const [taskId, setTaskId] = useState('')
  const [ready, setReady] = useState(false)
  const [days, setDays] = useState(7)
  const [accounts, setAccounts] = useState<Account[]>([])
  const [payload, setPayload] = useState<Payload | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  useEffect(() => {
    const readLocation=()=>{
    const p = new URLSearchParams(window.location.search)
    setSearch(p.get('q')||'');setListPage(1)
    const range = Number(p.get('days'))
    if ([7,30,90].includes(range)) setDays(range)
    setAccountId(p.get('account_id') || ''); setTaskId(p.get('task_id') || ''); setReady(true)
    };readLocation();window.addEventListener('popstate',readLocation);return()=>window.removeEventListener('popstate',readLocation)
  }, [])
  useEffect(()=>{
    if(!ready)return
    const p=new URLSearchParams({days:String(days)});if(accountId||payload?.selected_account_id)p.set('account_id',accountId||payload?.selected_account_id||'');if(taskId)p.set('task_id',taskId);if(search)p.set('q',search)
    window.history.replaceState(null,'',`/analytics?${p}`)
  },[ready,accountId,taskId,days,search,payload?.selected_account_id])
  useEffect(() => {
    if (!ready) return
    const controller = new AbortController()
    setLoading(true); setError(''); setPayload(null)
    const p = new URLSearchParams({ days: String(days) })
    if (reload) p.set('refresh','1')
    if (accountId) p.set('account_id',accountId)
    if (taskId) p.set('task_id',taskId)
    void (async () => {
      try {
        const r = await fetch(`/api/analytics?${p}`, { signal: controller.signal })
        const j = await r.json()
        if (!r.ok) throw new Error(j.error || '运营数据读取失败')
        if (!controller.signal.aborted) { setPayload(j); setAccounts(j.accounts || []) }
      } catch (e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '读取失败，请重试') }
      finally { if (!controller.signal.aborted) setLoading(false) }
    })()
    return () => controller.abort()
  }, [ready, accountId, taskId, days, reload])
  const result = payload?.result
  const selected = accounts.find(a => a.id === (payload?.selected_account_id || accountId))
  const activeTask = payload?.tasks.find(t => t.id === taskId)
  const listed=(payload?.tasks||[]).filter(t=>[t.title,t.published_url].join(' ').toLocaleLowerCase().includes(search.trim().toLocaleLowerCase()))
  const listPages=Math.max(1,Math.ceil(listed.length/10))
  const currentListPage=Math.min(listPage,listPages)
  return <div className="ops-page analytics-page">

    <header className="ops-head"><div><div className="ops-kicker">内容运营 / 账号表现</div><h1>运营数据</h1><p>先选择账号，再看整体表现或某篇内容的数据。</p></div><div className="ops-actions"><Link className="btn" href="/publish">查发布记录</Link><button className="btn btn-primary" disabled={loading} onClick={()=>setReload(n=>n+1)}>{loading?'正在读取…':'刷新数据'}</button></div></header>
    <section className="ops-panel ops-filter-panel" aria-label="运营数据筛选">
      <div className="ops-tabs" aria-label="选择平台">{[...new Set(accounts.map(a=>a.platform))].map(p=><button key={p} aria-pressed={selected?.platform===p} onClick={()=>{const a=accounts.find(a=>a.platform===p);if(a){setAccountId(a.id);setTaskId('');setSearch('');setListPage(1)}}}>{PLATFORM[p]||p}</button>)}</div>
      <div className="ops-filters"><label className="ops-search">平台账号<select className="input" aria-label="平台账号" value={accountId||payload?.selected_account_id||''} onChange={e=>{setAccountId(e.target.value);setTaskId('');setSearch('');setListPage(1)}}>
        {!accounts.length&&<option value="">{loading?'正在读取账号…':'暂无可选账号'}</option>}{accounts.map(a=><option key={a.id} value={a.id}>{PLATFORM[a.platform]||'平台'} · {a.name}{a.handle?` · ${a.handle}`:''}</option>)}</select></label>
        <label>查看范围<select className="input" aria-label="查看范围" value={days} onChange={e=>setDays(Number(e.target.value))}>{[7,30,90].map(d=><option key={d} value={d}>近 {d} 天</option>)}</select></label>
        <a className="btn" href="#published-content">查找单篇内容 ↓</a>
      </div>
    </section>
    {error && <div role="alert" className="alert alert-warn">{error}</div>}
    {loading && <p role="status">正在读取平台数据，请稍候…</p>}
    {!loading && payload && <>
      <h2 style={{ fontSize: 20, marginBottom:8 }}>{taskId ? `单篇内容：${activeTask?.title || '已公开内容'}` : `${selected?.name || '账号'} · 账号概览`}</h2>
      {selected?.handle && <p className="mute small">平台账号：{selected.handle}</p>}
      {taskId && <button className="btn btn-sm" onClick={() => { setAccountId(payload.selected_account_id || ''); setTaskId('') }}>查看整个账号</button>}
      {!accounts.length && <div className="ops-empty"><b>还没有可读取数据的账号</b><p>连接账号后，在这里查看运营表现。</p><Link className="btn" href="/connections">查看平台连接</Link></div>}
      {result && <>
        <p className="ops-support" style={{margin:'10px 0 18px'}}>近 {days} 天 · 最近读取 {new Date(result.fetched_at).toLocaleString('zh-CN',{timeZone:APP_TIMEZONE,hour12:false})}（工作区时区）</p>
        {result.state !== 'ok' && <div className="alert alert-warn" role="status">{result.message}</div>}
        <div className="metrics-grid">{result.metrics.map((m,i) => <MetricCard key={`${m.source_label}-${i}`} metric={m} />)}</div>
      </>}
      <details className="ops-muted-details"><summary>数据口径与更新说明</summary><p>卡片分别标注区间合计、日触达与累计值，缺失日期不补零，平台没有可靠的上期对照时不显示增长率。本站通常缓存5分钟；刷新跳过本站缓存，发布服务仍最多缓存1小时，平台也可能延迟。评论与回复仅为数量，不读取或回复私信。</p></details>
      <section className="ops-panel" id="published-content" style={{marginTop:24}}>
        <div className="ops-section-head"><div><h2>这个账号的已公开内容</h2><p className="ops-support">在本站最近核实的 50 条中查找。</p></div>{taskId&&<button className="btn btn-sm" onClick={()=>{setTaskId('');setAccountId(payload.selected_account_id||'')}}>返回账号概览</button>}</div>
        <label className="label" htmlFor="analytics-content-search">按标题或原帖链接查找</label><input id="analytics-content-search" className="input" placeholder="输入这篇内容的主题" value={search} onChange={e=>{setSearch(e.target.value);setListPage(1)}}/>
        {!listed.length&&<div className="ops-empty"><b>{search?'没有匹配的内容':'暂未取得单篇记录'}</b><p>{search?'试试更短的主题词，或到发布中心查找历史原帖。':'TikTok收件箱送达不等于公开视频；单篇数据需要平台返回公开记录。'}</p>{search&&<button className="btn" onClick={()=>setSearch('')}>清除搜索</button>} <Link className="btn" href="/publish">查找发布记录</Link></div>}
        {listed.slice((currentListPage-1)*10,currentListPage*10).map(t=><article className="analytics-content-row" key={t.id}>
          <div><Link href={`/content/${t.content_id}`}>{t.title}</Link>{t.published_url&&<a className="small" href={t.published_url} target="_blank" rel="noreferrer">查看原帖 ↗</a>}</div>
          <button className="btn btn-sm" aria-pressed={taskId===t.id} disabled={loading} onClick={()=>{setTaskId(t.id);document.querySelector('.ops-head')?.scrollIntoView({behavior:'smooth',block:'start'})}}>{taskId===t.id?'正在查看':'查看这篇数据'}</button>
        </article>)}
        {!!listed.length&&<div className="ops-pagination"><span>{listed.length} 条 · 第 {currentListPage}/{listPages} 页</span><div className="ops-actions"><button className="btn btn-sm" disabled={currentListPage<=1} onClick={()=>setListPage(currentListPage-1)}>上一页</button><button className="btn btn-sm" disabled={currentListPage>=listPages} onClick={()=>setListPage(currentListPage+1)}>下一页</button></div></div>}
        {payload.tasks.length===50&&<p className="ops-support">更早的内容请到发布中心按主题、平台和日期查找。</p>}
      </section>
    </>}
    <style jsx>{`.metrics-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(min(100%, 240px), 1fr)); gap: 16px; }`}</style>
  </div>
}
