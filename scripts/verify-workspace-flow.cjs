// 验证展示层不会把结案/收件匣混成待发，也不会因引导入口自动创建或重发任务。
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict')
const web=path.resolve(__dirname,'../apps/web'),ts=require(web+'/node_modules/typescript')
for(const ext of ['.ts','.tsx'])require.extensions[ext]=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,f)
require.extensions['.css']=()=>{}
let slots=[],cursor=0,effects=[],cleanups=[],calls=[],fail=false,focus
const react={useState(init){const i=cursor++;if(!(i in slots))slots[i]=typeof init==='function'?init():init;return[slots[i],v=>slots[i]=typeof v==='function'?v(slots[i]):v]},useEffect(fn){effects.push(fn)}}
const orig=Module._load
Module._load=function(r,p,m){if(r==='react')return react;if(r==='react/jsx-runtime')return{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};if(r==='next/link')return{__esModule:true,default:'a'};if(r.startsWith('@/'))return orig.call(this,path.join(web,r.slice(2)),p,m);return orig.call(this,r,p,m)}
function nodes(tree,predicate){if(!tree||typeof tree!=='object')return [];return [...(predicate(tree)?[tree]:[]),...[tree.props?.children].flat(Infinity).flatMap(c=>nodes(c,predicate))]}
function render(C){cursor=0;effects=[];return C()}
function mountEffects(){for(const fn of effects){const cleanup=fn();if(cleanup)cleanups.push(cleanup)}}
const tick=()=>new Promise(r=>setImmediate(r))
async function main(){
 const{filterWorkspaceItems,nextWorkspaceAction,pathActive,workspaceNavigation}=require(web+'/lib/workspace-view.ts')
 const base={id:'one',platform:'youtube',ordinal:1,topic:'京都赏枫',destination:'日本',content_id:null,planned_at:'2026-10-23T11:30:00Z',progress:{done:false,state:'planned',label:'待制作'}}
 const list=[base,{...base,id:'done',progress:{done:true,state:'public',label:'已公开'}},{...base,id:'inbox',platform:'tiktok',progress:{done:true,state:'inbox',label:'收件匣'}},{...base,id:'closed',progress:{done:false,state:'closed',label:'结案'}},{...base,id:'error',progress:{done:false,state:'attention',label:'失败',task:{id:'task'}}}]
 assert.equal(filterWorkspaceItems(list,'remaining').length,2);assert.equal(filterWorkspaceItems(list,'done').length,2);assert.equal(filterWorkspaceItems(list,'done','tiktok').length,1);assert.equal(filterWorkspaceItems(list,'all','','不存在').length,0);assert.equal(filterWorkspaceItems(list,'remaining','','KYOTO').length,0);assert.equal(filterWorkspaceItems(list,'remaining','',' 京都 ').length,2)
 assert.equal(nextWorkspaceAction(list[1],'2026-10-23'),null);assert.equal(nextWorkspaceAction(list[3],'2026-10-23'),null);assert(nextWorkspaceAction(list[4],'2026-10-23').href.includes('/publish?task_id=task'));assert(nextWorkspaceAction({...base,content_id:'content'},'2026-10-23').href.includes('/content/content'));assert(nextWorkspaceAction(base,'2026-10-23').href.includes('item=one'))
 assert(pathActive('/content/a','/content'));assert(!pathActive('/content-other','/content'));assert(!pathActive('/content','/'))
 for(const role of [null,'operator','viewer'])assert(!workspaceNavigation(role).setup.some(i=>i.adminOnly));for(const route of ['/products','/orders','/material-api','/acquisition']) {
   const nav=workspaceNavigation('admin')
   assert(nav.groups.some(group=>group.items.some(item=>item.href==='/analytics')))
   assert(![...nav.groups.flatMap(group=>group.items),...nav.setup].some(item=>item.href===route))
 }assert(workspaceNavigation('admin','系统').setup.some(i=>i.href==='/settings'));assert.equal(workspaceNavigation('admin','图库').groups[0].items[0].href,'/materials');assert.equal(workspaceNavigation('admin','制作').groups[0].items.length,3)
 const {localDate}=require(web+'/lib/timezone.ts'),day=localDate();global.document={visibilityState:'visible'};global.window={addEventListener:(n,f)=>{if(n==='focus')focus=f},removeEventListener(){}};global.fetch=async(url,options)=>{calls.push({url,options});if(fail)throw Error('网络中断');return Response.json({days:[{id:'d',plan_date:day,summary:{total:5,done:2,remaining:2,public:1,inbox:1,attention:1,closed:1}}],items:list.map(i=>({...i,plan_id:'d'})),synchronization:{error:null}})}
 const{DailyOverview}=require(web+'/app/(app)/daily-overview.tsx');render(DailyOverview);mountEffects();await tick();await tick();let tree=render(DailyOverview);assert.equal(calls.length,1);assert(calls[0].url.includes('view=overview'));assert(!calls[0].options.method||calls[0].options.method==='GET');assert(nodes(tree,n=>n.type==='a'&&n.props.href==='/publish?task_id=task').length);assert(!nodes(tree,n=>n.type==='a'&&n.props.href?.includes('item=closed')).length);assert(nodes(tree,n=>n.type==='a'&&n.props.href?.includes('platform=tiktok')&&n.props.href.includes('view=all')).length)
 fail=true;focus();await tick();await tick();tree=render(DailyOverview);assert(nodes(tree,n=>n.props?.role==='alert').length,'断网显示错误且保留已有数据');assert(nodes(tree,n=>n.type==='progress'&&n.props.value===2).length,'读取失败不能把已完成清零');cleanups.forEach(fn=>fn());slots=[];cleanups=[];calls=[];render(DailyOverview);mountEffects();await tick();await tick();tree=render(DailyOverview);assert(nodes(tree,n=>n.props?.role==='alert').length);assert(!nodes(tree,n=>n.type==='progress').length,'首读失败不得显示0完成');cleanups.forEach(fn=>fn());console.log('工作台流程通过：真实进度只读、不自动创建/提交；公开收件匣/结案筛选、继续原稿/任务、导航别名与角色权限、断网保留及首读失败不造零。')
}
main().catch(e=>{cleanups.forEach(fn=>fn());console.error(e);process.exitCode=1})
