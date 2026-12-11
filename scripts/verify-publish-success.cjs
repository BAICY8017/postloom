// 收件箱成功口径必须贯通筛选、内容列表和看板；不联网或提交真实发布。
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict')
const web=path.resolve(__dirname,'../apps/web'),ts=require(path.join(web,'node_modules/typescript'))
for(const ext of ['.ts','.tsx'])require.extensions[ext]=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX,esModuleInterop:true}}).outputText,f)
let user={tenantId:'tenant'},tasks=[]
let contents=[{id:'c',title:'旅行',source_language:'en'}]
const detailReads=[]
const make=(id,patch={})=>({id,content_id:'c',account_id:'a',status:'published',postiz_post_id:id,postiz_status:'inbox',created_at:'2026-10-18T01:00:00Z',...patch})
tasks=[make('inbox'),make('confirmed',{manual_confirmed_at:'2026-10-18T01:00:00Z',manual_published_url:'https://www.tiktok.com/@brand/video/123'}),make('later-unavailable',{postiz_sync_error:'核对暂时失败'}),make('public',{postiz_status:'published',published_url:'https://www.tiktok.com/@brand/video/456'}),make('failed',{postiz_status:'failed'}),make('queued',{postiz_status:'queued'}),make('not-confirmed',{postiz_post_id:null}),make('manual',{postiz_post_id:null,postiz_status:null}),make('missing-url',{postiz_status:'published'})]
const admin={from(table){const filters=[],tests=[];let columns='';let from=0,to=299,single=false,mutation=null;const q={select(fields){columns=fields;return q},maybeSingle(){single=true;return q},update(patch){mutation=patch;return q},order(){return q},limit(){return q},or(){return q},range(a,b){from=a;to=b;return q},eq(k,v){filters.push([k,v]);if(k!=='tenant_id')tests.push(row=>row[k]===v);return q},in(k,vs){tests.push(row=>vs.includes(row[k]));return q},is(k,v){tests.push(row=>(row[k]??null)===v);return q},then(ok,bad){
 if(table!=='platform_spec')assert(filters.some(([k,v])=>k==='tenant_id'&&v==='tenant'),'业务查询必须限制租户')
 const rows={publish_task:tasks,content_item:contents,social_account:[{id:'a',name:'品牌号',spec_id:'s',language:'en'}],content_render:[],platform_spec:[{id:'s',platform:'tiktok'}]}[table]||[]
 const matches=rows.filter(row=>tests.every(fn=>fn(row))).slice(from,to+1);if(table==='content_item'&&columns.includes('gen_mode'))detailReads.push(matches.map(row=>row.id));if(mutation)for(const row of matches)Object.assign(row,mutation);return Promise.resolve({data:single?matches[0]||null:matches,error:null}).then(ok,bad)
 }};return q}}
