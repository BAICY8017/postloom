// 用替身模拟 Supabase；只在临时目录写入演示配置。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const ts = require(path.join(__dirname, '../apps/web/node_modules/typescript'))
const Module = require('node:module')
const web = path.resolve(__dirname, '../apps/web')
require.extensions['.ts'] = (module, file) => module._compile(ts.transpileModule(fs.readFileSync(file,'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }
}).outputText, file)
const original = Module._load
Module._load = function(id, parent, main) {
  if (id.startsWith('@/')) id = path.join(web, id.slice(2)) + '.ts'
  return original.call(this, id, parent, main)
}
const { POST } = require(path.join(web,'app/api/setup/database/route.ts'))
const data = { url: 'https://fixture.supabase.co', publicKey: 'sb_publishable_fixture', serverKey: 'sb_secret_fixture' }
const temporary = fs.mkdtempSync(path.join(os.tmpdir(),'setup-test-'))
const file = path.join(temporary,'.env.local')
process.chdir(temporary)
Object.assign(process.env, { NODE_ENV: 'development', APP_ENABLE_LOCAL_SETUP: 'true', DEFAULT_TENANT_SLUG: 'workspace' })
delete process.env.LOCAL_DATABASE_URL
delete process.env.NEXT_PUBLIC_SUPABASE_URL
let prepared = false, requests = 0
global.fetch = async input => {
  const u = new URL(input instanceof Request ? input.url : String(input))
  assert.equal(u.origin, data.url)
  requests++
  if (u.pathname === '/auth/v1/health') return Response.json({})
  if (u.pathname === '/rest/v1/tenant') {
    assert.equal(u.searchParams.get('slug'),'eq.workspace')
    return Response.json(prepared ? {id:'workspace-fixture'} : null)
  }
  assert.equal(u.pathname, '/rest/v1/membership')
  assert.equal(u.searchParams.get('tenant_id'),'eq.workspace-fixture')
  return Response.json([{id:'fixture-admin'}])
}
function request(payload = data, origin = 'http://127.0.0.1:3000') {
  return new Request('http://127.0.0.1:3000/api/setup/database', {method:'POST',
    headers:{'Content-Type':'application/json',host:'127.0.0.1:3000',origin},body:JSON.stringify(payload)})
}
async function main() {
  assert.equal((await POST(request(data,'https://outside.invalid'))).status,403)
  process.env.APP_ENABLE_LOCAL_SETUP='false'
  assert.equal((await POST(request())).status,403)
  process.env.APP_ENABLE_LOCAL_SETUP='true'
  assert.equal((await POST(request({...data,publicKey:data.serverKey}))).status,400)
  assert.equal(requests,0)
  assert.equal((await POST(request())).status,422)
  assert.equal(fs.existsSync(file),false)
  prepared = true
  const result = await POST(request())
  assert.equal(result.status,200)
  assert.deepEqual(await result.json(),{saved:true})
  assert.equal(fs.statSync(file).mode & 0o777,0o600)
  const original = fs.readFileSync(file,'utf8')
  assert(original.includes('NEXT_PUBLIC_SUPABASE_URL='+data.url))
  assert(original.includes('SUPABASE_SERVICE_ROLE_KEY='+data.serverKey))
  assert.equal((await POST(request())).status,409)
  assert.equal(fs.readFileSync(file,'utf8'),original)
  console.log('安装验证通过：回环与来源门槛、拒绝错误公钥、检查工作区管理员、私密文件、禁止覆盖。')
}
main().catch(e=>{console.error(e.name,e.message);process.exitCode=1}).finally(()=>fs.rmSync(temporary,{recursive:true,force:true}))
