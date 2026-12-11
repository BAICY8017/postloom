// 执行真实客户端组件的首次副作用，检查打开列表/工作台不会偷偷加载示例或重复读取页面。
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict')
const web=path.resolve(__dirname,'../apps/web'),ts=require(path.join(web,'node_modules/typescript'))
for(const ext of ['.ts','.tsx'])require.extensions[ext]=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,f)
require.extensions['.css']=()=>{}
let slots=[],cursor=0,effects=[],cleanups=[],calls=[],fail=false
const same=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]))
const react={
 useState(init){const i=cursor++;if(!(i in slots))slots[i]=typeof init==='function'?init():init;return[slots[i],value=>{slots[i]=typeof value==='function'?value(slots[i]):value}]},
 useRef(init){const i=cursor++;return slots[i]??(slots[i]={current:init})},
 useCallback(fn,deps){const i=cursor++;if(!same(slots[i]?.deps,deps))slots[i]={deps,fn};return slots[i].fn},
 useEffect(fn,deps){const i=cursor++;if(!same(slots[i],deps)){slots[i]=deps;effects.push(fn)}},
}
const original=Module._load
Module._load=function(r,p,m){
 if(r==='react')return react
 if(r==='react/jsx-runtime')return {jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})}
 if(r==='next/navigation')return {useRouter:()=>({push(){}}),useParams:()=>({id:'c'}),useSearchParams:()=>new URLSearchParams()}
 if(r==='next/link'||r==='next/dynamic')return ()=>()=>null
 if(r.startsWith('@/'))return original.call(this,path.join(web,r.slice(2)),p,m)
 return original.call(this,r,p,m)
}
global.window={location:{search:''},addEventListener(){},removeEventListener(){}};global.localStorage={getItem:()=>null};global.document={visibilityState:'visible'}
const page={id:'p',page_no:1,status:'done',brand_layout:{editor:{}},title:'Kyoto',image_url:'fixture',bullets:[]}
const data={item:{id:'c',gen_mode:'aigc',title:'Travel',gen_refs:{},source_language:'en'},specs:[],accounts:[],languages:[],renders:[],workspacePages:{pages:[page],timing:{}},brandOptions:{}}
global.fetch=async input=>{calls.push(String(input));if(fail)throw Error('offline');return Response.json(String(input).includes('/api/content/c')?{...data,workspace_pages:data.workspacePages,brand_options:{},template:null,materials:[]}:{items:[],counts:{},assets:[],profile:{}})}
function reset(){cleanups.forEach(fn=>fn());slots=[];cursor=0;effects=[];cleanups=[];calls=[]}
function render(component,props){cursor=0;effects=[];const tree=component(props);for(const effect of effects){const cleanup=effect();if(typeof cleanup==='function')cleanups.push(cleanup)}return tree}
const tick=()=>new Promise(resolve=>setImmediate(resolve))
function find(tree,predicate){if(!tree||typeof tree!=='object')return null;if(predicate(tree))return tree;for(const child of [tree.props?.children].flat(Infinity)){const found=find(child,predicate);if(found)return found}return null}
async function main(){
 const List=require(path.join(web,'app/(app)/content/page.tsx')).default
 reset();render(List);await tick();await tick();assert.equal(calls.length,1,'打开列表只读取内容，不等模板、不渲染十六张风格图');assert.equal(new URL(calls[0],'http://fixture').pathname,'/api/content');assert.equal(new URL(calls[0],'http://fixture').searchParams.get('limit'),'24')
 const Editor=require(path.join(web,'app/(app)/content/[id]/page.tsx')).default
 reset();render(Editor);await tick();await tick();render(Editor);assert.deepEqual(calls,['/api/content/c?view=workspace'])
 reset();fail=true;render(Editor);await tick();await tick();const failed=render(Editor);assert(find(failed,n=>n.props?.role==='alert'),'读取失败必须退出无限加载并可重试');fail=false
 const Wizard=require(path.join(web,'app/(app)/content/[id]/aigc-wizard.tsx')).default
 reset();render(Wizard,{id:'c',data,reload:async()=>{}});await tick();await tick()
 assert(!calls.includes('/api/content/c/pages'));assert(!calls.includes('/api/brand'),'已有初始品牌状态不另请求并签品牌图')
 assert(calls.includes('/api/content/c/inspiration'))
 for(const name of ['accounts','templates','copy-blocks','topics','ai','team','platforms','brand','audit']){
   const Page=require(path.join(web,`app/(app)/${name}/page.tsx`)).default
   reset();fail=true;render(Page);await tick();await tick();const tree=render(Page)
   const feedback=find(tree,n=>n.props?.failed===true&&typeof n.props?.retry==='function')
   assert(feedback,`${name} 断网需要退出无限加载并提供重试`)
   fail=false;await feedback.props.retry();await tick();await tick()
   assert(!find(render(Page),n=>n.props?.failed===true),`${name} 重试成功后清除错误`)
 }
 reset();console.log('编辑器导航通过：列表仅一次主读取、不隐式渲染风格样例；内容首读不查版式列表、初始页面和品牌不重复读取、网络失败显示重试。')
}
main().catch(e=>{reset();console.error(e);process.exitCode=1})
