// 离线验证完成口径与跨租户关联，禁止连接生产或提交平台。
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict')
const web=path.resolve(__dirname,'../apps/web'),ts=require(path.join(web,'node_modules/typescript'))
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f)
const id='12345678-1234-4234-8234-123456789012',content='12345678-1234-4234-8234-123456789013',taskId='12345678-1234-4234-8234-123456789014'
const contentReads=[]
let user={tenantId:'tenant',id:'user'},fail=false,conflict=false,foreign=false,rpcs=0,saves=0
const old={id,plan_id:'day',platform:'youtube',ordinal:1,content_id:null,task_id:null,updated_at:'2026-10-23T01:00:00Z',planned_at:'2026-10-23T11:30:00Z',topic:'富良野'}
const tables={operation_day:[{id:'day',plan_date:'2026-10-23'}],operation_plan_item:[old],content_item:[{id:content,title:'富良野'}],social_account:[{id:'a',spec_id:'s'}],platform_spec:[{id:'s',platform:'youtube'}],publish_task:[{id:taskId,content_id:content,account_id:'a',status:'pending'}]}
const db={from(table){let filters=[],updating=false,from=0,to=499;const q={select(){return q},eq(k,v){filters.push([k,v]);return q},gte(){return q},lte(){return q},is(){return q},in(k,values){filters.push([k,values]);return q},order(){return q},range(a,b){from=a;to=b;return q},update(){updating=true;saves++;return q},maybeSingle(){return q},then(ok,bad){if(table!=='platform_spec')assert(filters.some(([k,v])=>k==='tenant_id'&&v==='tenant'),'所有业务查询显式租户过滤');if(table==='content_item')contentReads.push(filters);const single=filters.some(([k,v])=>k==='id'&&!Array.isArray(v));let rows=(tables[table]||[]).filter(row=>filters.every(([k,v])=>k==='tenant_id'||k==='updated_at'||(Array.isArray(v)?v.includes(row[k]):row[k]===v))).slice(from,to+1);if(table==='content_item'&&foreign)rows=[];return Promise.resolve({data:updating?(conflict?null:{id}):single?(rows[0]||null):rows,error:fail?{code:'database'}:null}).then(ok,bad)}};return q},rpc(name,args){assert.equal(args.p_tenant,'tenant');rpcs++;return Promise.resolve({data:name==='start_operation_content'?content:'day',error:fail?{}:null})}}
const orig=Module._load
Module._load=function(r,p,m){if(r==='@/lib/supabase/server')return {getCurrentUser:async()=>user,createSupabaseAdmin:()=>db,writeAudit:async()=>{}};if(r==='@/lib/publication-snapshot')return {allPublicationTasks:async()=>tables.publish_task,readPublicationSnapshot:async()=>({posts:[],synced_at:null,error:null})};if(r==='@/lib/native-publication-snapshot')return {readNativePublicationSnapshot:async()=>({channels:[]})};if(r==='@/lib/native-publications')return {withNativePublications:r=>r};if(r.startsWith('@/'))return orig.call(this,path.join(web,r.slice(2)),p,m);return orig.call(this,r,p,m)}
async function main(){const {defaultPlanItems,validDay,planProgress,summarizePlan}=require(path.join(web,'lib/operation-plan.ts')),{localDate}=require(path.join(web,'lib/timezone.ts'))
assert(validDay('2026-10-23'));for(const d of ['2026-99-12','2026-02-30','bad',null])assert(!validDay(d));assert.equal(localDate(new Date('2026-10-22T15:01:00Z')),'2026-10-23')
const slots=defaultPlanItems('2026-10-23'),core=slots.filter(s=>['facebook','instagram','threads','x'].includes(s.platform));assert.equal(slots.length,27);assert.equal(core.length,20);assert.equal(core.filter(s=>s.language==='zh-TW').length,10);assert.equal(core.filter(s=>s.destination==='').length,20);assert.equal(slots.filter(s=>s.goal==='inbox').length,2);assert.deepEqual(slots.filter(s=>s.platform==='youtube').slice(0,2).map(s=>s.language),slots.filter(s=>s.platform==='tiktok').map(s=>s.language),'同版视频语言必须一致');assert(slots.every(s=>s.planned_at==='2026-10-23T19:00:00+09:00'));assert.notEqual(slots[0].language+slots[2].language,defaultPlanItems('2026-10-24')[0].language+defaultPlanItems('2026-10-24')[2].language)
for(const day of ['2026-11-02','2026-11-03']){const resumed=defaultPlanItems(day),core=resumed.filter(x=>['facebook','instagram','threads','x'].includes(x.platform));assert.equal(resumed.length,27);assert.equal(resumed.filter(x=>x.goal==='public').length,25);assert.equal(resumed.filter(x=>x.goal==='inbox').length,2);assert.equal(core.filter(x=>x.language==='zh-TW').length,10);assert.equal(core.filter(x=>x.destination==='').length,20);assert(resumed.every(x=>x.planned_at===day+'T19:00:00+09:00'));assert(!resumed.some(x=>x.platform==='xiaohongshu'));assert.deepEqual(resumed.filter(x=>x.platform==='tiktok').map(x=>x.language),resumed.filter(x=>x.platform==='youtube').slice(0,2).map(x=>x.language))}
// 内置模板不随具体日期切换：任何日期的条数、目标和默认时刻都相同，只有语言轮换按奇偶日交替。
const shape=day=>defaultPlanItems(day).map(x=>[x.platform,x.ordinal,x.goal,x.planned_at.slice(10)].join('|'))
for(const day of ['2025-01-01','2026-10-23','2026-11-01','2026-11-02','2030-06-30'])assert.deepEqual(shape(day),shape('2026-11-03'),day)
const planSource=fs.readFileSync(path.join(web,'lib/operation-plan.ts'),'utf8');assert(!/20\d{2}-\d{2}-\d{2}/.test(planSource),'排期模板里不能写死具体日期')
const {instructionsForDay}=require(path.join(web,'lib/operation-plan.ts'));assert.match(instructionsForDay('2026-11-02'),/先排期再执行/);assert.equal(instructionsForDay('2020-01-01'),instructionsForDay('2030-01-01'))
// 配额可由环境变量覆盖：没写到或写 0 的平台不排；写错时回落内置模板且不抛错。
const quotaCount=(value,day='2026-11-02')=>{process.env.OPERATION_PLAN_DAILY_QUOTA=value;try{const out={};for(const x of defaultPlanItems(day))out[x.platform]=(out[x.platform]||0)+1;return out}finally{delete process.env.OPERATION_PLAN_DAILY_QUOTA}}
assert.deepEqual(quotaCount('{"instagram":3,"tiktok":2,"x":0,"xiaohongshu":1}'),{instagram:3,tiktok:2,xiaohongshu:1})
process.env.OPERATION_PLAN_DAILY_QUOTA='{"instagram":3,"tiktok":1}';const custom=defaultPlanItems('2026-11-02');delete process.env.OPERATION_PLAN_DAILY_QUOTA
assert.deepEqual(custom.map(x=>x.ordinal),[1,2,3,1]);assert.equal(custom[3].goal,'inbox');assert(custom.every(x=>x.planned_at==='2026-11-02T19:00:00+09:00'));assert.deepEqual(custom.slice(0,3).map(x=>x.language),defaultPlanItems('2026-11-02').filter(x=>x.platform==='instagram').slice(0,3).map(x=>x.language),'覆盖条数不改变语言轮换')
const builtin={facebook:5,instagram:5,threads:5,x:5,youtube:5,tiktok:2}
for(const bad of ['{bad','[3]','"3"','null','{"instagram":-1}','{"instagram":1.5}','{"instagram":"3"}','{"instagram":999}','{"weibo":3}','   '])assert.deepEqual(quotaCount(bad),builtin,'非法配额回落默认：'+bad)
assert.deepEqual(quotaCount('{}'),{},'空对象表示所有平台都不排')
const slot={...old,content_id:content,goal:'public'},base={id:taskId,content_id:content,platform:'youtube',status:'published',postiz_post_id:'remote',postiz_status:'published',published_url:'https://www.youtube.com/shorts/video'}
assert(planProgress(slot,[base]).done);assert(!planProgress(slot,[{...base,postiz_status:'queued'}]).done);assert(!planProgress(slot,[{...base,published_url:null}]).done);assert(!planProgress(slot,[{...base,closed_at:'now'}]).done);assert(!planProgress(slot,[base,{...base,id:'second'}]).done);assert(!planProgress({...slot,content_id:null},[base]).done)
const inbox={...base,platform:'tiktok',postiz_status:'inbox',published_url:'https://www.tiktok.com/messages'};assert(!planProgress({...slot,platform:'tiktok'},[inbox]).done);assert(planProgress({...slot,platform:'tiktok',goal:'inbox'},[inbox]).done)
const manual={...base,postiz_post_id:null,postiz_status:null,published_url:'https://www.youtube.com/shorts/video'};assert(planProgress(slot,[manual]).done);assert(!planProgress(slot,[{...manual,published_url:null}]).done)
const summary=summarizePlan([{platform:'youtube',progress:planProgress(slot,[base])},{platform:'tiktok',progress:planProgress({...slot,platform:'tiktok',goal:'inbox'},[inbox])},{platform:'youtube',progress:planProgress(slot,[])}]);assert.deepEqual([summary.done,summary.remaining,summary.public,summary.inbox],[2,1,1,1])
const {GET,POST,PATCH}=require(path.join(web,'app/api/operation-plan/route.ts'));const req=(method,body)=>new Request('http://fixture/api/operation-plan',{method,headers:{'content-type':'application/json'},body:JSON.stringify(body)})
user=null;assert.equal((await GET(new Request('http://fixture/api/operation-plan?from=2026-10-23&to=2026-10-23'))).status,401);assert.equal((await POST(req('POST',{day:'2026-10-23'}))).status,401);user={tenantId:'tenant',id:'user'}
assert.equal((await GET(new Request('http://fixture/api/operation-plan?from=bad&to=2026-10-23'))).status,400);assert.equal((await POST(req('POST',{day:'2026-02-30'}))).status,400);assert.equal((await POST(req('POST',{day:'2026-10-23'}))).status,200);assert.equal(rpcs,1)
assert.equal((await GET(new Request('http://fixture/api/operation-plan?from=2026-10-23&to=2026-10-23'))).status,200)
contentReads.length=0
const overview=await(await GET(new Request('http://fixture/api/operation-plan?from=2026-10-23&to=2026-10-23&view=overview'))).json();assert(!('contents' in overview));assert(!('tasks' in overview));assert(!('note' in overview.items[0]));assert(!('updated_at' in overview.items[0]));assert.equal(overview.days[0].summary.total,1);assert.equal(contentReads.length,0,'没有当天历史时工作台无需查成品库')
const previousDays=tables.operation_day;tables.operation_day=[];tables.publish_task[0]={...tables.publish_task[0],created_at:'2026-10-22T14:00:00Z',status:'published',published_url:'https://www.youtube.com/shorts/history'}
const historical=await (await GET(new Request('http://fixture/api/operation-plan?from=2026-10-22&to=2026-10-22'))).json();assert.equal(historical.days[0].history_only,true);assert.equal(historical.days[0].summary.total,1,'历史只恢复实际记录，不凭空补30条');assert.equal(historical.days[0].summary.done,1);assert.match(historical.items.find(i=>i.historical).note,/建立任务时间/)
contentReads.length=0
const historicalOverview=await (await GET(new Request('http://fixture/api/operation-plan?from=2026-10-22&to=2026-10-22&view=overview'))).json()
assert.equal(historicalOverview.items[0].topic,'富良野')
assert.deepEqual(contentReads.map(filters=>filters.find(([k])=>k==='id')?.[1]),[[content]],'只读日期范围内的历史标题')
tables.operation_day=previousDays;tables.publish_task[0]={id:taskId,content_id:content,account_id:'a',status:'pending'}

foreign=true;assert.equal((await PATCH(req('PATCH',{id,updated_at:old.updated_at,content_id:content}))).status,404);foreign=false
assert.equal((await PATCH(req('PATCH',{id,updated_at:old.updated_at,content_id:content,task_id:taskId}))).status,200);conflict=true;assert.equal((await PATCH(req('PATCH',{id,updated_at:old.updated_at,topic:'新选题'}))).status,409);conflict=false
old.content_id='12345678-1234-4234-8234-123456789099'
assert.equal((await PATCH(req('PATCH',{id,updated_at:old.updated_at,content_id:content,task_id:taskId}))).status,409)
assert.equal((await PATCH(req('PATCH',{id,updated_at:old.updated_at,content_id:content,task_id:taskId,correct_association:true}))).status,200)
tables.publish_task.push({id:'old-task',content_id:old.content_id,account_id:'a'})
assert.equal((await PATCH(req('PATCH',{id,updated_at:old.updated_at,content_id:content,task_id:taskId,correct_association:true}))).status,409)
tables.publish_task.pop();old.task_id='old-task'
assert.equal((await PATCH(req('PATCH',{id,updated_at:old.updated_at,content_id:content,task_id:taskId,correct_association:true}))).status,409)
old.task_id=null;old.content_id=null
fail=true;assert.equal((await GET(new Request('http://fixture/api/operation-plan?from=2026-10-23&to=2026-10-23'))).status,503)
console.log('每日排期通过：默认配额不随日期切换/环境变量覆盖配额/语言轮换/工作区时区日界、公开与收件匣分离、未知与跳过不计完成、歧义不猜配、租户隔离、并发编辑冲突与读取失败。')}
main().catch(e=>{console.error(e);process.exitCode=1})
