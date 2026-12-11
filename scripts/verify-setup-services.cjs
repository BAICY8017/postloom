// 只验签名和请求契约；无网络，也不需要真实存储或频道凭证。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const web = path.resolve(__dirname, '../apps/web')
const ts = require(path.join(web, 'node_modules/typescript'))
const Module = require('node:module')
require.extensions['.ts'] = (mod, filename) => mod._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename)
let settings = {}
const original = Module._load
Module._load = function(id, parent, main) {
  if (id === './settings') return { getSettings: async tenantId => {
    assert.equal(tenantId, 'fixture-tenant')
    return settings
  }}
  return original.call(this, id, parent, main)
}
const { loadR2Config, presignDownload, presignUpload } = require(path.join(web, 'lib/r2.ts'))
const { listPostizIntegrations } = require(path.join(web, 'lib/postiz.ts'))
const tenant = 'fixture-tenant'
const key = 'tenant/fixture-tenant/material/a.png'
async function main() {
  await assert.rejects(() => loadR2Config(tenant), /素材存储尚未配置/)
  settings = { r2_account_id:'fixture', r2_access_key_id:'example', r2_secret_access_key:'fixture', r2_bucket_private:'objects' }
  let cfg = await loadR2Config(tenant)
  assert.equal(new URL(await presignDownload(cfg, key)).hostname, 'objects.fixture.r2.cloudflarestorage.com')
  settings = { ...settings, storage_provider:'s3', storage_region:'eu-central-1' }
  cfg = await loadR2Config(tenant)
  assert.equal(new URL(await presignDownload(cfg, key)).hostname, 'objects.s3.eu-central-1.amazonaws.com')
  settings = { ...settings, storage_provider:'local', storage_endpoint:'http://storage.invalid:9000' }
  cfg = await loadR2Config(tenant)
  assert.equal(new URL(await presignDownload(cfg, key)).pathname, '/objects/' + key)
  const upload = new URL(await presignUpload(cfg, key, 'image/png', 120, 8))
  assert.equal(upload.host, 'storage.invalid:9000')
  assert.equal(upload.searchParams.get('X-Amz-Expires'), '120')
  assert.match(upload.searchParams.get('X-Amz-SignedHeaders'), /content-length/)
  settings.storage_endpoint = 'http://storage.invalid/not-root'
  await assert.rejects(() => loadR2Config(tenant), /服务根地址/)
  settings = {postiz_api_url:'https://postiz.invalid/public/v1',postiz_api_key:'fixture-key'}
  global.fetch = async (path, init) => {
    assert.equal(path.href, 'https://postiz.invalid/public/v1/integrations')
    assert.equal(init.headers.Authorization, settings.postiz_api_key)
    assert.equal(init.redirect, 'error')
    return Response.json([{ id:'one' }, { id:'two', disabled:true }])
  }
  assert.deepEqual(await listPostizIntegrations(tenant), [{id:'one'}])
  global.fetch = async () => Response.json({ message:'incorrect fixture-key' }, { status:401 })
  await assert.rejects(() => listPostizIntegrations(tenant), error => error.status === 401 && !error.message.includes('fixture-key'))
  global.fetch = async () => Response.json({})
  await assert.rejects(() => listPostizIntegrations(tenant), /频道列表格式不正确/)
  console.log('对象存储兼容签名及 Postiz 频道连接通过。')
}
main().catch(e => {console.error(e);process.exitCode=1})
