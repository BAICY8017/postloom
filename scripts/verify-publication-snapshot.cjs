// 用真实同步、合并和读取代码检查补漏；外部服务只读替身，禁止发帖与联网。
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict')
const web=path.resolve(__dirname,'../apps/web'),ts=require(path.join(web,'node_modules/typescript'))
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f)
const now=new Date().toISOString(),snapshots=new Map();let calls=0,broken=false,user={tenantId:'tenant'},source=[],selections=[]
const make=(id,url,platform='instagram',state='PUBLISHED')=>({id,state,releaseURL:url,publishDate:now,content:'<p>旅行 '+id+'</p>',integration:{id:platform,providerIdentifier:platform,name:'品牌'}})
source=[make('p1','https://www.instagram.com/p/one/'),make('p2','https://www.instagram.com/p/two/'),make('p3','https://www.facebook.com/page/posts/123','facebook'),make('i1','https://www.tiktok.com/messages','tiktok'),make('i2','https://www.tiktok.com/messages?lang=en','tiktok'),make('draft',null,'instagram','DRAFT'),make('bad','javascript:alert(1)')]
const local=[{id:'local1',content_id:'c',account_id:'a',created_at:now,status:'published',postiz_post_id:'p1',postiz_status:'published',published_url:source[0].releaseURL},
 {id:'duplicate',content_id:'c',account_id:'a',created_at:now,status:'published',published_url:'https://instagram.com/reel/one/?utm_source=test'},
 {id:'manual',content_id:'c',account_id:'a',created_at:now,status:'published',published_url:source[1].releaseURL},
 {id:'manual-no-url',content_id:'c',account_id:'a',created_at:now,status:'published'}]
