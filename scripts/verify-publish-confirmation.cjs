// 人工确认不得冒充平台公开；执行实际路由验证租户、链接、并发条件和撤销边界。
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict')
const web=path.resolve(__dirname,'../apps/web'),ts=require(path.join(web,'node_modules/typescript'))
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f)
const id='12345678-1234-1234-1234-123456789abc'
let user={tenantId:'tenant',id:'actor',email:'operator@example.test'},platform='tiktok',task={account_id:'account',postiz_post_id:'remote',postiz_status:'inbox',manual_confirmed_at:null},fail=false,conflict=false,writes=[],audits=[]
const admin={from(table){let filters=[],patch=null;const q={select(){return q},eq(k,v){filters.push([k,v]);return q},is(k,v){filters.push([k,v]);return q},in(k,v){filters.push([k,v]);return q},neq(k,v){filters.push([k,'neq',v]);return q},not(k,op,v){filters.push([k,op,v]);return q},update(p){patch=p;return q},async maybeSingle(){
 if(table!=='platform_spec')assert(filters.some(([k,v])=>k==='tenant_id'&&v==='tenant'),'每条业务读取/写入必须限制租户')
 if(patch){writes.push({patch,filters});assert(!('postiz_status'in patch));if('manual_confirmed_at'in patch){assert(!('published_url'in patch));assert(!('status'in patch));assert(!('published_at'in patch))}return {data:conflict?null:{id},error:fail?{}:null}}
 return {data:table==='publish_task'?task:table==='social_account'?{spec_id:'spec'}:{platform},error:fail?{}:null}
 }};return q}}
