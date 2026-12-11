// 统计读取配本地替身；不请求真实平台，不创建或回复帖子。
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict')
const web=path.resolve(__dirname,'../apps/web'),ts=require(path.join(web,'node_modules/typescript'))
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f)
let user={tenantId:'tenant'},calls=[],broken=false,channelHandle='brand',state='published',closed=false,bound=true
const admin={from(table){let filters=[],nulls=[],single=false
 const q={select(){return q},eq(k,v){filters.push([k,v]);return q},in(){return q},is(k,v){nulls.push([k,v]);return q},not(){return q},order(){return q},limit(){return q},maybeSingle(){single=true;return q},then(ok,bad){
  const scope=filters.find(([k])=>k==='tenant_id')?.[1]
  if(table!=='platform_spec')assert.equal(scope,user.tenantId,'每条查询须限制当前租户')
  let rows=table==='social_account'?[{id:'a',name:'账号',handle:'brand',spec_id:'s'}]:table==='platform_spec'?[{id:'s',platform:'instagram'}]:table==='publish_task'?[{id:'task',account_id:'a',content_id:'c',postiz_post_id:'external-post',postiz_status:state,closed_at:closed?'2026-10-20T05:00:00Z':null}]:[{id:'c',title:'京都'}]
  rows=rows.filter(r=>nulls.every(([k,v])=>(r[k]??null)===v))
  const id=filters.find(([k])=>k==='id')?.[1]
  if(id)rows=rows.filter(r=>r.id===id)
  return Promise.resolve({data:single?rows[0]||null:rows,error:null}).then(ok,bad)
 }};return q
}}
class PostizError extends Error {constructor(message,status){super(message);this.status=status}}
const original=Module._load
Module._load=function(r,p,m){
 if(r==='@/lib/supabase/server')return {createSupabaseAdmin:()=>admin,getCurrentUser:async()=>user}
 if(r==='@/lib/postiz')return {PostizError,normalizePostizHandle:v=>String(v||'').replace(/^@/,'').toLowerCase(),listPostizIntegrations:async()=>[{id:'integration',identifier:'instagram',profile:channelHandle}],listPostizPosts:async()=>bound?[{id:'external-post',integration:{id:'integration'}}]:[],readPostizAnalytics:async(tenant,id,days,scope)=>{calls.push({tenant,id,days,scope});if(broken)throw Error('secret=NEVER_RETURN');return [{label:'Likes',data:[{date:'2026-10-15',total:'0'}]}]}}
 if(r.startsWith('@/'))return original.call(this,path.join(web,r.slice(2)),p,m)
 return original.call(this,r,p,m)
}
global.fetch=()=>{throw Error('禁止联网')}
async function main(){
 const {normalizeMetrics}=require(path.join(web,'lib/analytics.ts')), {invalidateAll}=require(path.join(web,'lib/cache.ts'))
 const {GET}=require(path.join(web,'app/api/analytics/route.ts'))
 const req=q=>new Request(`http://fixture.invalid/api/analytics${q||''}`)
 const m=normalizeMetrics([{label:'Likes',data:[{date:'2026-10-15',total:0},{date:'2026-10-13',total:'4'},{date:'2026-10-14',total:null},{date:'2026-10-12',total:''},{date:'not-a-date',total:5}]},{label:'Followers',data:[{date:'2026-10-13',total:'100'},{date:'2026-10-15',total:'102'}]}])
 assert.equal(m[0].label,'点赞数');assert.deepEqual(m[0].points.map(p=>p.value),[4,0]);assert.equal(m[1].points.at(-1).value,102)
 assert.deepEqual(normalizeMetrics([{label:'Likes',data:[{date:'2026-10-15',total:null}]}]),[])
 const context=platform=>({platform,scope:'account',days:7,now:new Date('2026-10-18T09:00:00Z')})
 const series=(label,rows)=>[{label,percentageChange:5,data:rows.map(([date,total])=>({date,total}))}]
 const views=normalizeMetrics(series('Views',[['2026-10-10',900],['2026-10-15',105],['2026-10-16',160],['2026-10-17',321],['2026-10-18',0],['2026-10-19',999]]),context('threads'))[0]
 assert.equal(views.summary.value,586,'不能用最后一天的零替代区间浏览量');assert.equal(views.change,null,'上游写死的 5% 不是真实环比')
 assert.equal(views.points.length,4,'不把边界之外或未来周期计入所选范围')
 const duplicate=normalizeMetrics(series('Views',[['2026-10-17',321],['2026-10-17',321],['2026-10-18',0]]),context('threads'))[0]
 assert.equal(duplicate.summary.value,321,'重复日期不可重复累加')
 const fb=normalizeMetrics([...series('Media views',[['2026-10-14',8],['2026-10-15',9],['2026-10-16',20],['2026-10-17',64],['2026-10-18',34],['2026-10-19',0]]),...series('Page followers',[['2026-10-17',2],['2026-10-18',3]]),...series('Page Impressions',[['2026-10-17',3],['2026-10-18',1],['2026-10-19',0]])],context('facebook'))
 assert.equal(fb[0].summary.value,135);assert.equal(fb[1].label,'新增关注');assert.equal(fb[1].summary.value,5)
 assert.equal(fb[2].label,'媒体触达人数');assert.equal(fb[2].summary.value,1,'每日去重人数不能相加成区间去重人数')
 assert.equal(normalizeMetrics(series('Followers',[['2026-10-17',100],['2026-10-18',102]]),context('tiktok'))[0].summary.value,102)
 assert.match(normalizeMetrics(series('Views',[['2026-10-18',496]]),context('tiktok'))[0].summary.label,/20/)
 assert.equal(normalizeMetrics(series('Likes',[['2026-10-18',2]]),context('threads'))[0].summary.value,2)
 assert.match(normalizeMetrics(series('Likes',[['2026-10-18',2]]),context('instagram'))[0].summary.label,/7 天合计/)
 const post=normalizeMetrics(series('Views',[['2026-10-17',10],['2026-10-18',12]]),{...context('threads'),scope:'post'})[0]
 assert.equal(post.summary.value,12);assert.match(post.summary.label,/该帖累计/)
 assert.match(normalizeMetrics(series('Views',[['2026-10-18',12]]),{...context('unknown'),scope:'post'})[0].summary.label,/口径未确认/,'未核实的平台不能猜累计口径')
 assert.equal(normalizeMetrics(series('Custom',[['2026-10-17',10],['2026-10-18',12]]),context('unknown'))[0].summary.value,12)
 assert.deepEqual(normalizeMetrics(series('Views',[['2026-10-19',0]]),context('threads')),[],'未到的统计周期不能伪装当前零值')
 user=null;assert.equal((await GET(req())).status,401);user={tenantId:'tenant'}
 assert.equal((await GET(req('?days=1000'))).status,400)
 assert.equal((await GET(req('?account_id=foreign'))).status,404)
 assert.equal((await GET(req('?task_id=external-post'))).status,404)
 let r=await GET(req());assert.equal(r.status,200);let j=await r.json();assert.equal(j.result.state,'ok');assert.equal(j.result.metrics[0].points[0].value,0)
 await GET(req());assert.equal(calls.length,1,'相同租户账号范围缓存合并')
 await GET(req('?days=30'));assert.equal(calls.length,2)
 r=await GET(req('?task_id=task'));assert.equal(r.status,200);assert.equal(calls.at(-1).scope,'post');assert.equal(calls.at(-1).id,'external-post')
 const closedBefore=calls.length;closed=true;r=await GET(req('?task_id=task'));assert.equal((await r.json()).result.state,'empty');assert.equal(calls.length,closedBefore,'已结案任务不再请求单帖统计');r=await GET(req());assert.equal((await r.json()).tasks.length,0,'最近已公开列表不应混入已结案旧稿');closed=false
 const before=calls.length;state='inbox';r=await GET(req('?task_id=task'));assert.equal((await r.json()).result.state,'empty');assert.equal(calls.length,before);state='published'
 user={tenantId:'another'};await GET(req());assert.equal(calls.at(-1).tenant,'another');assert.equal(calls.length,before+1)
 invalidateAll();channelHandle='different';r=await GET(req());assert.equal((await r.json()).result.state,'unavailable');assert.equal(calls.length,before+1,'不能把其他账号的数据套给当前账号')
 invalidateAll();channelHandle='';r=await GET(req());assert.equal((await r.json()).result.state,'ok','频道缺少主页编号时必须由已提交任务证明归属')
 invalidateAll();bound=false;r=await GET(req());assert.equal((await r.json()).result.state,'unavailable','没有发布记录证明就不能猜账号归属');bound=true
 invalidateAll();channelHandle='brand';broken=true;r=await GET(req());j=await r.json();assert.equal(j.result.state,'unavailable');assert(!JSON.stringify(j).includes('NEVER_RETURN'))
 broken=false;invalidateAll();await GET(req());const oldCalls=calls.length
 await GET(req());assert.equal(calls.length,oldCalls)
 await GET(req('?refresh=1'));assert.equal(calls.length,oldCalls+1,'手动刷新必须重新向发布服务读取')
 await GET(req());assert.equal(calls.length,oldCalls+1,'新结果继续按范围缓存')
 console.log('运营数据通过：日浏览量合计、去重人数不相加、粉丝与近期视频范围、单篇累计、重复/未来/缺失记录、移除虚假环比、租户归属、手动刷新跳过本站缓存及错误脱敏。')
}
main().catch(e=>{console.error(e);process.exitCode=1})
