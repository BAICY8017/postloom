import type { PlanItem, planProgress } from './operation-plan'
export type WorkspaceItem = Pick<PlanItem,'id'|'platform'|'topic'|'destination'|'content_id'|'planned_at'|'ordinal'> & {historical?:boolean;progress:Pick<ReturnType<typeof planProgress>,'state'|'done'|'label'> & {task?:{id:string}|null}}
export type TaskView='remaining'|'attention'|'done'|'closed'|'all'
export function taskViewMatches(item:WorkspaceItem,view:TaskView){
  if(view==='all')return true
  if(view==='done')return item.progress.done
  if(view==='closed')return item.progress.state==='closed'
  if(view==='attention')return item.progress.state==='attention'
  return !item.progress.done&&item.progress.state!=='closed'
}
export function filterWorkspaceItems<T extends WorkspaceItem>(items:T[],view:TaskView,platform='',query=''){
 const text=query.trim().toLocaleLowerCase()
 return items.filter(i=>taskViewMatches(i,view)&&(!platform||i.platform===platform)&&(!text||[i.topic,i.destination,i.platform].join(' ').toLocaleLowerCase().includes(text)))
}
export function nextWorkspaceAction(item:WorkspaceItem,day:string){
 if(item.progress.done||item.progress.state==='closed')return null
 if(item.progress.task)return {href:`/publish?task_id=${encodeURIComponent(item.progress.task.id)}`,label:item.progress.state==='attention'?'查看处理原因':'核对发布结果'}
 if(item.content_id)return {href:`/content/${encodeURIComponent(item.content_id)}`,label:'继续制作'}
 return {href:`/schedule?day=${day}&item=${encodeURIComponent(item.id)}`,label:item.topic?'打开制作计划':'填写具体选题'}
}
export function pathActive(path:string,href:string){return path===href||(href==='/'&&path==='/dashboard')||(href!=='/'&&path.startsWith(href+'/'))}
export const WORKSPACE_GROUPS=[
 {label:'运营总览',items:[{href:'/',icon:'▤',label:'首页总看板'},{href:'/workbench',icon:'◉',label:'今日工作台'},{href:'/schedule',icon:'▦',label:'每日任务与排期'}]},
 {label:'内容制作',items:[{href:'/topics',icon:'☰',label:'选题池'},{href:'/content',icon:'✎',label:'内容与成品'},{href:'/materials',icon:'▢',label:'素材库'}]},
 {label:'发布与数据',items:[{href:'/publish',icon:'↑',label:'发布中心'},{href:'/analytics',icon:'▥',label:'运营数据'}]},
]
export const WORKSPACE_SETUP=[{href:'/accounts',icon:'◎',label:'账号'},{href:'/connections',icon:'◇',label:'平台连接'},{href:'/platforms',icon:'⬡',label:'平台与规格',adminOnly:true},{href:'/copy-blocks',icon:'❝',label:'文案资料'},{href:'/templates',icon:'◈',label:'版式模板'},{href:'/brand',icon:'✧',label:'品牌设置'},{href:'/ai',icon:'◇',label:'AI 模型分工',adminOnly:true},{href:'/settings',icon:'✦',label:'系统配置',adminOnly:true},{href:'/team',icon:'⚇',label:'成员与账号',adminOnly:true},{href:'/audit',icon:'≡',label:'操作记录'},{href:'/profile',icon:'⚉',label:'我的账号'}]
export function workspaceNavigation(role:string|null,query=''){
 const aliases:Record<string,string>={'/materials':'图库 图片 授权 实拍','/content':'编辑器 图文 视频 制作 成品','/schedule':'日历 排期 计划 任务','/':'总览 统计 看板 大屏 首页','/workbench':'今天做什么 工作台 今日任务'}
 const term=query.trim().toLocaleLowerCase(),match=(i:{label:string;href:string})=>!term||`${i.label} ${aliases[i.href]||''}`.toLocaleLowerCase().includes(term)
 return {groups:WORKSPACE_GROUPS.map(g=>({...g,items:g.items.filter(i=>g.label.includes(term)||match(i))})).filter(g=>g.items.length),setup:WORKSPACE_SETUP.filter(i=>(!i.adminOnly||role==='admin')&&match(i))}
}