const original=Module._load
Module._load=function(r,p,m){if(r==='@/lib/supabase/server')return{getCurrentUser:async()=>user,createSupabaseAdmin:()=>admin,writeAudit:async(v)=>{audits.push(v)}};if(r.startsWith('@/'))return original.call(this,path.join(web,r.slice(2)),p,m);return original.call(this,r,p,m)}
const request=(body)=>new Request('https://fixture.test/api/publish/confirm',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)})
async function main(){
 const {POST,DELETE}=require(path.join(web,'app/api/publish/confirm/route.ts')),{tikTokPublicUrl,xPublicUrl,youtubePublicUrl}=require(path.join(web,'lib/publish-confirmation.ts')),{publicationResult}=require(path.join(web,'lib/publish-delivery.ts')),{taskBucket}=require(path.join(web,'lib/dashboard.ts'))
 const url='https://www.tiktok.com/@brand/video/1234567890'
 for(const value of ['https://www.tiktok.com/messages','http://www.tiktok.com/@brand/video/123','https://www.tiktok.com.evil.test/@brand/video/123','https://evil.test/@brand/video/123','https://vm.tiktok.com/abc/','https://user:pass@tiktok.com/@brand/video/123','https://tiktok.com:999/@brand/video/123','javascript:alert(1)',null])assert.equal(tikTokPublicUrl(value),null)
 assert.equal(tikTokPublicUrl(url+'?share=1'),url)
 const body={task_id:id,url}
 user=null;assert.equal((await POST(request(body))).status,401);assert.equal((await DELETE(new Request('https://fixture.test?task_id='+id))).status,401)
 user={tenantId:'tenant',id:'actor',email:'operator@example.test'}
 assert.equal((await POST(request({...body,url:'https://www.tiktok.com/messages'}))).status,400);assert.equal(writes.length,0)
 platform='youtube';assert.equal((await POST(request(body))).status,409);platform='tiktok'
 task.postiz_status='failed';assert.equal((await POST(request(body))).status,409);task.postiz_status='inbox'
 fail=true;assert.equal((await POST(request(body))).status,503);fail=false
 assert.equal((await POST(request(body))).status,200);const saved=writes.at(-1)
 assert.equal(saved.patch.manual_published_url,url);assert.equal(saved.patch.manual_confirmed_by,'actor');assert.equal(saved.patch.manual_confirmed_username,'operator');assert(saved.filters.some(([k,v])=>k==='postiz_status'&&v==='inbox'));assert(saved.filters.some(([k,v])=>k==='manual_confirmed_at'&&v===null))
 const confirmed={...task,...saved.patch};assert.equal(publicationResult(confirmed).label,'人工确认已公开');assert.equal(taskBucket(confirmed),'inbox','人工补链接不改变收件箱成功归类');assert.equal(taskBucket({...confirmed,postiz_status:'failed'}),'attention');assert.equal(taskBucket(task),'inbox')
 conflict=true;assert.equal((await POST(request(body))).status,409);conflict=false
 assert.equal((await DELETE(new Request('https://fixture.test?task_id='+id))).status,200)
 assert.equal(writes.at(-1).patch.manual_confirmed_at,null);assert.equal(writes.at(-1).patch.manual_published_url,null)
 const xurl='https://x.com/examplebrand/status/1234567890123456789'
 for(const v of ['https://x.com/examplebrand','http://x.com/a/status/123','https://x.com.evil.test/a/status/123','https://user:pass@x.com/a/status/123','https://x.com:4433/a/status/123','https://t.co/abc',url])assert.equal(xPublicUrl(v),null)
 assert.equal(xPublicUrl(xurl+'?s=20'),xurl)
 assert.equal(xPublicUrl(xurl.replace('x.com','twitter.com')),xurl)
 const browserBody={task_id:id,url:xurl,source:'browser'}
 assert.equal((await POST(request({...browserBody,source:'invented'}))).status,400)
 assert.equal((await POST(request(browserBody))).status,409,'TikTok 不能登记成 X 浏览器发布')
 platform='x';task.postiz_status='queued';assert.equal((await POST(request(browserBody))).status,409)
 task.postiz_status='failed';task.closed_at='2026-10-21T00:00:00Z';assert.equal((await POST(request(browserBody))).status,409);task.closed_at=null
 assert.equal((await POST(request(browserBody))).status,200)
 const browserSaved=writes.at(-1);assert.equal(browserSaved.patch.manual_published_url,xurl)
 assert.equal(audits.at(-1).action,'confirm_browser_publish');assert.equal(audits.at(-1).after.source,'browser')
 assert(browserSaved.filters.some(([k,v])=>k==='postiz_status'&&v==='failed'))
 const browserConfirmed={...task,...browserSaved.patch}
 assert.equal(publicationResult(browserConfirmed).label,'人工确认已公开');assert.equal(taskBucket(browserConfirmed),'manual')
 assert.equal(taskBucket({...browserConfirmed,manual_published_url:url}),'attention','TikTok 失败不能被 X 登记规则误算成功')
 const {mergePublicationRecords}=require(path.join(web,'lib/publication-records.ts'))
 assert.equal(mergePublicationRecords([{...browserConfirmed,id:'browser',created_at:'2026-10-21',account_id:'account'}, {id:'manual',status:'published',published_url:xurl,created_at:'2026-10-21',account_id:'account'}],[]).length,1,'相同原帖不重复计数')
 assert.equal((await DELETE(new Request('https://fixture.test?task_id='+id))).status,200)
 platform='youtube';task.postiz_status='failed';task.closed_at=null
 const yurl='https://www.youtube.com/shorts/AAAAAAAAAAA'
 assert.equal(youtubePublicUrl(yurl),'https://www.youtube.com/watch?v=AAAAAAAAAAA')
 for(const bad of ['https://youtube.com.evil.test/shorts/AAAAAAAAAAA','https://user:pass@youtube.com/shorts/AAAAAAAAAAA','https://youtube.com:444/shorts/AAAAAAAAAAA','https://youtube.com/shorts/no']) assert.equal(youtubePublicUrl(bad),null)
 const ybody={task_id:id,url:yurl,source:'youtube_studio'}
 task.postiz_status='queued';assert.equal((await POST(request(ybody))).status,409)
 task.postiz_status='failed';assert.equal((await POST(request(ybody))).status,200)
 const ys=writes.at(-1);assert.equal(ys.patch.manual_published_url,'https://www.youtube.com/watch?v=AAAAAAAAAAA')
 assert.equal(audits.at(-1).action,'confirm_youtube_studio_publish')
 assert.equal(taskBucket({...task,...ys.patch}),'manual')
 platform='x';assert.equal((await POST(request(ybody))).status,409)
 platform='tiktok';task.postiz_status='inbox'
 const {PATCH}=require(path.join(web,'app/api/publish/route.ts'))
 const before=writes.length
 assert.equal((await PATCH(request({id,status:'published'}))).status,400)
 assert.equal((await PATCH(request({id,status:'invented'}))).status,400)
 assert.equal((await PATCH(request({id,status:'published',published_url:'javascript:alert(1)'}))).status,400)
 assert.equal(writes.length,before)
 assert.equal((await PATCH(request({id,status:'published',published_url:'https://www.xiaohongshu.com/explore/fixture'}))).status,200)
 const manual=writes.at(-1);assert.equal(manual.patch.status,'published');assert.equal(manual.patch.published_url,'https://www.xiaohongshu.com/explore/fixture');assert(manual.filters.some(([k,v])=>k==='postiz_post_id'&&v===null));assert(manual.filters.some(([k,v])=>k==='postiz_status'&&v===null))
 console.log('手机发布人工确认通过：完整视频链接、匿名拒绝、租户/平台/收件匣边界、失败与并发拒绝、独立保存确认人、看板分账及撤销不改原始平台结果。')
}
main().catch(e=>{console.error(e);process.exitCode=1})
