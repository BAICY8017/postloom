// 跨过 REST 默认行数上限，验证总看板计数口径和租户隔离，不连接生产。
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict')
const web=path.resolve(__dirname,'../apps/web'),ts=require(path.join(web,'node_modules/typescript'))
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f)
let user={tenantId:'tenant'},fail=false,ranges=[]
const now=new Date().toISOString(),tasks=Array.from({length:1001},(_,i)=>({id:String(i).padStart(4,'0'),content_id:'c',account_id:'a',created_at:now,status:'published',postiz_post_id:'p'+i,postiz_status:'published',published_url:'https://example.test/p/'+i}))
tasks[0]={...tasks[0],postiz_status:'inbox',published_url:'https://www.tiktok.com/messages'}
tasks[1]={...tasks[1],postiz_post_id:null,postiz_status:null}
tasks[2]={...tasks[2],postiz_sync_error:'读取失败'}
tasks[3]={...tasks[3],published_url:null}
const tables={publish_task:tasks,content_item:[{id:'c',title:'旅行',created_at:now,status:'ready'},{id:'archived',created_at:now,workspace_archived_at:now}],social_account:[{id:'a',name:'品牌号',spec_id:'s',enabled:true}],platform_spec:[{id:'s',platform:'instagram'}]}
const admin={from(table){let filters=[],from=0,to=499,fields='*';const q={select(value){fields=value;return q},eq(k,v){filters.push([k,v]);return q},order(){return q},range(a,b){from=a;to=b;ranges.push([table,a,b]);return q},then(ok,bad){if(table!=='platform_spec')assert(filters.some(([k,v])=>k==='tenant_id'&&['tenant','other'].includes(v)));return Promise.resolve({data:(tables[table]||[]).slice(from,to+1).map(row=>fields==='*'?row:Object.fromEntries(fields.split(',').map(k=>[k.trim(),row[k.trim()]]))),count:5,error:fail?{}:null}).then(ok,bad)}};return q}}
const original=Module._load
Module._load=function(r,p,m){
 if(r==='@/lib/native-publication-snapshot'||r==='./native-publication-snapshot')return {readNativePublicationSnapshot:async()=>({channels:[],attempted_at:null,requested_at:null}),requestNativePublicationSync:async()=>{}};if(r==='@/lib/publication-snapshot'){const real=original.call(this,path.join(web,'lib/publication-snapshot.ts'),p,m);return {...real,readPublicationSnapshot:async()=>({posts:[],synced_at:null,attempted_at:null,error:null}),syncPublicationSnapshot:async()=>({posts:[]})}};if(r==='@/lib/supabase/server')return {createSupabaseAdmin:()=>admin,getCurrentUser:async()=>user};if(r.startsWith('@/'))return original.call(this,path.join(web,r.slice(2)),p,m);return original.call(this,r,p,m)}
async function main(){
 const {dashboardFor,taskBucket}=require(path.join(web,'lib/dashboard.ts')),{invalidateAll}=require(path.join(web,'lib/cache.ts'))
 const result=await dashboardFor('tenant',7)
 assert.equal(result.totals.tasks,1001);assert.equal(result.counts.public,997);assert.equal(result.counts.inbox,1);assert.equal(result.counts.manual,1);assert.equal(result.counts.attention,2);assert.equal(result.totals.success,998,'公开与收件箱送达都计成功');assert(result.attention.every(t=>t.bucket==='attention'),'成功送达不能列入优先处理')
 assert.equal(Object.values(result.counts).reduce((a,b)=>a+b),1001);assert.equal(result.platforms[0].tasks,1001)
 assert.equal(result.totals.contents,1);assert.equal(result.totals.archived,1);assert.equal(result.trend.at(-1).contents,2);assert.equal(result.trend.at(-1).tasks,1001)
 assert(ranges.some(([table,start])=>table==='publish_task'&&start===1000),'不能在一千条处截断')
 assert.equal(taskBucket({...tasks[0],postiz_status:'published'}),'attention','消息页不能当作公开帖子')
 assert.equal(taskBucket({...tasks[0],postiz_sync_error:'稍后核对'}),'inbox','后续核对失败不能抹掉已确认送达');assert.equal(taskBucket({...tasks[0],manual_confirmed_at:now,manual_published_url:'https://www.tiktok.com/@brand/video/123'}),'inbox','人工补链接不可重复计数');
 const count=ranges.length;await dashboardFor('tenant',7);assert.equal(ranges.length,count);await dashboardFor('other',7);assert(ranges.length>count,'缓存按租户隔离')
 const {GET}=require(path.join(web,'app/api/dashboard/route.ts'))
 user=null;assert.equal((await GET(new Request('http://fixture.invalid/api/dashboard'))).status,401)
 user={tenantId:'tenant'};assert.equal((await GET(new Request('http://fixture.invalid/api/dashboard?days=5'))).status,400)
 const cachedRanges=ranges.length;await GET(new Request('http://fixture.invalid/api/dashboard'));assert.equal(ranges.length,cachedRanges)
 await GET(new Request('http://fixture.invalid/api/dashboard?refresh=1'));assert(ranges.length>cachedRanges,'手动刷新必须绕过本站汇总缓存')
 tasks[4]={...tasks[4],postiz_post_id:null,postiz_status:null,published_url:'https://www.xiaohongshu.com/explore/note',account_id:'xhs'}
 tasks[5]={...tasks[5],closed_at:now,closed_reason:'用户明确结案',postiz_sync_error:'历史错误'}
 tables.social_account.push({id:'xhs',name:'小红书品牌号',spec_id:'xhs-spec',enabled:true});tables.platform_spec.push({id:'xhs-spec',platform:'xiaohongshu'})
 invalidateAll();const corrected=await dashboardFor('tenant',7)
 assert.equal(corrected.counts.public,996,'人工附原帖计入公开，已结案不计公开');assert.equal(corrected.counts.manual,2)
 assert.equal(corrected.counts.skipped,1);assert.equal(corrected.counts.attention,2,'必须查询结案字段，不把已结案重新列为异常')
 assert.equal(corrected.platforms.find(p=>p.platform==='xiaohongshu').counts.public,1)
 assert(!corrected.attention.some(t=>t.id===tasks[5].id))
 invalidateAll();fail=true;const response=await GET(new Request('http://fixture.invalid/api/dashboard'));assert.equal(response.status,503);assert(!(await response.text()).includes('secret'))
 console.log('总看板通过：超过一千条完整汇总、真实公开/人工/收件匣/异常分离、归档与趋势口径、租户缓存隔离、匿名拒绝及失败不显示零。')
}
main().catch(e=>{console.error(e);process.exitCode=1})
