'use client'

import Link from 'next/link'
import { APP_TIMEZONE } from '@/lib/timezone'
import { useEffect, useState } from 'react'
import type { Dashboard, Bucket } from '@/lib/dashboard'
import type { MetricsResult } from '@/lib/analytics'
import {NativeSyncStatus} from '../native-sync-status'
import './dashboard.css'

const PLATFORMS: Record<string,string> = { facebook:'Facebook',instagram:'Instagram',threads:'Threads',x:'X',tiktok:'TikTok',youtube:'YouTube',xiaohongshu:'小红书',unknown:'未归属平台' }
const LABELS: Record<Bucket,string> = { public:'平台已公开',manual:'人工标记已发',processing:'平台处理中',inbox:'已送达收件箱',attention:'需要处理',pending:'待交付',skipped:'已跳过' }
const fmt = (n: number) => n.toLocaleString('zh-CN', { maximumFractionDigits: 2 })
const dateTime = (date: string) => new Date(date).toLocaleString('zh-CN', { timeZone:APP_TIMEZONE,hour12:false })

function AccountMetrics({ account, days, refresh }: { account: Dashboard['accounts'][number]; days: number; refresh: boolean }) {
  const [result,setResult] = useState<MetricsResult | null>(null)
  const [error,setError] = useState('')
  useEffect(() => {
    const controller = new AbortController(); setResult(null); setError('')
    void (async () => {
      try {
        const r = await fetch(`/api/analytics?account_id=${encodeURIComponent(account.id)}&days=${days}${refresh?'&refresh=1':''}`, { signal: controller.signal })
        const j = await r.json()
        if (!r.ok) throw new Error('这个账号的数据暂时无法读取')
        if (!controller.signal.aborted) setResult(j.result)
      } catch { if (!controller.signal.aborted) setError('这个账号的数据暂时无法读取') }
    })()
    return () => controller.abort()
  }, [account.id,days,refresh])
  return <article className="dashboard-account">
    <div className="dashboard-row"><b>{account.name}</b><span className="mute small">{PLATFORMS[account.platform] || '平台'}</span></div>
    {account.handle && <p className="mute small">账号：{account.handle}</p>}
    {!result && !error && <p className="mute small" role="status">正在读取平台数据…</p>}
    {(error || result?.state !== 'ok') && <p className="mute small">{error || result?.message}</p>}
    <div className="dashboard-metrics">{result?.metrics.map((m,i) => <div key={`${m.source_label}-${i}`} title={m.source_label}>
      <span className="mute small">{m.label}</span><strong>{fmt(m.summary.value)}</strong>
      <small>{m.summary.label}</small><small className="mute">{m.summary.detail}</small>
    </div>)}</div>
    {result && <p className="mute small">本站读取：{dateTime(result.fetched_at)}（工作区时区）</p>}
    <Link className="small" href={`/analytics?account_id=${encodeURIComponent(account.id)}&days=${days}`}>查看账号趋势和单篇数据 →</Link>
  </article>
}

