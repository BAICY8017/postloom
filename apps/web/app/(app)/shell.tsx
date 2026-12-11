'use client'
import Link,{useLinkStatus} from 'next/link'
import {usePathname,useRouter} from 'next/navigation'
import {useState} from 'react'
import {createSupabaseBrowser} from '@/lib/supabase/client'
import {roleLabel} from '@/lib/permissions'
import {pathActive,workspaceNavigation,WORKSPACE_GROUPS,WORKSPACE_SETUP} from '@/lib/workspace-view'
import {OperationsNav} from './operations-nav'
import {LanguageSwitch} from '../i18n-runtime'
import './shell.css'
interface Props{user:{email:string;role:string|null};brand:{name:string;logoText:string;primary:string;accent:string};children:React.ReactNode}
function NavigationLabel({icon,label}:{icon:string;label:string}){const{pending}=useLinkStatus();return <><span className="shell-nav-icon" aria-hidden="true">{icon}</span><span>{label}</span>{pending&&<span className="shell-link-pending" role="status" aria-label={`正在打开${label}`}>…</span>}</>}
export default function Shell({user,brand,children}:Props){
 const path=usePathname(),router=useRouter(),[busy,setBusy]=useState(false),[query,setQuery]=useState(''),[openSetup,setOpenSetup]=useState(()=>WORKSPACE_SETUP.some(i=>pathActive(path,i.href)))
 const nav=workspaceNavigation(user.role,query),all=[...WORKSPACE_GROUPS.flatMap(g=>g.items),...WORKSPACE_SETUP],current=path==='/videos'?'视频成品':all.find(i=>pathActive(path,i.href))?.label||'工作台'
 const gradient=`linear-gradient(135deg, ${brand.primary}, ${brand.accent})`
 const renderLink=(it:{href:string;icon:string;label:string})=><Link key={it.href} href={it.href} aria-current={pathActive(path,it.href)?'page':undefined}><NavigationLabel icon={it.icon} label={it.label}/></Link>
 const navigation=<>{nav.groups.map(group=><section className="shell-nav-group" key={group.label}><h2>{group.label}</h2><nav aria-label={group.label}>{group.items.map(renderLink)}</nav></section>)}<button className="shell-fold" aria-expanded={openSetup||!!query} onClick={()=>setOpenSetup(v=>!v)}>设置与账号 <span>{openSetup||query?'−':'＋'}</span></button>{(openSetup||query)&&<nav className="shell-setup" aria-label="设置与账号">{nav.setup.map(renderLink)}</nav>}{!nav.groups.length&&!nav.setup.length&&<p className="shell-nav-empty">没有找到页面，换个关键词试试。</p>}</>
 async function signOut(){setBusy(true);try{await createSupabaseBrowser().auth.signOut();router.push('/login');router.refresh()}finally{setBusy(false)}}
 return <div className="shell-layout" style={{['--accent' as string]:brand.primary}}>
  <a className="shell-skip" href="#workspace-main">跳到页面内容</a>
  <aside className="shell-sidebar"><Link className="shell-brand" href="/"><span className="shell-logo" style={{background:gradient}}>{brand.logoText}</span><span>{brand.name}<small>Postloom</small></span></Link><div className="shell-find"><input aria-label="搜索导航页面" placeholder="找页面，例如：素材、排期" value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button aria-label="清空导航搜索" onClick={()=>setQuery('')}>×</button>}</div>{navigation}<LanguageSwitch className="input" style={{marginTop:12}}/></aside>
  <div className="shell-main"><details className="shell-mobile-menu" key={path}><summary>☰ 导航 · {current}</summary><div className="shell-find"><input aria-label="搜索手机导航页面" placeholder="找页面" value={query} onChange={e=>setQuery(e.target.value)}/></div>{navigation}</details><header className="shell-top"><div className="shell-breadcrumb"><Link href="/">首页</Link>{path!=='/'&&<><span aria-hidden="true">/</span><span aria-current="page">{current}{path.startsWith('/content/')?' / 编辑内容':''}</span></>}</div><div className="shell-account"><Link href="/profile">{user.email.split('@')[0]}</Link>{user.role&&<span className="tag tag-accent">{roleLabel(user.role)}</span>}<button className="btn btn-sm" disabled={busy} onClick={()=>void signOut()}>{busy?'退出中…':'退出'}</button></div></header><main id="workspace-main" className="shell-body">{['/','/dashboard','/workbench','/schedule','/content','/publish','/analytics'].some(h=>pathActive(path,h))&&<OperationsNav path={path}/>}<div className="shell-page-content">{children}</div></main></div>
 </div>
}
