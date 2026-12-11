// 真实鉴权函数和路由配离线身份，验证直接调用接口也越不过管理员边界。
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict')
const web=path.resolve(__dirname,'../apps/web'),ts=require(path.join(web,'node_modules/typescript'))
for(const ext of ['.ts','.tsx'])require.extensions[ext]=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,f)
let role='member',signedIn=true,target={user_id:'other',role:'member'},count=2,rpcCalls=0,invalidations=0,existing=false,elsewhere=0,inserted=0,workspaces=1
const admin={from(table){let columns='',filters=[];const q={select(c){columns=c;return q},eq(k,v){filters.push([k,v]);return q},neq(k,v){filters.push(['不等于'+k,v]);return q},insert(){inserted++;filters.push(['tenant_id','tenant']);return q},order(){return q},limit(){return q},maybeSingle(){return q},then(ok,bad){
 if(table==='membership'){
  // 「是否还属于其它工作区」只数条数，是唯一不带本租户等值条件的成员查询。
  if(filters.some(([k,v])=>k==='不等于tenant_id'&&v==='tenant'))return Promise.resolve({count:elsewhere,error:null}).then(ok,bad)
  if(columns.startsWith('tenant_id'))return Promise.resolve({data:{tenant_id:'tenant',role,tenant:{id:'tenant',brand_config:{}}}}).then(ok,bad)
  assert(filters.some(([k,v])=>k==='tenant_id'&&v==='tenant'))
  return Promise.resolve({data:columns==='user_id, role'||columns==='user_id'?target:existing?{id:'existing'}:columns==='id'?null:[],count,error:null}).then(ok,bad)
 }
 if(table==='tenant')return Promise.resolve({data:{id:'tenant',brand_config:{}},count:filters.some(([k,v])=>k==='status'&&v==='active')?workspaces:null,error:null}).then(ok,bad)
 throw Error('非预期读取 '+table)
 }};return q},async rpc(name,args){assert.equal(name,'change_team_member');assert.equal(args.p_tenant,'tenant');assert.equal(args.p_actor,'me');rpcCalls++;return {error:null}}}
