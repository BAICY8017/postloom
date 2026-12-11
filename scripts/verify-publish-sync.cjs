// 真同步服务配内存替身，验证后台运行和页面展示共用的结果；禁止真实发帖。
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module'), assert = require('node:assert/strict')
const web = path.resolve(__dirname, '../apps/web'), ts = require(path.join(web, 'node_modules/typescript'))
require.extensions['.ts'] = (m,f) => m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'), {compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f)
let rows, posts, writes, listCalls, offline, race, signedIn, dueFilter
const task = (id) => ({id,content_id:'content',created_at:'2026-10-15T00:00:00Z',scheduled_at:null,postiz_post_id:`p-${id}`,postiz_checked_at:null})
function reset() { rows=[task('a'),task('b')]; posts=[]; writes=[]; listCalls=0; offline=false; race=false; signedIn=true; dueFilter='' }
const admin = {from(table) {
  assert.equal(table,'publish_task')
  let patch, filters=[], single=false
  const q={select(){return q},eq(k,v){filters.push([k,v]);return q},is(k,v){filters.push([k,v]);return q},not(){return q},or(v){dueFilter=v;return q},order(){return q},limit(){return q},
    update(v){patch=v;return q},maybeSingle(){single=true;return q},then(ok,bad){
      assert(filters.some(([k,v])=>k==='tenant_id'&&v==='tenant'))
      if (patch) {
        assert(filters.some(([k])=>k==='postiz_post_id'));assert(filters.some(([k])=>k==='postiz_checked_at'))
        if (!race) writes.push({id:filters.find(([k])=>k==='id')[1],patch})
      }
      return Promise.resolve({data:patch ? race?null:{id:'saved'} : single?rows[0]:rows,error:null}).then(ok,bad)
    }}
  return q
}}
const original=Module._load
Module._load=function(r,p,m){
 if(r==='@/lib/native-publication-snapshot'||r==='./native-publication-snapshot')return {readNativePublicationSnapshot:async()=>({channels:[],attempted_at:null,requested_at:null}),requestNativePublicationSync:async()=>{}}
  if(r==='@/lib/publication-snapshot')return {syncPublicationSnapshot:async()=>({posts:[]})};if(r==='@/lib/supabase/server')return {createSupabaseAdmin:()=>admin,getCurrentUser:async()=>signedIn?{tenantId:'tenant'}:null}
  if(r==='@/lib/publish-status')return {refreshContentPublishStatus:async()=>{}}
  if(r==='@/lib/postiz')return {PostizError:class extends Error{constructor(message,status){super(message);this.status=status}},listPostizPosts:async(t)=>{assert.equal(t,'tenant');listCalls++;if(offline)throw Error('secret=DO_NOT_LOG');return posts},listPostizNotifications:async()=>[]}
  if(r.startsWith('@/'))return original.call(this,path.join(web,r.slice(2)),p,m)
  return original.call(this,r,p,m)
}
global.fetch=()=>{throw Error('禁止联网')}
async function main(){
  reset()
  const {syncPostizTasks,syncDuePostizTasks,postizResult}=require(path.join(web,'lib/postiz-sync.ts'))
  const {publicationResult}=require(path.join(web,'lib/publish-delivery.ts'))
  const bulk=require(path.join(web,'app/api/publish/sync/route.ts'))
  posts=[{id:'p-a',state:'PUBLISHED',releaseURL:'https://www.instagram.com/p/a/'},{id:'p-b',state:'ERROR',error:'token expired'}]
  await syncDuePostizTasks('tenant')
  assert.equal(listCalls,1,'一批任务不能逐条读取远端列表')
  assert(dueFilter.includes('queued,scheduled'));assert(dueFilter.includes('postiz_checked_at.is.null'))
  assert.equal(writes[0].patch.postiz_status,'published');assert.equal(writes[0].patch.published_at,null,'核对时间不能冒充公开时间')
  assert.equal(writes[1].patch.postiz_status,'failed');assert.equal(writes[1].patch.status,'published','保留已交付事实')
  const now=new Date().toISOString()
  assert.equal(postizResult({...task('a'),published_at:'2026-10-15T01:00:00Z'},posts[0],[],now).published_at,'2026-10-15T01:00:00Z')
  for (const url of ['javascript:alert(1)','http://example.com','https://user:pass@example.com']) assert(postizResult(task('a'),{state:'PUBLISHED',releaseURL:url},[],now).postiz_sync_error)
  assert.equal(postizResult(task('a'),{state:'PUBLISHED',releaseURL:'https://tiktok.com/messages'},[],now).postiz_status,'inbox')
  assert.equal(postizResult({...task('a'),scheduled_at:'2099-01-01T00:00:00Z'},{state:'QUEUE'},[],now).postiz_status,'scheduled')
  for (const post of [undefined,{state:'NEW_UNKNOWN'},{state:'PUBLISHED'}]) {
    const patch=postizResult(task('a'),post,[],now)
    assert(patch.postiz_sync_error);assert.equal(patch.postiz_status,undefined)
  }
  assert.equal(publicationResult({postiz_post_id:'a',postiz_status:'failed',status:'published'}).label,'平台发布失败')
  assert.equal(publicationResult({postiz_post_id:'a',postiz_status:'inbox'}).label,'发布成功 · 已送达收件箱')
  assert.equal(publicationResult({status:'published'}).label,'人工标记已发')
  reset();offline=true
  await assert.rejects(syncPostizTasks('tenant',rows),/保留上次结果/)
  assert.equal(writes.length,2);assert(writes.every(w=>w.patch.postiz_sync_error&&!('postiz_status'in w.patch)&&!('published_url'in w.patch)))
  reset();race=true;posts=[{id:'p-a',state:'QUEUE'}]
  await assert.rejects(syncPostizTasks('tenant',[rows[0]]),/任务已变化/);assert.equal(writes.length,0)
  reset();signedIn=false;assert.equal((await bulk.POST()).status,401);assert.equal(listCalls,0)
  reset();assert.equal((await bulk.POST()).status,200)
  console.log('后台批次同步通过：显式租户、远端请求合并、并发旧结果拒绝、断网保留、未知状态不猜测、草稿/排期/收件匣/公开分离及匿名拒绝。')
}
main().catch(e=>{console.error(e);process.exitCode=1})
