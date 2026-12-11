// 直接执行发布页：编辑完整时间前不得写库或提交，失败保留草稿，成功只保存一次。
// 工作区时区故意设成几乎不会和运行机器相同的 UTC+14：换算若误用本机时区，保存结果就对不上。
process.env.NEXT_PUBLIC_APP_TIMEZONE='Pacific/Kiritimati'
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict')
const web=path.resolve(__dirname,'../apps/web'),ts=require(path.join(web,'node_modules/typescript'))
for(const ext of ['.ts','.tsx'])require.extensions[ext]=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,f)
require.extensions['.css']=()=>{}
let slots=[],cursor=0,effects=[],cleanups=[],calls=[],fail=false
const same=(a,b)=>a&&b&&a.length===b.length&&a.every((v,i)=>Object.is(v,b[i]))
const react={useRef(value){const i=cursor++;if(!(i in slots))slots[i]={current:value};return slots[i]},useState(v){const i=cursor++;if(!(i in slots))slots[i]=typeof v==='function'?v():v;return[slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v}]},useCallback(fn,deps){const i=cursor++;if(!same(slots[i]?.deps,deps))slots[i]={deps,fn};return slots[i].fn},useEffect(fn,deps){const i=cursor++;if(!same(slots[i],deps)){slots[i]=deps;effects.push(fn)}}}
const original=Module._load
Module._load=function(r,p,m){if(r==='react')return react;if(r==='react/jsx-runtime')return{jsx:(type,props)=>({type,props}),jsxs:(type,props)=>({type,props})};if(r==='next/link')return()=>null;if(r.startsWith('@/'))return original.call(this,path.join(web,r.slice(2)),p,m);return original.call(this,r,p,m)}
global.window={location:{search:'?content_id=c'},history:{replaceState(){}},addEventListener(){},removeEventListener(){}};global.document={visibilityState:'hidden'}
const task={id:'t',content_id:'c',content_title:'旅行',account_name:'YouTube',platform:'youtube',status:'pending',scheduled_at:null,created_at:'2026-10-17T00:00:00Z',render_ok:true,render_engine:'video',images:1,caption:'Travel',hashtags:[],publish_caption:'Travel'}
global.fetch=async(url,options={})=>{calls.push({url,options});if(options.method==='PATCH'){if(fail)return Response.json({error:'离线保存失败'},{status:503});task.scheduled_at=JSON.parse(options.body).scheduled_at;return Response.json({ok:true})}assert(!options.method,'验收不得真实提交发布');return Response.json({tasks:[{...task}]})}
const Page=require(path.join(web,'app/(app)/publish/page.tsx')).default
function render(){cursor=0;effects=[];const tree=Page();for(const f of effects){const c=f();if(typeof c==='function')cleanups.push(c)}return tree}
function find(t,p){if(!t||typeof t!=='object')return null;if(p(t))return t;for(const c of[t.props?.children].flat(Infinity)){const f=find(c,p);if(f)return f}return null}
const tick=()=>new Promise(r=>setImmediate(r))
const input=t=>find(t,n=>n.type==='input'&&n.props.type==='datetime-local')
const save=t=>find(t,n=>n.type==='button'&&n.props.children==='保存时间')
const submit=t=>find(t,n=>n.type==='button'&&['立即发布到 YouTube','交给 Postiz 定时发'].includes(n.props.children))
async function main(){render();render();await tick();await tick();let tree=render();assert(input(tree))
 for(const value of ['2026-10-01T02:10','2026-10-17T22:10']){input(tree).props.onChange({target:{value}});tree=render()}
 assert.equal(calls.filter(c=>c.options.method==='PATCH').length,0,'逐位编辑不得写入中间日期')
 assert(submit(tree).props.disabled,'未保存排期时不得按旧时间提交')
 fail=true;await save(tree).props.onClick();tree=render();assert.equal(input(tree).props.value,'2026-10-17T22:10');assert(submit(tree).props.disabled)
 fail=false;await save(tree).props.onClick();tree=render();assert.equal(task.scheduled_at,'2026-10-17T08:10:00.000Z','输入框里的钟点按工作区时区保存');assert.equal(input(tree).props.value,'2026-10-17T22:10','保存后按工作区时区回填');assert(!submit(tree).props.disabled);assert(save(tree).props.disabled)
 console.log('排期通过：编辑无请求、未保存禁止提交、保存失败保留完整日期、成功按工作区时区单次保存并回填。')
}
main().catch(e=>{console.error(e);process.exitCode=1}).finally(()=>cleanups.forEach(f=>f()))
