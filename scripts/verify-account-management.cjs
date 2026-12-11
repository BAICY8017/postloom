// 内部交接资料不可混入品牌文案；验证输入边界、整批预检和租户隔离。
const fs=require('node:fs'),path=require('node:path'),Module=require('node:module'),assert=require('node:assert/strict')
const web=path.resolve(__dirname,'../apps/web'),ts=require(path.join(web,'node_modules/typescript'))
require.extensions['.ts']=(m,f)=>m._compile(ts.transpileModule(fs.readFileSync(f,'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022,esModuleInterop:true}}).outputText,f)
let user={tenantId:'tenant-a'},writes=[]
const original=Module._load
Module._load=function(request,parent,isMain){
 if(request==='@/lib/supabase/server')return {getCurrentUser:async()=>user,createSupabaseAdmin:()=>({from(table){const filters=[];let patch;const q={update(p){patch=p;return q},eq(k,v){filters.push([k,v]);return q},then(ok,bad){assert.equal(table,'social_account');assert(filters.some(([k,v])=>k==='tenant_id'&&v==='tenant-a'));writes.push({patch,filters});return Promise.resolve({error:null}).then(ok,bad)}};return q}})}
 if(request==='@/lib/refdata')return {}
 if(request==='@/lib/video/options')return {contactUrl:x=>x}
 if(request.startsWith('@/'))return original.call(this,path.join(web,request.slice(2)),parent,isMain)
 return original.call(this,request,parent,isMain)
}
async function main(){
 const {parseManagementInfo}=require(path.join(web,'lib/account-management.ts'))
 assert.deepEqual(parseManagementInfo({login_account:' operator@example.test ',management_url:'https://business.facebook.com/'}),{login_account:'operator@example.test',management_url:'https://business.facebook.com/'})
 for(const value of [null,[],{password:'fixture'},{login_steps:1},{notes:'x'.repeat(1001)},{management_url:'javascript:alert(1)'},{management_url:'https://name:fixture@example.test/'},{management_url:'https://business.facebook.com/invitation/?token=fixture'}])assert.throws(()=>parseManagementInfo(value))
 const {PATCH}=require(path.join(web,'app/api/accounts/route.ts'))
 const req=accounts=>new Request('http://localhost/api/accounts',{method:'PATCH',body:JSON.stringify({accounts})})
 user=null;assert.equal((await PATCH(req([]))).status,401);user={tenantId:'tenant-a'}
 assert.equal((await PATCH(req([{id:'a',management_info:{login_account:'operator@example.test'}},{id:'b',management_info:{password:'fixture'}}]))).status,400);assert.equal(writes.length,0)
 assert.equal((await PATCH(req([{id:'a',management_info:{login_account:'operator@example.test',permissions:'内容与消息'}}]))).status,200)
 assert.equal(writes.length,1);assert(!('brand' in writes[0].patch));assert.equal(writes[0].patch.management_info.permissions,'内容与消息')
 assert.equal((await PATCH(req([{id:'a',management_info:{}}]))).status,200);assert.deepEqual(writes[1].patch.management_info,{})
 console.log('账号管理说明：租户隔离、独立保存、清空、整批预检、凭证链接与非法字段拒绝通过。')
}
main().catch(e=>{console.error(e);process.exit(1)})