const original=Module._load
Module._load=function(r,p,m){
 if(r==='@/lib/native-publication-snapshot'||r==='./native-publication-snapshot')return {readNativePublicationSnapshot:async()=>({channels:[],attempted_at:null,requested_at:null}),requestNativePublicationSync:async()=>{}}
 if(r==='@/lib/publication-snapshot'){const real=original.call(this,path.join(web,'lib/publication-snapshot.ts'),p,m);return {...real,readPublicationSnapshot:async()=>({posts:[],synced_at:null,attempted_at:null,error:null}),syncPublicationSnapshot:async()=>({posts:[]})}};if(r==='@/lib/supabase/server')return {createSupabaseAdmin:()=>admin,getCurrentUser:async()=>user,writeAudit:async()=>{}}
 if(r==='@/lib/r2')return {}
 if(r==='@/lib/publish-operator')return {publicationOperators:async(tenant)=>{assert.equal(tenant,'tenant');return new Map()}}
 if(r==='@/lib/contact-cta')return {composePublishCaption:()=>'',captionContactUrl:()=>'',confirmedProfileLink:()=>''}
 if(r.startsWith('@/'))return original.call(this,path.join(web,r.slice(2)),p,m)
 return original.call(this,r,p,m)
}
global.fetch=()=>{throw Error('禁止联网')}
async function main(){
 const {GET,PATCH}=require(path.join(web,'app/api/publish/route.ts'))
 const list=async(status)=>{const r=await GET(new Request('http://fixture.invalid/api/publish?status='+status));assert.equal(r.status,200);return (await r.json()).tasks.map(t=>t.id).sort()}
 assert.deepEqual(await list('success'),['confirmed','inbox','later-unavailable','public'])
 assert.deepEqual(await list('inbox'),['confirmed','inbox','later-unavailable'],'补链接及后续核对失败不改变已送达成功')
 assert.deepEqual(await list('public'),['confirmed','public'],'收件箱不能冒充公开，公开必须有链接')
 assert.deepEqual(await list('manual'),['manual'],'收件箱补链接不在人工统计重复出现')
 assert.deepEqual(await list('attention'),['failed','missing-url','not-confirmed'])
 assert.deepEqual(await list('processing'),['queued'])
 user=null;assert.equal((await GET(new Request('http://fixture.invalid/api/publish?status=success'))).status,401);user={tenantId:'tenant'}
 const {publicationResult,publicationBucket}=require(path.join(web,'lib/publish-delivery.ts'))
 const {PublicationResult}=require(path.join(web,'app/(app)/publication-results.tsx'))
 const React=require(path.join(web,'node_modules/react')),{renderToStaticMarkup}=require(path.join(web,'node_modules/react-dom/server'))
 const html=renderToStaticMarkup(React.createElement(PublicationResult,{task:tasks[0],compact:true}))
 assert.match(html,/发布成功 · 已送达收件箱/);assert(!html.includes('去处理'));assert(!html.includes('查看原帖'))
 assert.equal(publicationResult(tasks[0]).tone,'ok');assert.equal(publicationBucket(tasks[6]),'attention','缺少提交编号不算确认送达')
 assert(!['public','inbox'].includes(publicationBucket(tasks[5])),'只有排队编号不算成功')
 const originalTasks=tasks;tasks=[...Array.from({length:301},(_,i)=>make('inbox-'+i,{postiz_sync_error:'稍后核对'})),make('older-failed',{postiz_status:'failed'})];assert.deepEqual(await list('attention'),['older-failed'],'分页后才能截取结果，不能被最近三百条成功送达挤掉');tasks=originalTasks;
 const {publicationList}=require(path.join(web,'lib/publication-list.ts'))
 const {isPublicPublication}=require(path.join(web,'lib/publication-records.ts'))
 const manual={...make('linked',{postiz_post_id:null,postiz_status:null}),platform:'xiaohongshu',published_url:'https://www.xiaohongshu.com/discovery/item/note?source=share'}
 assert(isPublicPublication(manual));assert(!isPublicPublication({...manual,published_url:null}))
 for(const url of ['https://www.xiaohongshu.com/user/profile/brand','https://example.test/post/1','https://www.tiktok.com/messages','https://x.com/brand/status/123'])assert(!isPublicPublication({...manual,published_url:url}),'主页、未知站和错误平台不能计公开')
 assert(!isPublicPublication({...manual,closed_at:'2026-10-22T00:00:00Z'}));assert(!isPublicPublication({...manual,postiz_post_id:'failed',postiz_status:'failed'}))
 const linkedScope=publicationList([manual],new URLSearchParams('status=public'))
 assert.equal(linkedScope.total,1);assert.equal(linkedScope.counts.public,1);assert.equal(linkedScope.counts.manual,1,'来源统计保留且说明重叠，不修改人工证据')
 assert.equal(publicationList([manual],new URLSearchParams('q=discovery/item/note')).total,1)

 const history=Array.from({length:401},(_,i)=>({...make('history-'+i),content_title:i===0?'東京塔 guest room':'其他主题',account_name:'品牌旅行',platform:i===0?'youtube':'tiktok',created_at:i===0?'2026-10-18T15:00:00Z':'2026-10-19T15:00:00Z',delivery_success:true}))
 const query=q=>publicationList(history,new URLSearchParams(q))
 assert.equal(query('page=1').tasks.length,24);assert.equal(query('page=2').tasks.length,24);assert.equal(query('page=999').page,17);assert.equal(query('page=-1').page,1)
 assert.equal(query('q=東京塔+GUEST&page=1').tasks[0].id,'history-0','旧主题搜索先于分页，英文忽略大小写')
 assert.equal(query('platform=youtube&from=2026-10-19&to=2026-10-19&page=1').total,1,'日本凌晨边界必须按+09:00筛选')
 assert.equal(query('platform=youtube&from=2026-10-18&to=2026-10-18&page=1').total,0)
 assert.equal(query('task_id=history-0&page=1').total,1);assert.equal(query('q=不存在&page=1').pages,1)
 const scoped=query('platform=youtube&status=public&page=1');assert.equal(scoped.total,0);assert.equal(scoped.counts.inbox,1);assert.equal(scoped.counts.success,1,'状态标签数量基于同一搜索范围，不把收件箱冒充公开')
 const searchResponse=await GET(new Request('http://fixture.invalid/api/publish?q='+encodeURIComponent('旅行')+'&platform=tiktok&page=1'))
 const searchJson=await searchResponse.json();assert.equal(searchJson.total,9,'API先补齐本站标题再检索');assert.equal(searchJson.tasks.length,9);assert.equal(searchJson.counts.inbox,3)
 const priorContents=contents
 tasks=Array.from({length:30},(_,i)=>make('page-'+i,{content_id:'draft-'+i,created_at:new Date(Date.UTC(2026,9,1+i)).toISOString()}))
 contents=tasks.map((t,i)=>({id:t.content_id,title:i===0?'很早的行程':'其他行程',source_language:'en'}))
 detailReads.length=0
 const firstPage=await(await GET(new Request('http://fixture.invalid/api/publish?page=1'))).json()
 assert.equal(firstPage.total,30);assert.equal(firstPage.tasks.length,24)
 assert.deepEqual(detailReads.flat().sort(),firstPage.tasks.map(t=>t.content_id).sort(),'只读取当前页的成品详情')
 detailReads.length=0
 const older=await(await GET(new Request('http://fixture.invalid/api/publish?page=1&q='+encodeURIComponent('很早的行程')))).json()
 assert.equal(older.tasks[0].id,'page-0');assert.deepEqual(detailReads,[['draft-0']])
 tasks=originalTasks;contents=priorContents
 assert.equal(history[0].id,'history-0','筛选不原地排序或修改原任务')
 // 删除后的结案独立于平台原始状态；回查不能重新制造待处理，也不能伪装公开。
 const closed=make('closed',{postiz_status:'published',published_url:'https://www.youtube.com/watch?v=deleted',closed_at:'2026-10-20T01:00:00Z',closed_reason:'用户确认保留删除结果并结案',postiz_sync_error:'旧核对错误'})
 assert.equal(publicationBucket(closed),'skipped');assert.equal(publicationResult(closed).tone,'muted')
 const closedHtml=renderToStaticMarkup(React.createElement(PublicationResult,{task:closed}))
 assert.match(closedHtml,/已结案/);assert(!closedHtml.includes('去处理'));assert(!closedHtml.includes('查看原帖'));assert(!closedHtml.includes('核对暂未完成'))
 const {mergePublicationRecords}=require(path.join(web,'lib/publication-records.ts'))
 const duplicateManual={...manual,id:'duplicate',published_url:'https://www.xiaohongshu.com/explore/note'}
 assert.equal(mergePublicationRecords([manual,duplicateManual],[]).filter(isPublicPublication).length,1,'人工原帖不同分享路径不重复计公开')
 assert.equal(mergePublicationRecords([originalTasks[1],{...originalTasks[1],id:'native-tiktok',postiz_post_id:'native-tiktok',postiz_status:'published',published_url:originalTasks[1].manual_published_url}],[]).filter(isPublicPublication).length,1,'手机补链与原生原帖不能重复计公开')
 const mergedClosed=mergePublicationRecords([closed],[{postiz_post_id:'closed',account_id:'a',state:'published',url:'https://www.youtube.com/watch?v=deleted',ever_successful:true,observed_at:'2026-10-21T00:00:00Z'}])
 assert.equal(publicationBucket(mergedClosed[0]),'skipped','平台刷新保留独立结案，不退回待处理或计公开')
 const closeId='00000000-0000-4000-8000-000000000001'
 const closeReq=(reason)=>PATCH(new Request('http://fixture.invalid/api/publish',{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:closeId,close_reason:reason})}))
 tasks=[make(closeId,{postiz_status:'submitting'})];assert.equal((await closeReq('提交未核实不能直接结案')).status,409)
 tasks=[make(closeId,{postiz_status:'queued'})];assert.equal((await closeReq('已经核对不再补发旧稿')).status,409)
 tasks=[make(closeId,{postiz_status:'failed'})];assert.equal((await closeReq('短原因')).status,400)
 const oldProvider=tasks[0].postiz_post_id;const saved=await closeReq('用户确认保留删除结果并结案');assert.equal(saved.status,200)
 assert(tasks[0].closed_at);assert.equal(tasks[0].postiz_post_id,oldProvider);assert.equal(tasks[0].postiz_status,'failed');assert.equal(tasks[0].status,'published','结案保留素材锁和原交付记录')
 assert.deepEqual(await list('attention'),[]);assert.deepEqual(await list('skipped'),[closeId]);assert.deepEqual(await list('public'),[]);assert.deepEqual(await list('success'),[])
 assert.equal((await closeReq('不能再次重复结案任务')).status,409)
 user=null;assert.equal((await closeReq('匿名不应修改结案记录')).status,401);user={tenantId:'tenant'};tasks=originalTasks
 console.log('发布成功通过：公开与确认收件箱统一成功筛选、补链接不重复计数、后续查询异常保留成功、排队/无编号/无公开链接不冒充成功、租户隔离与列表成功展示。')
}
main().catch(e=>{console.error(e);process.exitCode=1})
