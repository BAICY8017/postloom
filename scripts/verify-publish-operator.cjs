// 发布操作人必须有真实提交记录，不能拿任务创建人或后台同步进程来冒充。
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict')
const web=path.resolve(__dirname,'../apps/web'),ts=require(path.join(web,'node_modules/typescript'))
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f)
let auditError=false,memberError=false,orders=[]
const tasks=[{id:'new',content_id:'c',account_id:'a',created_by:'creator',status:'published',postiz_post_id:'post',created_at:'2026-10-15T00:00:00Z'},
 {id:'old',content_id:'c',account_id:'a',created_by:'creator',status:'pending',created_at:'2026-10-14T00:00:00Z'}]
const admin={from(table){let filters=[]
 const q={select(columns){if(table==='audit_log')assert.equal(columns,'entity_id, user_id, occurred_at');return q},eq(k,v){filters.push([k,v]);return q},in(){return q},order(k,v={}){if(table==='publish_task')orders.push([k,v.ascending]);return q},limit(){return q},range(){return q},then(ok,bad){
  if(table!=='platform_spec')assert(filters.some(([k,v])=>k==='tenant_id'&&v==='tenant'))
  const data={publish_task:tasks,audit_log:[{entity_id:'new',user_id:'operator',occurred_at:'2026-10-15T01:00:00Z'},{entity_id:'new',user_id:'creator',occurred_at:'2026-10-14T01:00:00Z'}],
   membership:[{user:{id:'creator',email:'creator@example.test',name:'创建者'}},{user:{id:'operator',email:'publisher@example.test',name:'发布者'}}],content_item:[{id:'c',title:'旅行',source_language:'en'}],social_account:[{id:'a',name:'品牌号',spec_id:'s',language:'en'}],content_render:[],platform_spec:[{id:'s',platform:'instagram',caption_limit:2200,hashtag_limit:5}]}
  return Promise.resolve({data:table==='membership'&&memberError?null:data[table],error:table==='audit_log'&&auditError||table==='membership'&&memberError?{message:'unavailable'}:null}).then(ok,bad)
 }};return q
}}
const original=Module._load
Module._load=function(r,p,m){
 if(r==='@/lib/native-publication-snapshot'||r==='./native-publication-snapshot')return {readNativePublicationSnapshot:async()=>({channels:[],attempted_at:null,requested_at:null}),requestNativePublicationSync:async()=>{}}
 if(r==='@/lib/publication-snapshot'){const real=original.call(this,path.join(web,'lib/publication-snapshot.ts'),p,m);return {...real,readPublicationSnapshot:async()=>({posts:[],synced_at:null,attempted_at:null,error:null}),syncPublicationSnapshot:async()=>({posts:[]})}};if(r==='@/lib/supabase/server')return {createSupabaseAdmin:()=>admin,getCurrentUser:async()=>({tenantId:'tenant'})}
 if(r==='@/lib/r2')return {}
 if(r.startsWith('@/'))return original.call(this,path.join(web,r.slice(2)),p,m)
 return original.call(this,r,p,m)
}
async function main(){
 const {publicationOperators}=require(path.join(web,'lib/publish-operator.ts'))
 let result=await publicationOperators('tenant',tasks)
 assert.equal(result.get('new').publisher_username,'publisher');assert.equal(result.get('new').created_username,'creator')
 assert.equal(result.get('new').submitted_at,'2026-10-15T01:00:00Z');assert.equal(result.get('old').publisher_username,null)
 memberError=true;result=await publicationOperators('tenant',[{id:'snapshot',submitted_username:'recorded-user',submitted_at:'2026-10-15T02:00:00Z',submitted_by:'removed-user'}])
 assert.equal(result.get('snapshot').publisher_username,'recorded-user','成员移出后仍保留当时用户名快照')
 memberError=false;auditError=true;result=await publicationOperators('tenant',tasks)
 assert.equal(result.get('new').publisher_username,null);assert(result.get('new').publisher_info_unavailable)
 result=await publicationOperators('tenant',[{id:'missing',postiz_post_id:'missing'}]);assert(result.get('missing').publisher_info_unavailable)
 auditError=false
 const {GET}=require(path.join(web,'app/api/publish/route.ts'))
 const response=await GET(new Request('http://fixture.invalid/api/publish')),body=await response.json()
 assert.equal(response.status,200);assert(orders.some(([key])=>key==='id'));assert.equal(body.tasks[0].id,'new','合并之后仍按创建时间倒序')
 assert.equal(body.tasks[0].publisher_username,'publisher');assert(!JSON.stringify(body).includes('publisher@example.test'),'前端只需要用户名，不传完整邮箱')
 console.log('发布人通过：真实提交人与创建人分离、最新审计优先、用户名快照、查询异常标记、成员租户边界、最新创建任务倒序及不回传完整邮箱。')
}
main().catch(e=>{console.error(e);process.exitCode=1})