const tables={publish_task:local,social_account:[{id:'a',name:'品牌 IG',spec_id:'s',handle:'brand',enabled:true}],platform_spec:[{id:'s',platform:'instagram'}],content_item:[{id:'c',title:'旅行',created_at:now}]}
const admin={from(table){let filters=[],start=0,end=499,single=false;const q={select(fields){selections.push([table,fields]);return q},eq(k,v){filters.push([k,v]);return q},not(){return q},order(){return q},in(){return q},range(a,b){start=a;end=b;return q},maybeSingle(){single=true;return q},then(ok,bad){const tenant=filters.find(([k])=>k==='tenant_id')?.[1];if(table!=='platform_spec')assert(tenant,'业务查询必须限制租户');let data=table==='publication_snapshot'?(snapshots.get(tenant)||null):(tables[table]||[]).slice(start,end+1);return Promise.resolve({data,error:null,count:0}).then(ok,bad)}};return q},async rpc(name,args){assert.equal(name,'save_publication_snapshot');assert(args.p_tenant);const old=snapshots.get(args.p_tenant);if(!old||old.attempted_at<=args.p_started)snapshots.set(args.p_tenant,{posts:args.p_error?old?.posts||[]:args.p_posts,synced_at:args.p_error?old?.synced_at||null:new Date().toISOString(),attempted_at:args.p_started,error:args.p_error});return {data:true,error:null}}}
const original=Module._load
Module._load=function(r,p,m){
 if(r==='@/lib/native-publication-snapshot'||r==='./native-publication-snapshot')return {readNativePublicationSnapshot:async()=>({channels:[],attempted_at:null,requested_at:null}),requestNativePublicationSync:async()=>{}}
 if(r==='@/lib/supabase/server')return {createSupabaseAdmin:()=>admin,getCurrentUser:async()=>user}
 if(r==='@/lib/r2')return {};
 if(r==='@/lib/publish-operator')return {publicationOperators:async()=>new Map()};
 if(r==='@/lib/postiz')return {normalizePostizHandle:v=>String(v||'').replace(/^@/,'').toLowerCase(),listPostizPosts:async(tenant,start,end)=>{calls++;assert.equal(start,'1970-01-01T00:00:00.000Z');assert(Date.parse(end)>Date.now());if(broken)throw Error('NEVER_RETURN_CREDENTIAL');return structuredClone(source)},listPostizIntegrations:async()=>[{id:'instagram',identifier:'instagram',profile:'brand',name:'IG'},{id:'facebook',identifier:'facebook',name:'FB'},{id:'tiktok',identifier:'tiktok',name:'TK'}]}
 if(r.startsWith('@/'))return original.call(this,path.join(web,r.slice(2)),p,m)
 return original.call(this,r,p,m)
}
global.fetch=()=>{throw Error('禁止联网')}
async function main(){
 const {syncPublicationSnapshot,syncPublicationSnapshotIfDue,readPublicationSnapshot}=require(path.join(web,'lib/publication-snapshot.ts'))
 const {mergePublicationRecords,publicationIdentity,snapshotStatus}=require(path.join(web,'lib/publication-records.ts'))
 const {publicationBucket}=require(path.join(web,'lib/publish-delivery.ts'))
 assert.equal(publicationIdentity('https://youtu.be/one?si=tracking'),publicationIdentity('https://www.youtube.com/watch?v=one&feature=share'))
 assert.notEqual(publicationIdentity('https://youtube.com/watch?v=one'),publicationIdentity('https://youtube.com/watch?v=two'))
 assert.equal(publicationIdentity('https://facebook.com/story.php?story_fbid=123&id=page'),publicationIdentity(source[2].releaseURL))
 assert.equal(publicationIdentity('https://www.tiktok.com/messages'),null);assert.equal(publicationIdentity('https://password@example.com/p'),null)
 assert.equal(mergePublicationRecords([local[0],{...local[0],id:'no-url',published_url:null,postiz_status:'queued'},local[1]],[]).length,1,'编号与链接桥接去重，缺链接不能另算一条')
 await Promise.all([syncPublicationSnapshot('tenant',true),syncPublicationSnapshot('tenant',true)]);assert.equal(calls,1,'并发刷新合流')
 assert(selections.some(([table,fields])=>table==='publish_task'&&fields==='account_id,postiz_post_id'),'同步只读取绑定证据')
 selections=[];await syncPublicationSnapshotIfDue('tenant');assert.deepEqual(selections,[['publication_snapshot','attempted_at']],'未到同步时间不读取大快照');assert.equal(calls,1)
 const snapshot=await readPublicationSnapshot('tenant');let records=mergePublicationRecords(local,snapshot.posts)
 const counts=rows=>rows.reduce((a,t)=>(a[publicationBucket(t)]=(a[publicationBucket(t)]||0)+1,a),{})
 assert.deepEqual(counts(records),{public:3,inbox:2,manual:1});assert.equal(records.length,6)
 assert.equal(records.find(t=>t.id==='manual').postiz_status,'published','确切人工链接与平台记录合并升级');assert(records.find(t=>t.id==='manual').snapshot_only)
 assert.equal(records.filter(t=>t.external_record&&t.platform==='facebook').length,1,'没有本地任务也发现公开帖子')
 assert(!records.some(t=>t.postiz_post_id==='draft'||t.postiz_post_id==='bad'))
 await syncPublicationSnapshot('tenant',true);assert.deepEqual(counts(mergePublicationRecords(local,(await readPublicationSnapshot('tenant')).posts)),counts(records),'重复同步不累加')
 source.push({...source[0],publishDate:'2099-01-01T00:00:00Z'});await syncPublicationSnapshot('tenant',true);assert.equal((await readPublicationSnapshot('tenant')).posts.length,snapshot.posts.length,'周期计划展开的同编号记录只计一次');source.pop()
 const before=calls;await syncPublicationSnapshot('tenant');assert.equal(calls,before,'后台五分钟节流')
 assert.deepEqual((await readPublicationSnapshot('other')).posts,[],'另一个租户不能读到快照')
 const {dashboardFor}=require(path.join(web,'lib/dashboard.ts'));const d=await dashboardFor('tenant',7,true)
 assert.equal(d.counts.public,3);assert.equal(d.counts.inbox,2);assert.equal(d.totals.success,5);assert.equal(d.counts.manual,1);assert.equal(d.trend.at(-1).tasks,4,'同步历史不伪造成今天新建任务')
 const {GET:publishGET}=require(path.join(web,'app/api/publish/route.ts'))
 let reply=await publishGET(new Request('http://fixture.invalid/api/publish?status=success'));let payload=await reply.json();assert.equal(reply.status,200);assert.equal(payload.tasks.length,5,'发布中心成功列表与看板一致');
 reply=await publishGET(new Request('http://fixture.invalid/api/publish?task_id=synced:p3'));payload=await reply.json();assert.equal(payload.tasks.length,1);assert.equal(payload.tasks[0].content_id,null);assert.equal(payload.tasks[0].external_record,true);assert.equal(payload.tasks[0].published_url,'https://www.facebook.com/page/posts/123');
 reply=await publishGET(new Request('http://fixture.invalid/api/publish?status=manual'));payload=await reply.json();assert.equal(payload.tasks.length,1,'已核实人工链接不在两处重复出现');
 const healthy=await readPublicationSnapshot('tenant');broken=true;await assert.rejects(syncPublicationSnapshot('tenant',true));const failed=await readPublicationSnapshot('tenant');assert.deepEqual(failed.posts,healthy.posts);assert.equal(snapshotStatus(failed).state,'stale');assert(!JSON.stringify(failed).includes('NEVER_RETURN'))
 broken=false;source=[{}];await assert.rejects(syncPublicationSnapshot('tenant',true));assert.deepEqual((await readPublicationSnapshot('tenant')).posts,healthy.posts,'异常列表不能清空旧记录')
 source=[make('p1','https://www.instagram.com/p/one/')];await syncPublicationSnapshot('tenant',true);records=mergePublicationRecords(local,(await readPublicationSnapshot('tenant')).posts)
 assert(records.some(t=>t.postiz_status==='missing'&&publicationBucket(t)==='attention'),'旧公开记录消失时保留待核对入口');assert.equal(counts(records).manual,1,'原帖失联后也不能与人工登记重复统计')
 const recent={...local[0],postiz_status:'failed',postiz_checked_at:'2099-01-01T00:00:00Z',published_url:null};assert.equal(mergePublicationRecords([recent],snapshot.posts,false)[0].postiz_status,'failed','旧全量快照不能覆盖较新的任务核对')
 user=null;const {GET}=require(path.join(web,'app/api/dashboard/route.ts'));assert.equal((await GET(new Request('http://fixture.invalid/api/dashboard?refresh=1'))).status,401)
 console.log('发布台账通过：外部漏项补入、链接与编号去重、人工记录合并、两条收件箱独立计数、全历史读取、并发与重复同步、租户隔离、失败保留、异常数据保护、记录消失提示与新旧结果顺序。')
}
main().catch(e=>{console.error(e);process.exitCode=1})
