// 内容列表的发布状态轮询不能反复签名和加载封面。
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict')
const web=path.resolve(__dirname,'../apps/web'),ts=require(path.join(web,'node_modules/typescript'))
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f)
let signs=0,renderReads=0,taskError=false,queries=[],items=null,rpcRanges=[]
let summaries=[{content_id:'c',workflow_status:'published',task_total:1,task_published:1}]
// 总览按页读取：替身和真实接口一样每次最多给 1000 行，并要求调用方指定固定顺序。
const admin={rpc(_,args){assert.equal(args.p_tenant_id,'tenant');let ordered=false,span=[0,999];const r={order(k){assert.equal(k,'content_id');ordered=true;return r},range(a,b){span=[a,b];return r},then(ok,bad){assert(ordered,'翻页读取必须有固定顺序');assert(span[1]-span[0]<1000);rpcRanges.push(span);return Promise.resolve({data:summaries.slice(span[0],span[1]+1),error:null}).then(ok,bad)}};return r},from(table){let filters=[],archived=false,span=null
 const q={select(columns){if(table==='publish_task')for(const name of ['created_at','submitted_at','published_at'])assert(columns.split(', ').includes(name));return q},eq(k,v){filters.push([k,v]);return q},in(k,v){filters.push([k,v]);queries.push(['in',k,v,table]);return q},not(k){if(k==='workspace_archived_at')archived=true;return q},order(k){if(!archived)queries.push(['order',k]);return q},range(a,b){span=[a,b];if(!archived)queries.push(['range',a,b]);return q},is(k,v){queries.push(['is',k,v]);return q},neq(k,v){queries.push(['neq',k,v]);return q},ilike(k,v){queries.push(['ilike',k,v]);return q},gte(k,v){queries.push(['gte',k,v]);return q},lt(k,v){queries.push(['lt',k,v]);return q},limit(){return q},then(ok,bad){
  if(table!=='platform_spec')assert(filters.some(([k,v])=>k==='tenant_id'&&v==='tenant'))
  if(table==='content_render')renderReads++
  const rows={content_item:archived?[]:[{id:'c',title:'京都',account_ids:['a']}],content_render:[{content_id:'c',cover_key:'cover'}],content_page:[{content_id:'c',image_key:'cover',page_no:1,status:'done'}],
   publish_task:[{id:'t',content_id:'c',account_id:'a',status:'published',postiz_post_id:'post',postiz_status:'failed',postiz_synced_at:'2026-10-15T00:00:00Z',error:'平台授权已过期'}],social_account:[{id:'a',name:'品牌号',spec_id:'s'}],platform_spec:[{id:'s',platform:'instagram'}]}
  if(table==='content_item'&&items&&!archived){
   // 大数据量场景：按 id 名单筛、按创建时间倒序、再切页，和数据库行为一致。
   const wanted=filters.find(([k,v])=>k==='id'&&Array.isArray(v))?.[1];let found=(wanted?items.filter(i=>wanted.includes(i.id)):items).slice().sort((a,b)=>b.created_at.localeCompare(a.created_at))
   return Promise.resolve({data:span?found.slice(span[0],span[1]+1):found,count:found.length,error:null}).then(ok,bad)
  }
  return Promise.resolve({data:rows[table],count:1,error:table==='publish_task'&&taskError?{message:'unavailable'}:null}).then(ok,bad)
 }};return q
}}
const original=Module._load
Module._load=function(r,p,m){
 if(r==='@/lib/native-publication-snapshot'||r==='./native-publication-snapshot')return {readNativePublicationSnapshot:async()=>({channels:[],attempted_at:null,requested_at:null}),requestNativePublicationSync:async()=>{}}
 if(r==='@/lib/publication-snapshot'){const real=original.call(this,path.join(web,'lib/publication-snapshot.ts'),p,m);return {...real,readPublicationSnapshot:async()=>({posts:[],synced_at:null,attempted_at:null,error:null}),syncPublicationSnapshot:async()=>({posts:[]})}};if(r==='@/lib/supabase/server')return {createSupabaseAdmin:()=>admin,getCurrentUser:async()=>({tenantId:'tenant'})}
 if(r==='@/lib/r2')return {loadR2Config:async()=>({}),presignMany:async()=>{signs++;return {cover:'https://fixture.invalid/cover'}}}
 if(r==='@/lib/video/preferences')return {}
 if(r.startsWith('@/'))return original.call(this,path.join(web,r.slice(2)),p,m)
 return original.call(this,r,p,m)
}
async function main(){
 const {GET}=require(path.join(web,'app/api/content/route.ts'))
 let r=await GET(new Request('http://fixture.invalid/api/content?publication_only=1')),j=await r.json()
 assert.equal(r.status,200);assert.equal(signs,0);assert.equal(renderReads,0)
 assert.equal(j.items[0].publish_summary.accounts[0].postiz_status,'failed');assert.equal(j.items[0].publish_summary.accounts[0].platform,'instagram');assert.equal(j.items[0].story_done_count,1)
 r=await GET(new Request('http://fixture.invalid/api/content'));j=await r.json();assert.equal(j.items[0].cover,'https://fixture.invalid/cover');assert.equal(signs,1);assert.equal(renderReads,1)
 queries=[];r=await GET(new Request('http://fixture.invalid/api/content?page=3&limit=24&q=100%25&from=2026-10-01&to=2026-10-17'));j=await r.json()
 assert.equal(r.status,200);assert.equal(j.page,3);assert(queries.some(q=>JSON.stringify(q)===JSON.stringify(['range',48,71])),'旧内容可读第三页');assert.deepEqual(queries.filter(q=>q[0]==='order').map(q=>q[1]),['created_at','id']);assert(queries.some(q=>q[0]==='ilike'&&q[2]==='%100\\%%'));assert(queries.some(q=>q[0]==='lt'&&q[2]==='2026-10-17T15:00:00.000Z'),'结束日包含完整日本日期')
 for(const query of ['page=0','page=NaN','limit=0','limit=201','from=2026-13-01','from=2026-02-30','from=2026-10-18&to=2026-10-17'])assert.equal((await GET(new Request('http://fixture.invalid/api/content?'+query))).status,400)
 summaries=[{content_id:'c',workflow_status:'ready',task_total:0},{content_id:'d',workflow_status:'ready',task_total:1},{content_id:'e',workflow_status:'published',task_total:1}]
 queries=[];r=await GET(new Request('http://fixture.invalid/api/content?workflow=prepared'));j=await r.json();assert.equal(j.counts.prepared,1);assert.equal(j.counts.ready,1);assert.equal(j.counts.published,1);assert.equal(j.allTotal,3);assert.equal(j.items[0].workflow_status,'prepared');assert(queries.some(q=>q[0]==='in'&&q[1]==='id'&&q[2].length===1&&q[2][0]==='c'),'先分清未建任务再筛选分页')
 // 内容超过一千条：总览要翻页取全；不选状态时不能把上千个 id 拼进查询地址。
 const stamp=i=>new Date(Date.UTC(2026,0,1,0,i)).toISOString(),name=i=>'n'+String(i).padStart(4,'0')
 summaries=Array.from({length:2500},(_,i)=>({content_id:name(i),workflow_status:i<400?'published':i===2499?'archived':'ready',task_total:1,task_published:i<400?1:0}))
 items=summaries.map((row,i)=>({id:row.content_id,title:'内容'+i,created_at:stamp(i),account_ids:[]}))
 queries=[];rpcRanges=[];r=await GET(new Request('http://fixture.invalid/api/content?publication_only=1'));j=await r.json();assert.equal(r.status,200)
 assert.deepEqual(rpcRanges,[[0,999],[1000,1999],[2000,2999]],'超过一千行要继续读下一页');assert.equal(j.allTotal,2499);assert.equal(j.counts.published,400);assert.equal(j.counts.ready,2099);assert.equal(j.counts.archived,1)
 assert(!queries.some(q=>q[0]==='in'&&q[1]==='id'&&q[3]==='content_item'),'未选状态且名单很长时不按 id 名单筛');assert(queries.some(q=>q[0]==='is'&&q[1]==='workspace_archived_at'&&q[2]===null));assert(queries.some(q=>q[0]==='neq'&&q[1]==='status'&&q[2]==='archived'))
 assert.equal(j.items.length,50);assert.equal(j.items[0].id,name(2499));assert.equal(j.items[1].workflow_status,'ready')
 // 选了状态且名单超过三百：分批查、内存里排好再切页，每批不超过三百个 id。
 queries=[];r=await GET(new Request('http://fixture.invalid/api/content?publication_only=1&workflow=published&page=2&limit=50'));j=await r.json();assert.equal(r.status,200)
 const idLists=queries.filter(q=>q[0]==='in'&&q[1]==='id'&&q[3]==='content_item').map(q=>q[2].length);assert.deepEqual(idLists,[300,100,50]);assert.equal(j.total,400);assert.equal(j.pageCount,8);assert.equal(j.page,2)
 assert.deepEqual(j.items.map(i=>i.id),Array.from({length:50},(_,i)=>name(349-i)),'分批合并后的分页顺序与数据库排序一致');assert(j.items.every(i=>i.workflow_status==='published'))
 r=await GET(new Request('http://fixture.invalid/api/content?publication_only=1&workflow=published&page=9&limit=50'));j=await r.json();assert.equal(j.items.length,0);assert.equal(j.total,400)
 items=null;summaries=[{content_id:'c',workflow_status:'published',task_total:1,task_published:1}]
 const {contentDate,publicationTiming}=require(path.join(web,'lib/publication-timing.ts'))
 assert.equal(contentDate('2026-10-17T15:30:00Z'),'2026/10/18 00:30');assert.equal(contentDate('invalid'),'未记录')
 const nativeTime='2026-10-16T23:00:00Z',checked='2026-10-18T00:00:00Z'
 assert.deepEqual(publicationTiming({postiz_status:'published',native_published_at:nativeTime,source_published_at:checked,postiz_synced_at:checked}),{label:'发布',at:nativeTime})
 assert.equal(publicationTiming({postiz_status:'published',postiz_synced_at:checked}).label,'发布时间未返回','不能把同步日期当作发布日')
 assert.equal(publicationTiming({postiz_status:'published',source_published_at:nativeTime}).label,'平台记录','发布服务的计划时间不冒充实际公开时间')
 assert.equal(publicationTiming({postiz_status:'inbox',submitted_at:nativeTime,postiz_synced_at:checked}).label,'提交到收件箱')
 assert.equal(publicationTiming({postiz_status:'inbox',postiz_synced_at:checked}).at,undefined)
 assert.equal(publicationTiming({status:'published',published_at:nativeTime}).label,'人工登记')
 assert.equal(publicationTiming({scheduled_at:nativeTime}).label,'计划发布')
 assert.deepEqual(publicationTiming({closed_at:checked,postiz_status:'published',native_published_at:nativeTime}),{label:'结案',at:checked},'结案时间不能显示成发布时间')
 assert.equal(publicationTiming({status:'not_created'}).label,'尚未建立发布任务')
 taskError=true;r=await GET(new Request('http://fixture.invalid/api/content?publication_only=1'));assert.equal(r.status,503,'任务读取失败不能伪装成无发布记录')
 console.log('内容列表通过：租户隔离、真实平台失败和账号归属、轻量状态读取不查询成品或签名封面、普通封面兼容、超过一千条时翻页取全与分批筛选及读取失败保护。')
}
main().catch(e=>{console.error(e);process.exitCode=1})
