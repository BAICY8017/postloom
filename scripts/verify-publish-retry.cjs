// 用假 Postiz / 数据库检查恢复路径，禁止产生真实发布请求。
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict')
const web=path.resolve(__dirname,'../apps/web'),ts=require(path.join(web,'node_modules/typescript'))
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f)
let post,updates=[],writes=0,failList=false,race=false
const task={id:'task',content_id:'content',account_id:'account',status:'failed',postiz_status:'failed',postiz_post_id:'post',created_at:'2026-09-25T03:46:00Z'}
const admin={from(table){let value=null,filters=[];const q={select(){return q},eq(k,v){filters.push([k,v]);return q},is(){return q},update(v){value=v;return q},maybeSingle:async()=>{
  assert(filters.some(([k,v])=>k==='tenant_id'&&v==='tenant'))
  if(value){assert(filters.some(([k,v])=>k==='postiz_post_id'&&v==='post'));if(race)return {data:null};updates.push(value);writes++;return {data:{id:'task'}}}return {data:task}
},then(resolve){assert(filters.some(([k,v])=>k==='tenant_id'&&v==='tenant'));updates.push(value);writes++;return Promise.resolve({error:null}).then(resolve)}};return q}}
const original=Module._load
class PostizError extends Error { constructor(message,status=502){super(message);this.status=status} }
Module._load=function(req,parent,isMain){
  if(req==='@/lib/supabase/server')return {getCurrentUser:async()=>({tenantId:'tenant'}),createSupabaseAdmin:()=>admin,writeAudit:async()=>{}}
  if(req==='@/lib/postiz')return {listPostizPosts:async()=>{if(failList)throw Error('unavailable');return post?[post]:[]},listPostizNotifications:async()=>[],PostizError,createPostizPost:()=>{throw Error('不得发帖')}}
  if(req==='@/lib/r2'||req==='@/lib/publish-video')return {}
  if(req==='@/lib/publish-status')return {refreshContentPublishStatus:async()=>{}}
  if(req.startsWith('@/'))return original.call(this,path.join(web,req.slice(2)),parent,isMain)
  return original.call(this,req,parent,isMain)
}
const {POST,PATCH}=require(path.join(web,'app/api/publish/postiz/route.ts'))
const {isTikTokInboxUrl,deliveryLabel}=require(path.join(web,'lib/publish-delivery.ts'))
const request=()=>new Request('http://localhost/api/publish/postiz',{method:'POST',body:JSON.stringify({task_id:'task'})})
async function main(){
  assert(isTikTokInboxUrl('https://www.tiktok.com/messages?lang=en'))
  for(const url of ['https://evil.test/messages','https://tiktok.com.evil.test/messages','https://www.tiktok.com/@test/video/123','http://tiktok.com/messages'])assert(!isTikTokInboxUrl(url))
  assert(deliveryLabel('inbox',true).includes('收件匣'))
  assert(deliveryLabel('failed',true).startsWith('成功'))
  task.closed_at='2026-10-20T05:00:00Z';post={id:'post',state:'ERROR'};assert.equal((await POST(request())).status,409);assert.equal(writes,0,'已结案任务不可释放编号或重发');delete task.closed_at
  for(const state of ['PUBLISHED','QUEUE','DRAFT']){
    post={id:'post',state,releaseURL:state==='PUBLISHED'?'https://www.instagram.com/reel/test/':null}
    assert.equal((await POST(request())).status,409);assert.equal(writes,0)
  }
  post=null;assert.equal((await POST(request())).status,409);assert.equal(writes,0)
  failList=true;assert.equal((await POST(request())).status,503);assert.equal(writes,0);failList=false
  post={id:'post',state:'PUBLISHED',releaseURL:'https://www.instagram.com/reel/test/'}
  assert.equal((await PATCH(request())).status,200);assert.equal(updates.at(-1).status,'published');assert.equal(updates.at(-1).error,null)
  post={id:'post',state:'QUEUE'}
  assert.equal((await PATCH(request())).status,200);assert.equal(updates.at(-1).status,'published');assert.equal(updates.at(-1).error,null)
  post={id:'post',state:'PUBLISHED',releaseURL:'https://www.tiktok.com/messages?lang=en'}
  const inbox=await (await PATCH(request())).json();assert.equal(inbox.published,false);assert.equal(inbox.inbox,true);assert.equal(inbox.success,true);assert.match(inbox.message,/发布成功/)
  assert.equal(updates.at(-1).postiz_status,'inbox');assert.equal(updates.at(-1).published_url,null);assert.equal(updates.at(-1).published_at,null)
  post=null;assert.equal((await PATCH(request())).status,409);assert(updates.at(-1).postiz_sync_error);assert.equal(updates.at(-1).postiz_status,undefined)
  post={id:'post',state:'DRAFT'};assert.equal((await PATCH(request())).status,200);assert.equal(updates.at(-1).postiz_status,'draft')
  post={id:'post',state:'ERROR',error:'Please re-authenticate your YouTube account'}
  assert.equal((await PATCH(request())).status,200);assert(updates.at(-1).error.includes('YouTube'));assert.equal(updates.at(-1).status,'published');assert.equal(updates.at(-1).postiz_status,'failed')
  race=true;const saved=writes
  for(const state of ['ERROR','QUEUE','PUBLISHED']){post={id:'post',state,releaseURL:'https://www.instagram.com/reel/test/'};assert.equal((await PATCH(request())).status,409);assert.equal(writes,saved)}
  console.log('外部已发布/排队/草稿/失联均不重发，成功清除旧错误，查询租户边界与失败提示通过。')
}
main().catch(e=>{console.error(e);process.exitCode=1})