export default function DashboardPage() {
  const [data,setData] = useState<Dashboard | null>(null)
  const [days,setDays] = useState(7)
  const [error,setError] = useState('')
  const [loading,setLoading] = useState(true)
  const [reload,setReload] = useState(0)
  const [showMetrics,setShowMetrics] = useState(false)
  useEffect(()=>{
    const controller=new AbortController()
    const timer=setInterval(()=>{
      if(document.visibilityState!=='visible')return
      void fetch(`/api/dashboard?days=${days}`,{signal:controller.signal}).then(async r=>{
        if(r.ok&&!controller.signal.aborted)setData(await r.json())
      }).catch(()=>undefined)
    },30_000)
    return()=>{clearInterval(timer);controller.abort()}
  },[days])
  useEffect(() => {
    const controller=new AbortController(); setLoading(true); setError('')
    void (async () => {
      try {
        const r=await fetch(`/api/dashboard?days=${days}${reload?'&refresh=1':''}`,{ signal:controller.signal }); const j=await r.json()
        if (!r.ok) throw new Error(j.error || '读取失败')
        if (!controller.signal.aborted) setData(j)
      } catch(e) { if (!controller.signal.aborted) setError(e instanceof Error ? e.message : '读取失败') }
      finally { if (!controller.signal.aborted) setLoading(false) }
    })()
    return () => controller.abort()
  },[days,reload])
  const today = data?.trend.at(-1)
  const platformHref = (platform: string, status = '') => `/publish?${new URLSearchParams({ platform, ...(status ? {status} : {}) })}`
  return <div className="dashboard ops-page">

    <header className="ops-head">
      <div><div className="ops-kicker">内容运营 / 工作总览</div><h1>总看板</h1><p>查看各平台的发布结果、待处理任务和运营表现。</p></div>
      <div className="ops-actions"><Link className="btn btn-primary" href="/workbench">今日工作台</Link><Link className="btn" href="/schedule">排期日历</Link><button className="btn" disabled={loading} onClick={()=>setReload(n=>n+1)}>{loading?'正在刷新…':'刷新看板'}</button></div>
    </header>
    <form className="dashboard-find" action="/publish" method="get"><label htmlFor="dashboard-search">搜索发布任务与原帖</label><div><input id="dashboard-search" className="input" name="q" placeholder="输入主题、账号或原帖链接，如：新品、开业活动"/><button className="btn btn-primary" type="submit">搜索发布记录 →</button></div></form>
    {error && <div className="alert alert-warn" role="alert">{error} <button className="btn btn-sm" onClick={()=>setReload(n=>n+1)}>重试</button></div>}
    {loading && !data && <div className="ops-panel" role="status">正在汇总运营情况…</div>}
    {data && <>
      <div className="ops-section-head"><h2>整体发布情况</h2><span className="ops-support">累计发布结果 · 当天执行进度在今日工作台查看</span></div>
      <div className="dashboard-glance"><span>今天新建 <b>{today?.contents ?? 0}</b> 篇内容 · <b>{today?.tasks ?? 0}</b> 个任务</span><span>最近汇总 {dateTime(data.fetched_at)}（工作区时区） · <a href="#sync" style={{color:data.native.channels.some(c=>c.state!=='ok'||c.stale)?'var(--warn)':undefined}}>{data.native.channels.some(c=>c.state!=='ok'||c.stale)?'账号同步待检查':'同步详情'}</a></span></div>
      <div className="dashboard-grid dashboard-totals">{[
        {label:'实际公开', n:data.counts.public, href:'/publish?status=public', detail:'含已附原帖的人工确认，按链接去重',tone:'ok'},
        {label:'人工登记已发', n:data.counts.manual, href:'/publish?status=manual', detail:'有原帖的记录已计入实际公开',tone:'info'},
        {label:'TikTok 收件箱', n:data.counts.inbox, href:'/publish?status=inbox', detail:'已送达，手机发布后才是公开视频',tone:'info'},
        {label:'需要处理', n:data.counts.attention, href:'/publish?status=attention', detail:'查看失败原因与核对异常 →',tone:'warn'},
      ].map(s=><Link className={`dashboard-card dashboard-card-${s.tone}`} href={s.href} key={s.label}><span>{s.label}</span><strong>{fmt(s.n)}</strong><small className="mute">{s.detail}</small></Link>)}</div>
      <div className="ops-quick" style={{marginBottom:20}}>
        <Link href="/content"><b>内容与成品 <span className="ops-pill">{data.totals.contents} 篇</span></b><small>找制作稿、检查图片、下载素材包 →</small></Link>
        <Link href="/publish?status=open"><b>待交付 <span className="ops-pill">{data.counts.pending} 条</span></b><small>{data.totals.overdue ? `${data.totals.overdue} 条已过计划时间` : '核对正文，继续发布或安排时间'} →</small></Link>
        <Link href="/publish?status=processing"><b>平台处理中 <span className="ops-pill">{data.counts.processing} 条</span></b><small>查看已提交任务，等待平台返回结果 →</small></Link>
        <Link href="/analytics"><b>账号表现</b><small>查看浏览、互动与单篇数据 →</small></Link>
      </div>
      <div className="dashboard-grid dashboard-lists">
        <section className="ops-panel"><div className="ops-section-head"><h2>优先处理</h2><Link className="small" href="/publish?status=attention">查看全部 {data.counts.attention} 条 →</Link></div>
          {!data.attention.length && <p className="mute small">暂时没有需要处理的任务。</p>}
          {data.attention.slice(0,4).map(t=><div className="dashboard-item" key={t.id}><div><Link href={`/publish?task_id=${encodeURIComponent(t.id)}`}>{t.title}</Link><small>{t.account_name} · {dateTime(t.created_at)}</small></div><Link className="btn btn-sm" href={`/publish?task_id=${encodeURIComponent(t.id)}`}>查看原因</Link></div>)}
        </section>
        <section className="ops-panel"><div className="ops-section-head"><h2>最近发布记录</h2><Link className="small" href="/publish">查找全部记录 →</Link></div>
          {!data.recent.length && <p className="mute small">还没有发布记录。</p>}
          {data.recent.slice(0,4).map(t=><div className="dashboard-item" key={t.id}><div><Link href={`/publish?task_id=${encodeURIComponent(t.id)}`}>{t.title}</Link><small>{t.account_name} · {dateTime(t.created_at)}</small></div><span className="ops-pill">{LABELS[t.bucket]}</span></div>)}
        </section>
      </div>
      <section className="ops-panel" id="platforms">
        <div className="ops-section-head"><div><div className="ops-kicker">按平台查找</div><h2>各平台发布情况</h2></div><Link className="small" href="/publish">全部发布记录 →</Link></div>
        <div className="dashboard-platforms">{data.platforms.map(p=><article className="dashboard-platform" key={p.platform}>
          <div className="ops-section-head"><b>{PLATFORMS[p.platform]||'其他平台'}</b><span className="mute small">{p.accounts} 个启用账号</span></div>
          <Link className="dashboard-platform-total" href={platformHref(p.platform,'public')}><strong>{p.counts.public}</strong><span>实际公开 ↗</span></Link>
          <div className="dashboard-platform-counts">{[['待交付',p.counts.pending,'open'],['处理中',p.counts.processing,'processing'],['需处理',p.counts.attention,'attention'],['人工已发',p.counts.manual,'manual'],...(p.counts.inbox||p.platform==='tiktok'?[['收件箱',p.counts.inbox,'inbox']]:[])].map(([label,n,key])=><Link key={key} href={platformHref(p.platform,String(key))}>{label}<b>{n}</b></Link>)}</div>
          <Link className="small" href={platformHref(p.platform)}>查看这个平台的记录 →</Link>
        </article>)}</div>
        {!data.platforms.length && <p className="mute">暂无账号或发布任务。<Link href="/accounts">添加账号</Link></p>}
        <details className="ops-muted-details"><summary>完整统计与口径说明</summary><p>实际公开包含平台核实的原帖，以及附有效原帖链接的人工确认；仅标已发但无原帖的不计公开。人工登记和收件箱按交付来源保留，因此与公开数可能重叠，不能相加；人工确认不冒充平台接口核实。任务交付成功 {data.totals.success} 条包含发布服务确认公开与收件箱送达。另有 {data.totals.archived} 篇归档内容、{data.totals.materials} 份素材。</p></details>
      </section>
      <section className="ops-panel" id="trends">
        <div className="ops-section-head"><h2>制作与排期趋势</h2><label className="small">查看范围 <select className="input" aria-label="总看板查看范围" value={days} onChange={e=>setDays(Number(e.target.value))}>{[7,30,90].map(d=><option key={d} value={d}>近 {d} 天</option>)}</select></label></div>
        <div className="dashboard-bars" role="img" aria-label={`近${data.days}天新建内容与发布任务趋势`}>{data.trend.map(p=>{const max=Math.max(1,...data.trend.map(t=>Math.max(t.contents,t.tasks)));return <div className="dashboard-day" key={p.date} title={`${p.date}：内容 ${p.contents}，任务 ${p.tasks}`}><div className="dashboard-bar-pair"><i style={{height:`${p.contents/max*100}%`}}/><i style={{height:`${p.tasks/max*100}%`}}/></div><small>{p.date.slice(5)}</small></div>})}</div>
        <p className="ops-support">绿色：新建内容　蓝色：新建任务。按工作区时区的日期，包含后来归档的内容；不是当天公开数量。</p>
        <details className="ops-muted-details"><summary>查看每日数量</summary><div className="dashboard-table"><table><thead><tr><th>日期</th><th>新建内容</th><th>新建任务</th></tr></thead><tbody>{data.trend.map(p=><tr key={p.date}><td>{p.date}</td><td>{p.contents}</td><td>{p.tasks}</td></tr>)}</tbody></table></div></details>
      </section>
      <section className="ops-panel" id="performance"><div className="ops-section-head"><div><h2>各账号运营表现</h2><p className="ops-support">按需读取近 {days} 天数据；详细趋势在运营数据中查看。</p></div><button className="btn btn-sm" onClick={()=>setShowMetrics(v=>!v)} aria-expanded={showMetrics}>{showMetrics?'收起账号数据':'展开账号数据'}</button></div>
        {showMetrics && <><p className="ops-support">平台未返回的指标不当作零，各账号口径分别标注。发布服务最多缓存 1 小时。</p><div className="dashboard-grid dashboard-accounts">{data.accounts.map(a=>['facebook','instagram','threads','x','tiktok','youtube'].includes(a.platform)?<AccountMetrics key={`${a.id}-${reload}`} account={a} days={days} refresh={reload>0}/>:<article className="dashboard-account" key={a.id}><b>{a.name}</b><p className="mute small">此平台暂未接入运营统计。</p></article>)}</div></>}
      </section>
      <section id="sync"><NativeSyncStatus data={data.native}/><details className="ops-sync"><summary>发布记录同步与统计说明{data.synchronization.state!=='ok'?' · 需要检查':''}</summary><p>{data.synchronization.message} 最近完整同步：{data.synchronization.synced_at?dateTime(data.synchronization.synced_at):'等待首次同步'}（工作区时区）。后台每五分钟同步，站内汇总最多缓存 30 秒。</p></details></section>
    </>}
  </div>
}
