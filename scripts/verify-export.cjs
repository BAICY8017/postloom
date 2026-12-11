// 下载失败必须整包失败；否则运营拿着缺图的 ZIP 会误以为生成管线已经完成。
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict'), Module = require('node:module')
const web = path.resolve(__dirname, '../apps/web'), ts = require(path.join(web, 'node_modules/typescript'))
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, f)
const tenant = 'export-test', contact = 'https://linktr.ee/example.brand'
let signedIn = true, failKey = '', failNetwork = false, mode = 'pages', empty = false, pageState = 'done', missingPage = false, gap = false, readError = false
let aigcAccount = false, downloads = []
const dataFor = table => ({
  content_item: { title: '验收', gen_mode: mode === 'video' ? 'video' : mode === 'pages' ? 'aigc' : 'template', aigc_page_count: 2, aigc_spec_id: 's', account_ids: ['a'], master_caption: '慢慢旅行', master_hashtags: ['京都'], source_language: 'zh-TW' },
  content_page: mode === 'pages' ? [{ page_no: 1, image_key: 'first', status: 'done' }, ...missingPage ? [] : [{ page_no: gap ? 3 : 2, image_key: 'second', status: pageState }]] : [],
  content_render: aigcAccount ? [{ image_keys: ['stale-image'], account_id: 'a', spec_id: 's', language: 'zh-TW', caption: '人工审核后的账号正文', hashtags: ['京都'], engine: 'aigc', status: 'draft' }]
    : mode === 'renders' ? [{ image_keys: empty ? [] : ['first', 'second'], account_id: 'a', spec_id: 's', caption: 'Travel slowly.', hashtags: ['Japan'], engine: 'image' }] : [],
  video_project: { output_key: 'first', cover_key: 'second' },
  platform_spec: [{ id: 's', label: 'Facebook', platform: 'facebook' }],
  social_account: [{ id: 'a', name: '旅行', spec_id: 's', language: aigcAccount ? 'zh-TW' : 'en' }],
})[table]
const admin = { from(table) {
  const filters = []
  const q = { select() { return q }, eq(k, v) { filters.push([k, v]); return q }, order() { return q }, maybeSingle() { return q },
    then(ok, bad) {
      if (table !== 'platform_spec') assert(filters.some(([k, v]) => k === 'tenant_id' && v === tenant), table)
      if (table === 'content_page') assert(!filters.some(([k]) => k === 'status'), '不得先过滤掉未完成页')
      return Promise.resolve({ data: dataFor(table), error: readError && table === 'content_page' ? { message: '模拟查询失败' } : null }).then(ok, bad)
    } }
  return q
} }
const original = Module._load
Module._load = function (r, parent, main) {
  if (r === '@/lib/supabase/server') return { createSupabaseAdmin: () => admin, getCurrentUser: async () => signedIn ? { tenantId: tenant, tenant: { brand_config: { contactLink: contact } } } : null }
  if (r === '@/lib/r2') return { loadR2Config: async () => ({}), presignDownload: async (_, key) => `https://export.invalid/${key}` }
  if (r.startsWith('@/')) return original.call(this, path.join(web, r.slice(2)), parent, main)
  return original.call(this, r, parent, main)
}
global.fetch = async url => {
  downloads.push(String(url))
  if (failNetwork) throw new Error('模拟离线')
  return new Response('fixture-bytes', { status: String(url).endsWith('/' + failKey) ? 503 : 200 })
}
async function run() {
  const { GET } = require(path.join(web, 'app/api/content/[id]/export/route.ts'))
  const JSZip = require(path.join(web, 'node_modules/jszip'))
  const request = () => GET(new Request('http://local/api/content/test/export'), { params: Promise.resolve({ id: 'test' }) })
  for (mode of ['pages', 'renders', 'video']) {
    failKey = ''; failNetwork = false
    const res = await request(); assert.equal(res.status, 200)
    const zip = await JSZip.loadAsync(await res.arrayBuffer())
    assert.equal(Object.keys(zip.files).filter(n => /\.(png|jpg|mp4)$/.test(n)).length, 2)
    failKey = 'second'; assert.equal((await request()).status, 502, `${mode} 缺一张必须失败`)
    failKey = ''; failNetwork = true; assert.equal((await request()).status, 502)
  }
  failNetwork = false; mode = 'renders'; empty = true; assert.equal((await request()).status, 502)
  mode = 'pages'; empty = false; failKey = ''
  for (pageState of ['draft', 'queued', 'running', 'compositing', 'failed']) assert.equal((await request()).status, 409, pageState)
  pageState = 'done'; missingPage = true; assert.equal((await request()).status, 409)
  missingPage = false; gap = true; assert.equal((await request()).status, 409)
  gap = false; readError = true; assert.equal((await request()).status, 500)
  readError = false; aigcAccount = true; downloads = []
  const latest = await request(); assert.equal(latest.status, 200)
  const latestZip = await JSZip.loadAsync(await latest.arrayBuffer())
  assert.equal(Object.keys(latestZip.files).filter(n => n.endsWith('.png')).length, 4)
  assert((await latestZip.file('旅行/正文.txt').async('string')).includes('人工审核后的账号正文'))
  assert(!downloads.some(url => url.endsWith('/stale-image')), '账号图包不可导出重排前的旧图')
  signedIn = false; assert.equal((await request()).status, 401)
  console.log('导出通过：完整 ZIP、失败/运行中/丢失/断序页拒绝、查询错误拒绝、缺失文件及网络异常整包失败、空成品与租户边界。')
}
run().catch(e => { console.error(e); process.exitCode = 1 })
