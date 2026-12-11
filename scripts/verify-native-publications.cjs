// 执行真实原生读取器和合并器；模拟分页、授权失败和混合来源，不连接社媒。
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),Module=require('node:module')
const web=path.resolve(__dirname,'../apps/web'),ts=require(path.join(web,'node_modules/typescript'))
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f)
const {graph,tiktok,youtube,collect,youtubeAccess}=require('./native-posts-reader.cjs')
const {withNativePublications,nativeCoverage}=require(path.join(web,'lib/native-publications.ts'))
const {publicationBucket}=require(path.join(web,'lib/publish-delivery.ts'))
const {cleanPost}=require(path.join(web,'ops/native-sync.cjs'))
const now=new Date().toISOString(),item=(id,url)=>({id,url,text:'旅行',published_at:now,state:'published'})
let calls=[]
function mock(fn){calls=[];global.fetch=async(url,options)=>{calls.push({url:String(url),method:options.method,body:options.body});return fn(new URL(url),options)}}
async function main(){
 const channel={id:'ig',providerIdentifier:'instagram',internalId:'owner',token:'fixture',profile:'brand'}
 mock(u=>Response.json(u.searchParams.has('after')?{data:[{id:'m2',caption:'第二页',timestamp:now,permalink:'https://www.instagram.com/p/two/'}]}:{data:[{id:'m1',caption:'第一页',timestamp:now,permalink:'https://www.instagram.com/p/one/'}],paging:{next:'https://graph.facebook.com/v20.0/owner/media?after=next',cursors:{after:'next'}}}))
 assert.equal((await graph(channel)).posts.length,2);assert(calls.every(c=>c.method==='GET'),'图文读取器不能发布')
 mock(()=>Response.json({data:[],paging:{next:'https://evil.invalid/?access_token=fixture'}}));await assert.rejects(graph(channel),'不跟随跨域分页链接')
 mock((u,o)=>Response.json({data:{videos:[{id:o.body.includes('cursor')?'2':'1',title:'旅行',create_time:1234567890,share_url:'https://www.tiktok.com/@brand/video/'+(o.body.includes('cursor')?'2':'1')}],has_more:!o.body.includes('cursor'),cursor:10},error:{code:'ok'}}))
 assert.equal((await tiktok({...channel,providerIdentifier:'tiktok'})).posts.length,2);assert(calls.every(c=>new URL(c.url).pathname==='/v2/video/list/'),'只允许 TikTok 的读取式 POST')
 mock(u=>{if(u.pathname.endsWith('/channels'))return Response.json({items:[{id:'owner',contentDetails:{relatedPlaylists:{uploads:'uploads'}}}]});if(u.pathname.endsWith('/playlistItems'))return Response.json({items:[{contentDetails:{videoId:'one'}},{contentDetails:{videoId:'private'}}]});return Response.json({items:[{id:'one',snippet:{channelId:'owner',title:'公开视频',publishedAt:now},status:{privacyStatus:'public'}},{id:'private',snippet:{channelId:'owner',title:'私有视频',publishedAt:now},status:{privacyStatus:'private'}}]})})
 const yt=await youtube(channel);assert.equal(yt.posts.length,1);assert.equal(yt.posts[0].url,'https://www.youtube.com/watch?v=one')
 // 模拟短时访问凭据过期，不依赖人工打开统计页；所有凭据只存在测试进程内存。
 const random=()=>require('node:crypto').randomBytes(24).toString('hex')
 const oldEnv=[process.env.YOUTUBE_CLIENT_ID,process.env.YOUTUBE_CLIENT_SECRET]
 process.env.YOUTUBE_CLIENT_ID=random();process.env.YOUTUBE_CLIENT_SECRET=random()
 let credential={token:random(),refreshToken:random(),tokenExpiration:new Date(Date.now()-1000)},refreshWrites=[],race=false
 const refreshed=random(),raceToken=random()
 const authDb={integration:{async findFirst(q){assert.equal(q.where.organizationId,'org');assert.equal(q.where.id,'yt');assert.equal(q.where.providerIdentifier,'youtube');assert.equal(q.where.deletedAt,null);assert.equal(q.where.disabled,false);return race&&refreshWrites.length?{token:raceToken,tokenExpiration:new Date(Date.now()+3600000)}:credential},async updateMany(q){assert.equal(q.where.organizationId,'org');assert.equal(q.where.token,credential.token);assert.equal(q.where.refreshToken,credential.refreshToken);assert.equal(q.where.tokenExpiration,credential.tokenExpiration);assert.deepEqual(Object.keys(q.data).sort(),['token','tokenExpiration']);refreshWrites.push(q);return {count:race?0:1}}}}
 try{
  mock((u,o)=>{assert.equal(u.href,'https://oauth2.googleapis.com/token');assert.equal(o.method,'POST');assert.equal(o.redirect,'error');const body=new URLSearchParams(o.body);assert.equal(body.get('grant_type'),'refresh_token');assert.equal(body.get('refresh_token'),credential.refreshToken);assert.equal(body.has('scope'),false,'续期不扩权');return Response.json({access_token:refreshed,expires_in:3600,token_type:'Bearer'})})
  assert.equal((await youtubeAccess({id:'yt'},authDb,'org')).token,refreshed);assert.equal(refreshWrites.length,1)
  refreshWrites=[];race=true;assert.equal((await youtubeAccess({id:'yt'},authDb,'org')).token,raceToken,'并发重连采用新连接，不覆盖');race=false
  refreshWrites=[];mock(()=>Response.json({error:'invalid_grant'},{status:400}));await assert.rejects(youtubeAccess({id:'yt'},authDb,'org'),e=>e.status==='authorization');assert.equal(refreshWrites.length,0)
  mock(()=>Response.json({access_token:refreshed,expires_in:0,token_type:'Bearer'}));await assert.rejects(youtubeAccess({id:'yt'},authDb,'org'));assert.equal(refreshWrites.length,0)
  credential.tokenExpiration=new Date(Date.now()+3600000);mock(()=>{throw Error('未过期不可续期')});assert.equal((await youtubeAccess({id:'yt'},authDb,'org')).token,credential.token);assert.equal(calls.length,0)
  credential.tokenExpiration=new Date(0);credential.refreshToken='';await assert.rejects(youtubeAccess({id:'yt'},authDb,'org'),e=>e.status==='authorization');assert.equal(calls.length,0)
 }finally{for(const [i,key]of ['YOUTUBE_CLIENT_ID','YOUTUBE_CLIENT_SECRET'].entries())oldEnv[i]===undefined?delete process.env[key]:process.env[key]=oldEnv[i]}
 const db={integration:{async findMany(q){if(q.select.organizationId)return [{id:'ig',organizationId:'org'}];assert.equal(q.where.organizationId,'org','读取令牌必须限制组织');return [channel]}}}
 mock(()=>Response.json({error:{code:190}},{status:401}));const result=await collect({tenant_id:'tenant',started_at:now,channels:[{id:'ig',platform:'instagram'}]},db);assert.equal(result.channels[0].status,'authorization');assert(!JSON.stringify(result).includes('fixture'))
 const wrongDb={integration:{findMany:async()=>[{id:'ig',organizationId:'a'},{id:'other',organizationId:'b'}]}};await assert.rejects(collect({tenant_id:'tenant',started_at:now,channels:[{id:'ig',platform:'instagram'},{id:'other',platform:'instagram'}]},wrongDb))
 const base=[{id:'task',content_id:'content',account_id:'a',created_at:now,postiz_post_id:'source-id',postiz_status:'published',published_url:'https://instagram.com/p/one/?utm_source=app'},
 {id:'manual',content_id:'content',account_id:'a',created_at:now,status:'published',published_url:'https://instagram.com/reel/two/'},
 {id:'inbox',content_id:'content',account_id:'t',created_at:now,postiz_post_id:'delivery',postiz_status:'inbox'}]
 const snapshot={channels:[{id:'ig',platform:'instagram',name:'品牌',account_id:'a',status:'ok',synced_at:now,attempted_at:now,scope:'公开帖子',posts:[item('one','https://www.instagram.com/p/one/'),item('two','https://www.instagram.com/p/two/'),item('three','https://www.instagram.com/p/three/')]},{id:'tt',platform:'tiktok',name:'品牌',account_id:'t',status:'ok',synced_at:now,attempted_at:now,scope:'公开视频',posts:[item('video','https://www.tiktok.com/@brand/video/123')]}],attempted_at:now,requested_at:null}
 let rows=withNativePublications(base,snapshot);assert.equal(rows.length,5);assert.equal(rows.filter(t=>publicationBucket(t)==='public').length,4);assert.equal(rows.filter(t=>t.delivery_success).length,2,'原生公开视频不再与收件箱任务相加');assert.equal(rows.filter(t=>publicationBucket(t)==='manual').length,0,'原生链接核实后人工不重复算');assert.equal(withNativePublications(base,snapshot,false).length,3,'内容页不能凭文案关联原生帖子')
 assert.equal(rows.find(t=>t.id==='task').native_published_at,now,'透出平台真实发布时间');assert.equal(rows.find(t=>t.id==='task').postiz_post_id,'source-id','保留真实任务编号');assert(rows.find(t=>t.id==='manual').snapshot_only)
 assert.deepEqual(withNativePublications(base,snapshot).map(x=>x.id),rows.map(x=>x.id),'重复读取不增加记录')
 const missing=structuredClone(snapshot);missing.channels[0].posts[0].state='missing';assert.equal(publicationBucket(withNativePublications(base,missing).find(x=>x.id==='task')),'attention','原生列表消失不能继续算公开')
 const newer=[{...base[0],source_published_at:'2099-01-01T00:00:00Z',postiz_checked_at:'2099-01-01T00:00:00Z'}];assert.equal(publicationBucket(withNativePublications(newer,missing,false)[0]),'public','旧原生快照不能覆盖随后发布的新帖')
 const absent=[{...base[0],id:'old-deleted',source_published_at:'2020-01-01T00:00:00Z',published_url:'https://instagram.com/p/deleted/',postiz_checked_at:'2099-01-01T00:00:00Z'}];
 assert.equal(publicationBucket(withNativePublications(absent,snapshot,false)[0]),'attention','发布服务再次标已发不能让账号完整列表缺失的旧帖冒充公开');
 assert.equal(publicationBucket(withNativePublications([{...absent[0],source_published_at:'2099-01-01T00:00:00Z'}],snapshot,false)[0]),'public','旧账号列表不能否定随后发布的新帖');
 // 当晚补发沿用20:30排期，账号快照20:34、真实提交21:04，旧列表不能把新帖判为删除。
 const queuedLate={...base[0],published_url:'https://instagram.com/p/late-new/',created_at:'2026-10-24T12:03:16Z',scheduled_at:'2026-10-24T11:30:00Z',source_published_at:'2026-10-24T11:30:00Z',submitted_at:'2026-10-24T12:04:23Z',postiz_checked_at:'2026-10-24T12:05:00Z'};
 const beforeSubmit=structuredClone(snapshot);beforeSubmit.channels[0].synced_at='2026-10-24T11:34:00Z';
 assert.equal(publicationBucket(withNativePublications([queuedLate],beforeSubmit,false)[0]),'public','过期排期不能让发布前旧快照否定随后提交的新帖');
 const afterSubmit=structuredClone(beforeSubmit);afterSubmit.channels[0].synced_at='2026-10-24T12:10:00Z';
 assert.equal(publicationBucket(withNativePublications([queuedLate],afterSubmit,false)[0]),'attention','提交后的完整列表缺失仍须核对，不能永久保留假公开');
 assert.equal(publicationBucket(withNativePublications([{...queuedLate,scheduled_at:'2099-01-01T00:00:00Z'}],afterSubmit,false)[0]),'attention','未来计划也不是公开视频存在的证据');
 const limited=structuredClone(snapshot);limited.channels[0].status='limited';assert.equal(publicationBucket(withNativePublications(absent,limited,false)[0]),'public','部分列表不能判旧帖失联');
 limited.channels[0].status='authorization';limited.channels[0].complete=true;assert.equal(publicationBucket(withNativePublications(absent,limited,false)[0]),'attention','暂时失败仍保留上次完整核对结果');
 const restricted=structuredClone(snapshot);restricted.channels[0].status='credits';assert.equal(nativeCoverage(restricted).channels[0].message,'平台接口额度不足，等待恢复')
 assert.throws(()=>cleanPost(item('bad','javascript:alert(1)')));assert.throws(()=>cleanPost(item('bad','https://password@example.com/p')))
 // 真实容器桥接入口：保存失败来源时保留上次公开记录，且只能写专用快照。
 const ops=require(path.join(web,'ops/native-sync.cjs'));const oldArg=process.argv[2],oldIterator=process.stdin[Symbol.asyncIterator],oldLog=console.log;
 process.env.NEXT_PUBLIC_SUPABASE_URL='https://fixture.invalid';process.env.SUPABASE_SERVICE_ROLE_KEY='fixture';process.argv[2]='ingest';
 let saved,reads=[],batch={tenant_id:'tenant',started_at:now,channels:[{id:'ig',platform:'instagram',status:'error',posts:[]}]};
 const oldNative={channels:[{id:'ig',platform:'instagram',posts:[item('one','https://instagram.com/p/one/')],synced_at:now,status:'ok'}],attempted_at:now,requested_at:null};
 global.fetch=async(url,options)=>{const u=new URL(url),table=u.pathname.split('/').at(-1);if(!['tenant','platform_spec','save_native_publication_snapshot'].includes(table))assert.equal(u.searchParams.get('tenant_id'),'eq.tenant');if(options.method==='POST'){assert.equal(table,'save_native_publication_snapshot');saved=JSON.parse(options.body);return Response.json(true)}reads.push([table,u.searchParams.get('select')]);return Response.json(table==='tenant'?[{id:'tenant'}]:table==='native_publication_snapshot'?[oldNative]:table==='publication_snapshot'?[{channels:[{id:'ig',identifier:'instagram',name:'品牌',profile:'brand'}],posts:[]}]:table==='social_account'?[{id:'a',handle:'brand',spec_id:'s'}]:table==='platform_spec'?[{id:'s',platform:'instagram'}]:[])};
 process.stdin[Symbol.asyncIterator]=async function*(){yield JSON.stringify(batch)};console.log=()=>{};
 try{process.argv[2]='prepare';await ops.main();assert.deepEqual(reads,[['tenant','id'],['native_publication_snapshot','attempted_at,requested_at']],'未到同步时间只读取时间，不下载历史');reads=[];oldNative.requested_at=new Date(Date.now()+1000).toISOString();await ops.main();assert(reads.some(([table,fields])=>table==='publication_snapshot'&&fields==='channels'),'手动请求仍立即准备，仅取账号');process.argv[2]='ingest';await ops.main();assert.equal(saved.p_channels[0].posts.length,1);assert.equal(saved.p_channels[0].account_id,'a');assert.equal(saved.p_channels[0].synced_at,now);saved=null;batch.tenant_id='other';await assert.rejects(ops.main());assert.equal(saved,null);batch.tenant_id='tenant';batch.channels[0].status='ok';batch.channels[0].posts=[item('bad','https://youtube.com/watch?v=bad')];await assert.rejects(ops.main());assert.equal(saved,null)}finally{process.argv[2]=oldArg;process.stdin[Symbol.asyncIterator]=oldIterator;console.log=oldLog}
 console.log('原生帖子通过：账号分页、组织隔离、公开内容只读与既有授权续期、跨域分页拒绝、公开视频过滤、凭据不回传、原帖去重、人工合并、收件箱分账、历史失联与新旧顺序。')
}
main().catch(e=>{console.error(e);process.exitCode=1})
