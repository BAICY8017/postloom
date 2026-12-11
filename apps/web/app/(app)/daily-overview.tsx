'use client'
import {useEffect,useState} from 'react'
import Link from 'next/link'
import {PLATFORM_NAMES} from '@/lib/operation-plan'
import {localDate} from '@/lib/timezone'
import {filterWorkspaceItems,nextWorkspaceAction,type WorkspaceItem} from '@/lib/workspace-view'
import './daily-overview.css'
interface Overview{days:{id:string;plan_date:string;history_only?:boolean;summary:{total:number;done:number;remaining:number;public:number;inbox:number;attention:number;closed:number;planned?:number;history?:number}}[];items:(WorkspaceItem&{plan_id:string})[];synchronization:{error:string|null}}
export function DailyOverview(){
 const [day,setDay]=useState(()=>localDate()),[data,setData]=useState<Overview|null>(null),[error,setError]=useState(''),[reload,setReload]=useState(0)
 // 汇总需要读取历史发布记录，降低空闲页面的重复传输；切回窗口仍立即刷新。
 useEffect(()=>{const controller=new AbortController();let serial=0;async function read(){const request=++serial;try{const r=await fetch(`/api/operation-plan?from=${day}&to=${day}&view=overview`,{signal:controller.signal,cache:'no-store'}),j=await r.json();if(!r.ok)throw Error(j.error||'今日计划读取失败');if(!controller.signal.aborted&&request===serial){setData(j);setError('')}}catch(e){if(!controller.signal.aborted&&request===serial)setError(e instanceof Error?e.message:'今日计划读取失败')}}void read();const refresh=()=>{const today=localDate();if(today!==day){setDay(today);return}if(document.visibilityState==='visible')void read()};const timer=setInterval(refresh,120000);window.addEventListener('focus',refresh);return()=>{controller.abort();clearInterval(timer);window.removeEventListener('focus',refresh)}},[day,reload])
 const plan=data?.days.find(d=>d.plan_date===day),items=plan?data!.items.filter(i=>i.plan_id===plan.id):[],remaining=filterWorkspaceItems(items,'remaining'),attention=filterWorkspaceItems(items,'attention')
 const next=[...attention,...remaining.filter(i=>i.progress.state!=='attention')].slice(0,3),summary=plan?.summary
 return <section className="daily-overview" aria-label="今日计划执行情况"><header><div><span className="daily-date">{day} · 工作区时区</span><h2>今天的任务进度</h2></div><Link className="btn btn-primary" href={`/schedule?day=${day}`}>{plan?'打开今日排期':'去安排今天的任务'} →</Link></header>
 {error&&<div className="alert alert-warn" role="alert">{error}。{data?'保留上次读取结果。':'暂不显示完成数量。'}<button className="btn btn-sm" onClick={()=>setReload(n=>n+1)}>重试</button></div>}
 {!data&&!error&&<p className="daily-loading" role="status">正在读取今天的计划与真实结果…</p>}
 {data&&!plan&&!error&&<div className="daily-no-plan"><b>今天还没有任务计划</b><p>先安排平台、选题和语言，再从计划开始制作。这里会自动汇总发布和交付结果。</p></div>}
 {summary&&<><div className="daily-progress"><div><strong>{summary.done}<small>/ {summary.total}</small></strong><span>{plan?.history_only?'历史记录已完成':'今日已完成'}{summary.history?` · 含 ${summary.history} 条历史记录`:''}</span></div><div className="daily-progress-track"><progress value={summary.done} max={summary.total||1}/><span>还剩 <b>{summary.remaining}</b> 条 · 实际公开 {summary.public} · 收件匣送达 {summary.inbox}{summary.closed?` · 已结案 ${summary.closed}`:''}</span></div><Link className={`daily-attention ${summary.attention?'has-attention':''}`} href={`/schedule?day=${day}&view=attention`}><b>{summary.attention}</b><span>需要处理 ↗</span></Link></div>
 <div className="daily-platforms">{Object.entries(PLATFORM_NAMES).map(([p,name])=>{const list=items.filter(i=>i.platform===p);return list.length?<Link href={`/schedule?day=${day}&platform=${p}&view=all`} key={p}><span>{name}</span><strong>{list.filter(i=>i.progress.done).length}<small> / {list.length}</small></strong></Link>:null})}</div>
 {next.length>0&&<div className="daily-next"><h3>接下来做什么</h3>{next.map(i=>{const action=nextWorkspaceAction(i,day)!;return <Link href={action.href} key={i.id}><span className="daily-next-platform">{PLATFORM_NAMES[i.platform]} · {i.ordinal}</span><span className="daily-next-title">{i.topic||'先确定这条内容的选题'}<small>{i.progress.label}</small></span><span className="daily-next-action">{action.label} →</span></Link>})}</div>}
 {!remaining.length&&<p className="daily-finished">{summary.closed?'可执行任务已处理，结案记录单独保留。':'今天的记录已全部完成。'}{plan?.history_only?' 尚未建立当天常规计划，可进入排期安排。':''}</p>}
 {data?.synchronization.error&&<p className="daily-sync" role="status">{data.synchronization.error}，请到发布中心核对。</p>}
 </>}
 <footer>公开发布与收件匣分开核实，排队和失败不计完成。<Link href="/publish">查发布记录 →</Link></footer>
 </section>
}