const original=Module._load
let server
Module._load=function(r,p,m){
 if(r==='@supabase/ssr')return {createServerClient:()=>({auth:{getSession:async()=>({data:{session:null}}),getUser:async()=>({data:{user:signedIn?{id:'me',email:'operator@example.test'}:null}})}})}
 if(r==='@supabase/supabase-js')return {createClient:()=>p?.filename.endsWith('team/route.ts')?{auth:{admin:{listUsers:async()=>({data:{users:[{id:'other',email:'other@example.com'}]}}),generateLink:async()=>{throw Error('不得为其它工作区的账号生成链接')}}}}:admin}
 if(r==='next/headers')return {cookies:async()=>({getAll:()=>[]})}
 if(r==='@/lib/supabase/server'&&server)return {...server,createSupabaseAdmin:()=>admin,writeAudit:async()=>{},invalidateSessionCache:()=>{invalidations++;server.invalidateSessionCache()}}
 if(r==='@/lib/r2')return {}
 if(r==='next/link')return ()=>null
 if(r.startsWith('@/'))return original.call(this,path.join(web,r.slice(2)),p,m)
 return original.call(this,r,p,m)
}
process.env.SUPABASE_SERVICE_ROLE_KEY='offline-placeholder'
process.env.NEXT_PUBLIC_SUPABASE_URL='https://fixture.invalid'
async function main(){
 server=require(path.join(web,'lib/supabase/server.ts'))
 assert.equal((await server.requireAdmin()).deny.status,403)
 signedIn=false;assert.equal((await server.requireAdmin()).deny.status,401);signedIn=true
 const req=body=>new Request('http://fixture.invalid/api',{method:'POST',body:JSON.stringify(body||{})})
 for(const [file,verbs] of [['team',['GET','POST','PATCH','PUT']],['team/password',['POST']],['settings',['GET','PATCH']],['ai-profiles',['GET','POST','DELETE']],['platform-specs',['POST','PATCH','DELETE']],['audit',['GET']]]){
  const route=require(path.join(web,`app/api/${file}/route.ts`))
  for(const verb of verbs)if(route[verb])assert.equal((await route[verb](req())).status,403,`${file} ${verb}`)
 }
 const Boundary=require(path.join(web,'app/(app)/admin-boundary.tsx')).default
 assert.equal((await Boundary({children:'protected'})).props.role,'alert')
 const brand=require(path.join(web,'app/api/brand/route.ts'))
 assert.equal((await (await brand.GET()).json()).canEdit,true,'品牌资料是日常权限')
 role='admin';assert.equal((await server.requireAdmin()).deny,null)
 const team=require(path.join(web,'app/api/team/route.ts'))
 assert.equal((await team.PATCH(req({id:'target',role:'owner'}))).status,400)
 assert.equal((await team.PATCH(req({id:'target',status:'unknown'}))).status,400)
 target={user_id:'me',role:'admin'};assert.equal((await team.PATCH(req({id:'target',role:'member'}))).status,400)
 target={user_id:'other',role:'admin'};count=1;assert.equal((await team.PATCH(req({id:'target',status:'disabled'}))).status,400)
 count=2;assert.equal((await team.PATCH(req({id:'target',role:'member'}))).status,200);assert.equal(rpcCalls,1);assert.equal(invalidations,1)
 existing=true;assert.equal((await team.POST(req({account:'other@example.com',role:'member'}))).status,409,'添加入口不能覆盖已有管理员')
 existing=false;elsewhere=1
 const joined=await team.POST(req({account:'other@example.com',role:'member'}));assert.equal(joined.status,200);assert.equal(inserted,1)
 const joinedBody=await joined.json();assert.equal(joinedBody.shared,true);assert(!('inviteLink' in joinedBody),'其它工作区的账号加入时不返回设密链接')
 existing=true;const resend=await team.PUT(req({email:'other@example.com'}));assert.equal(resend.status,403,'其它工作区的账号不能重发设密链接');assert((await resend.json()).error.includes('其它工作区'))
 const password=require(path.join(web,'app/api/team/password/route.ts'))
 target={user_id:'other'};assert.equal((await password.POST(req({id:'10000000-0000-4000-8000-000000000001',password:'Zx9!'+'q7Lm'.repeat(5)}))).status,403,'其它工作区的账号不能由本工作区管理员重设密码')
 // 平台规格是全部署共用的：多个工作区时任何工作区管理员都不能改，单工作区照常放行到参数校验。
 const specs=require(path.join(web,'app/api/platform-specs/route.ts')),specUrl=()=>new Request('http://fixture.invalid/api/platform-specs',{method:'POST',body:'{}'})
 workspaces=2;for(const verb of ['POST','PATCH','DELETE']){const denied=await specs[verb](specUrl());assert.equal(denied.status,403,`多工作区 ${verb}`);assert.equal((await denied.json()).error,'多工作区部署下，平台规格由部署管理员在数据库里维护')}
 workspaces=1;for(const verb of ['POST','PATCH','DELETE'])assert.equal((await specs[verb](specUrl())).status,400,`单工作区 ${verb} 进入参数校验`)
 // 版式分公共和工作区自建：这些读取只按 id 查的话，能读到别的工作区的自建版式。
 for(const file of ['app/api/content/[id]/route.ts','lib/materials/auto-pick.ts','lib/render/index.ts','lib/ai/generate-copy.ts','lib/ai/translate.ts']){const text=fs.readFileSync(path.join(web,file),'utf8'),reads=text.split("from('layout_template')").slice(1);assert(reads.length>0,file);for(const read of reads)assert(read.slice(0,400).includes('.or(`tenant_id.is.null,tenant_id.eq.${'),file+' 读取版式要限定公共或本工作区')}
 const sql=fs.readFileSync(path.resolve(__dirname,'../supabase/migrations/20261211000000_init.sql'),'utf8')
 assert(sql.includes('order by id for update'));assert(sql.includes('REVOKE ALL ON FUNCTION public.change_team_member(uuid,uuid,uuid,text,text) FROM PUBLIC, anon, authenticated, service_role;'));assert(sql.includes('GRANT EXECUTE ON FUNCTION public.change_team_member(uuid,uuid,uuid,text,text) TO service_role;'));assert(!/GRANT[^;]*change_team_member[^;]*TO (PUBLIC|anon|authenticated);/.test(sql))
 console.log('角色权限通过：真实管理员校验、关键接口逐方法拒绝运营人员、服务端页面拦截、品牌权限开放、非法角色/自停用/末位管理员保护、事务调用与缓存失效、重复添加不覆盖角色、其它工作区账号不发链接不改密、多工作区下平台规格只读。')
}
main().catch(e=>{console.error(e);process.exitCode=1})
