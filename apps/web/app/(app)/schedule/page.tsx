'use client'
import { useCallback, useEffect, useRef, useState } from 'react'
import { localDate, localDateTimeInput, localIso } from '@/lib/timezone'
import Link from 'next/link'
import { instructionsForDay, PLATFORM_NAMES, type DayPlan, type PlanItem, type planProgress, type summarizePlan, validDay } from '@/lib/operation-plan'
import LegacySchedule from './LegacySchedule'
import BrowserPublication from './browser-publication'
import './schedule.css'
import {filterWorkspaceItems,taskViewMatches,type TaskView} from '@/lib/workspace-view'
type Item = PlanItem & { historical?:boolean; progress: ReturnType<typeof planProgress> }
type Day = DayPlan & { history_only?:boolean; summary: ReturnType<typeof summarizePlan> & {planned?:number;history?:number} }
interface Data { days: Day[]; items: Item[]; contents: {id:string;title:string}[]; tasks: {id:string;content_id:string;platform:string;account_name:string;title:string}[]; synchronization: {checked_at:string|null;error:string|null} }
const add = (day: string, n: number) => new Date(Date.parse(day+'T00:00:00Z')+n*86400000).toISOString().slice(0,10)
const week = (day: string) => add(day,-((new Date(day+'T00:00:00Z').getUTCDay()+6)%7))
const languageName = (s:string) => s==='en'?'英文':s==='zh-CN'?'简体中文':'繁体中文'
export default function SchedulePage() {
  const [day,setDay]=useState(()=>localDate()),[start,setStart]=useState(()=>week(localDate())),[data,setData]=useState<Data|null>(null)
  const [error,setError]=useState(''),[busy,setBusy]=useState(false),[loading,setLoading]=useState(true),[platform,setPlatform]=useState(''),[edit,setEdit]=useState<string|null>(null),[extraPlatform,setExtraPlatform]=useState('xiaohongshu'),[extraKey,setExtraKey]=useState('')
  const [view,setView]=useState<TaskView>('remaining'),[search,setSearch]=useState(''),[compact,setCompact]=useState(true)
  const requestSerial=useRef(0)
  const [legacyOpen,setLegacyOpen]=useState(false),[filtersReady,setFiltersReady]=useState(false)
  useEffect(()=>{const q=new URLSearchParams(window.location.search),date=q.get('day'),item=q.get('item'),platform=q.get('platform'),view=q.get('view');if(validDay(date)){setDay(date);setStart(week(date))}if(item)setEdit(item);setSearch(q.get('q')||'');setCompact(q.get('layout')!=='cards');if(platform&&PLATFORM_NAMES[platform])setPlatform(platform);if(['all','remaining','done','attention','closed'].includes(view||''))setView(view as TaskView);setFiltersReady(true)},[])
  useEffect(()=>{if(edit&&data){const el=document.getElementById(`plan-${edit}`);el?.scrollIntoView({block:'center',behavior:'auto'})}},[edit,data?.days.length])
  useEffect(()=>{if(!filtersReady)return;const url=new URL(window.location.href);url.searchParams.set('day',day);url.searchParams.set('view',view);for(const [key,value] of [['platform',platform],['q',search],['item',edit||''],['layout',compact?'':'cards']]){if(value)url.searchParams.set(key,value);else url.searchParams.delete(key)}window.history.replaceState(null,'',url)},[day,view,platform,search,edit,compact,filtersReady])
  const load=useCallback(async()=>{
    const request=++requestSerial.current
    try {const r=await fetch(`/api/operation-plan?from=${start}&to=${add(start,6)}`,{cache:'no-store'});const j=await r.json();if(!r.ok)throw new Error(j.error);if(request!==requestSerial.current)return;setData(j);setError('')}
    catch(e){if(request===requestSerial.current)setError(e instanceof Error?e.message:'读取失败，请重试')}
    finally{if(request===requestSerial.current)setLoading(false)}
  },[start])
  useEffect(()=>{setLoading(true);void load();const onFocus=()=>void load();const timer=setInterval(()=>{if(document.visibilityState==='visible')void load()},30000);window.addEventListener('focus',onFocus);return()=>{clearInterval(timer);window.removeEventListener('focus',onFocus)}},[load])
  async function mutate(method:string,body:unknown) {
    setBusy(true);setError('')
    try {const r=await fetch('/api/operation-plan',{method,headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const j=await r.json();if(!r.ok)throw new Error(j.error);await load();return j}
    catch(e){setError(e instanceof Error?e.message:'保存失败');return null}
    finally{setBusy(false)}
  }
  const current=data?.days.find(d=>d.plan_date===day),items=data?.items.filter(i=>i.plan_id===current?.id)||[],visible=filterWorkspaceItems(items,view,platform,search)
  return <div className="operation-calendar">
    <header className="op-head"><div><div className="op-eyebrow">每天先排期，再执行</div><h1>每日任务与排期</h1><p>制作、发布和手动交付共用一张清单。结果随原发布任务更新，未确认不计完成。</p></div><button className="btn" disabled={busy} onClick={()=>void load()}>刷新结果</button></header>
    {error&&<div className="alert alert-warn" role="alert">{error} <button className="btn btn-sm" onClick={()=>void load()}>重新读取</button></div>}
    {data?.synchronization.error&&<div className="alert alert-warn">{data.synchronization.error} 当前保留最近核对结果。</div>}
    <div className="op-toolbar"><div className="op-nav"><button className="btn btn-sm" onClick={()=>{const n=add(start,-7);setStart(n);setDay(n)}}>← 上周</button><button className="btn btn-sm" onClick={()=>{setStart(week(localDate()));setDay(localDate())}}>今天</button><button className="btn btn-sm" onClick={()=>{const n=add(start,7);setStart(n);setDay(n)}}>下周 →</button></div><label>查看日期 <input aria-label="查看计划日期" type="date" value={day} onChange={e=>{if(e.target.value){setDay(e.target.value);setStart(week(e.target.value));setEdit(null)}}}/></label><span>工作区时区</span></div>
    <div className="op-week" aria-label="一周任务概览">{Array.from({length:7},(_,i)=>add(start,i)).map((d,i)=>{const plan=data?.days.find(p=>p.plan_date===d);return <button key={d} className={`op-day ${day===d?'selected':''}`} aria-pressed={day===d} onClick={()=>{setDay(d);setEdit(null)}}><span>周{'一二三四五六日'[i]} {d.slice(5)} {d===localDate()?'· 今天':''}</span><strong>{plan?plan.history_only?`历史 ${plan.summary.total} 条`:`${plan.summary.done} / ${plan.summary.total}`:'未建计划'}</strong><small>{plan?`剩余 ${plan.summary.remaining} · 异常 ${plan.summary.attention}`:'先把当天任务排进来'}</small>{plan&&<progress value={plan.summary.done} max={plan.summary.total||1}/>}</button>})}</div>
    {loading&&!data?<p role="status">正在读取每日计划…</p>:!current?<section className="op-empty"><h2>{day} 还没有任务计划</h2><p>{instructionsForDay(day)}</p><button className="btn btn-primary" disabled={busy||!!error} onClick={()=>void mutate('POST',{day})}>{busy?'正在建立…':'建立当天任务计划'}</button><p className="mute">重复点击会打开同一天的原计划。小红书暂停，不增加任务。</p></section>:<>
      <section className="op-summary" aria-label="当天完成情况"><div><span>{current.history_only?'历史记录':current.summary.history?'计划＋历史':'计划交付'}</span><strong>{current.summary.total}</strong></div><div><span>已完成</span><strong>{current.summary.done}</strong></div><div><span>还剩</span><strong>{current.summary.remaining}</strong></div><div><span>已公开</span><strong>{current.summary.public}</strong></div><div><span>收件匣送达</span><strong>{current.summary.inbox}</strong></div><div><span>需要核对</span><strong>{current.summary.attention}</strong></div></section>
      <div className="op-toolbar"><strong>{day}{current.history_only?' · 历史记录（非当时计划配额）':' · 执行清单'}{!current.history_only&&!!current.summary.history&&`（计划 ${current.summary.planned} 条＋历史 ${current.summary.history} 条）`}</strong>{current.history_only&&<button className="btn btn-sm" disabled={busy} onClick={()=>void mutate('POST',{day})}>加入当天常规计划</button>}</div><details className="op-rules"><summary>当天交办规则与完成口径</summary><p>{current.instructions}</p><p>同一成品可适配不同平台；同平台不能重复占配额。选题、制作、排队、失败和跳过均不算完成。人工发布须登记真实原帖；收件匣只完成TikTok的交付目标。</p><p>计划时间是执行安排，填写后不会自行提交。自动定时发布仍须在发布中心审核并交给发布服务。</p></details>
      <section className="op-view-panel" aria-label="筛选当天执行清单"><div className="op-views">{([['remaining','待完成'],['attention','需要处理'],['done','已完成'],['all','全部'],['closed','已结案']] as [TaskView,string][]).map(([key,label])=><button key={key} aria-pressed={view===key} onClick={()=>{setView(key);setEdit(null)}}>{label}<b>{items.filter(i=>taskViewMatches(i,key)).length}</b></button>)}</div><div className="op-list-tools"><input aria-label="搜索当天任务" placeholder="搜索主题、分类或平台" value={search} onChange={e=>setSearch(e.target.value)}/><div role="group" aria-label="清单展示方式"><button className="btn btn-sm" aria-pressed={compact} onClick={()=>setCompact(true)}>紧凑清单</button><button className="btn btn-sm" aria-pressed={!compact} onClick={()=>setCompact(false)}>卡片</button></div></div>
      <div className="op-filter" aria-label="按平台查看"><button className={!platform?'active':''} onClick={()=>setPlatform('')}>全部 {items.filter(i=>i.progress.done).length}/{items.length}</button>{Object.entries(PLATFORM_NAMES).map(([p,name])=>{const group=items.filter(i=>i.platform===p);return group.length?<button key={p} className={platform===p?'active':''} onClick={()=>setPlatform(p)}>{name} {group.filter(i=>i.progress.done).length}/{group.length}</button>:null})}</div>
      <p className="op-visible-count">当前显示 {visible.length} 条{search?` · 搜索“${search}”`:null}，平台筛选可与任务状态同时使用。</p></section>
      {!current.history_only&&<div className="op-toolbar"><label>另行交办 <select aria-label="追加任务平台" value={extraPlatform} onChange={e=>{setExtraPlatform(e.target.value);setExtraKey('')}}>{Object.entries(PLATFORM_NAMES).map(([p,n])=><option key={p} value={p}>{n}</option>)}</select></label><button className="btn btn-sm" disabled={busy} onClick={async()=>{const key=extraKey||crypto.randomUUID();setExtraKey(key);const j=await mutate('POST',{action:'add_item',day,platform:extraPlatform,language:extraPlatform==='xiaohongshu'?'zh-CN':'zh-TW',request_id:key});if(j){setExtraKey('');setPlatform(extraPlatform);setEdit(j.id)}}}>追加1条任务</button></div>}{!visible.length&&<div className="op-empty"><h2>{view==='remaining'&&!search&&!platform?'当前没有待完成任务':'没有符合筛选的任务'}</h2><p>{view==='remaining'?'已完成、收件匣送达和结案记录可以切换分类查看。':'试试其他状态、平台或关键词。'}</p><button className="btn" onClick={()=>{setView('all');setPlatform('');setSearch('')}}>查看当天全部记录</button></div>}<div className={`op-list ${compact?'compact':''}`}>{visible.map(item=><article id={`plan-${item.id}`} key={item.id} className={`op-item ${item.progress.done?'done':''}`}>
        <div className="op-item-head"><span className="op-platform">{PLATFORM_NAMES[item.platform]} · {item.ordinal}</span><span className={`op-state ${item.progress.state}`}>{item.progress.label}</span></div>
        <h3>{item.topic||'待确定具体选题'}</h3><div className="op-meta">{languageName(item.language)} · {item.destination?item.destination+' · ':''}{localDateTimeInput(item.planned_at).slice(11)} · {item.goal==='inbox'?'送收件匣':'核实公开'}</div>
        {item.historical&&<details className="op-history"><summary>记录来源</summary><p>{item.note}</p></details>}{item.content_id&&<div className="op-linked">关联成品：{data?.contents.find(c=>c.id===item.content_id)?.title||'原稿'}</div>}
        <div className="op-actions">{!item.historical&&<button className="btn btn-sm" disabled={busy} onClick={()=>setEdit(edit===item.id?null:item.id)}>{edit===item.id?'收起编辑':'选题 / 关联 / 时间'}</button>}
          {item.content_id?<Link className="btn btn-sm" href={`/content/${item.content_id}`}>打开成品</Link>:!item.historical&&<button className="btn btn-sm" disabled={busy||!item.topic} onClick={async()=>{const j=await mutate('POST',{action:'start_content',id:item.id});if(j?.content_id)window.location.href=`/content/${j.content_id}`}}>开始制作</button>}
          {item.progress.task&&<Link className="btn btn-sm" href={`/publish?task_id=${item.progress.task.id}`}>发布详情</Link>}
          {item.progress.url&&<a className="btn btn-sm" href={item.progress.url} target="_blank" rel="noreferrer">查看原帖 ↗</a>}
        </div>
        {!item.historical&&item.content_id&&!item.progress.done&&['facebook','instagram','threads','x'].includes(item.platform)&&<BrowserPublication itemId={item.id} onSaved={load}/>}
        {edit===item.id&&data&&<ItemForm key={item.id+item.updated_at} item={item} data={data} busy={busy} save={async fields=>{const j=await mutate('PATCH',{id:item.id,updated_at:item.updated_at,...fields});if(j)setEdit(null)}}/>}
      </article>)}</div>
    </>}
    <details className="op-legacy" onToggle={e=>{if(e.currentTarget.open)setLegacyOpen(true)}}><summary>旧版日历与拖动排期</summary>{legacyOpen&&<LegacySchedule/>}</details>
    <footer className="op-foot">本页每30秒读取已有结果，回到页面也会刷新。不会因刷新再次发布。<Link href="/publish">进入发布中心 →</Link></footer>
  </div>
}
function ItemForm({item,data,busy,save}:{item:Item;data:Data;busy:boolean;save:(fields:Record<string,unknown>)=>Promise<void>}) {
  const [topic,setTopic]=useState(item.topic),[note,setNote]=useState(item.note),[lang,setLang]=useState(item.language),[dest,setDest]=useState(item.destination),[time,setTime]=useState(localDateTimeInput(item.planned_at)),[content,setContent]=useState(item.content_id||''),[task,setTask]=useState(item.task_id||'')
  const [correct,setCorrect]=useState(false),[timeError,setTimeError]=useState('')
  // 时间框被清空或只填了一半时，换算工作区时间会抛异常、整页报错；先在这里拦住并告诉运营缺了什么。
  return <form className="op-form" onSubmit={e=>{e.preventDefault();if(!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(time)){setTimeError('请填写完整的计划时间（日期和时刻）后再保存');return}setTimeError('');void save({topic,note,language:lang,destination:dest,planned_at:localIso(time.slice(0,10),time.slice(11,16)),...(!item.task_id?{content_id:content||null,task_id:task||null,correct_association:correct}:{})})}}>
    <label>具体选题<input required maxLength={180} value={topic} onChange={e=>setTopic(e.target.value)} placeholder="填写目的地＋具体角度，先核对历史主题"/></label>
    <div className="op-form-row"><label>语言<select value={lang} onChange={e=>setLang(e.target.value)}><option value="zh-TW">繁体中文</option><option value="en">英文</option><option value="zh-CN">简体中文</option><option value="ja">日文</option></select></label><label>主题分类<input maxLength={80} value={dest} onChange={e=>setDest(e.target.value)}/></label><label>计划执行时间（工作区时区）<input required type="datetime-local" value={time} onChange={e=>{setTime(e.target.value);setTimeError('')}}/></label></div>
    {timeError&&<div className="alert alert-warn" role="alert">{timeError}</div>}
    <label>对标、创作要求与执行备注<textarea rows={3} maxLength={4000} value={note} onChange={e=>setNote(e.target.value)} placeholder="原帖链接、核心角度、图片版式、实际音乐、阻塞原因等"/></label>
    {item.content_id&&!item.task_id&&<label><input type="checkbox" checked={correct} onChange={e=>{setCorrect(e.target.checked);setContent(item.content_id||'');setTask('')}}/>纠正误关联：原成品没有本平台任务时，可改为正确成品及其已有任务。只修正统计，不重新发布。</label>}
    <label>关联已有成品<select disabled={!!item.task_id||!!item.content_id&&!correct} value={content} onChange={e=>{setContent(e.target.value);setTask('')}}><option value="">尚未制作（保存选题后点开始制作）</option>{data.contents.map(c=><option key={c.id} value={c.id}>{c.title} · {c.id.slice(0,8)}</option>)}</select></label>
    <label>明确关联发布任务（可选）<select required={correct} disabled={!!item.task_id} value={task} onChange={e=>setTask(e.target.value)}><option value="">按关联成品＋平台自动追踪唯一任务</option>{data.tasks.filter(t=>t.platform===item.platform&&(!content||t.content_id===content)).map(t=><option key={t.id} value={t.id}>{t.title} · {t.account_name} · {t.id.slice(0,8)}</option>)}</select></label>
    <p className="mute">绑定后沿用原稿和原任务；同平台已有绑定不能重复计数。修改计划时间不会移动已交给发布服务的任务。</p><button className="btn btn-primary" disabled={busy}>{busy?'保存中…':'保存计划与关联'}</button>
  </form>
}
