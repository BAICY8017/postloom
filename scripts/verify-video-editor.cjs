// 全部依赖替身：不请求模型、不写生产库、不上传或发布视频。
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module'), assert = require('node:assert/strict')
const web = path.resolve(__dirname, '../apps/web'), ts = require(path.join(web, 'node_modules/typescript'))
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, f)
const rows = new Map(); let tenant = 'tenant-a', uid = 'user-a', locked = false, running = false, aiCalls = 0, failAI = false, failRead = false, resolveCalls = 0, lastAI = null
const admin = { from(table) { let filters = [], write = null; const q = {
  select() { return q }, eq(k, v) { filters.push([k, v]); return q },
  upsert(data, options) { assert.equal(options.onConflict, 'tenant_id,key'); assert.equal(data.tenant_id, tenant); write = data; return q },
  async maybeSingle() {
    assert(filters.some(([k, v]) => k === 'tenant_id' && v === tenant))
    if (table === 'video_project') return { data: { id: 'project', status: running ? 'rendering' : 'draft', publish_locked: locked } }
    const key = filters.find(([k]) => k === 'key')[1]
    assert.equal(key, `video_preference:${uid}`)
    return { data: rows.get(`${tenant}/${key}`) || null, error: failRead ? {} : null }
  },
  then(resolve) { assert(write); rows.set(`${write.tenant_id}/${write.key}`, write); return Promise.resolve({ error: null }).then(resolve) },
}; return q } }
const original = Module._load
Module._load = function(req, parent, main) {
  if (req === '@/lib/supabase/server' || req === '../supabase/server') return { createSupabaseAdmin: () => admin, getCurrentUser: async () => uid ? { id: uid, tenantId: tenant } : null }
  if (req === '@/lib/ai/gateway') return { complete: async args => { lastAI = args; aiCalls++; assert.equal(args.purpose, 'copy_draft'); if (failAI) throw Error('模拟模型不可用'); return JSON.stringify({ draft: '放慢腳步，感受大阪秋日的街頭光影。\n\n為這段旅行留一些從容的空白。' }) }, parseJson: JSON.parse }
  if (req === '@/lib/video/promotion') return { resolvePromotion: async () => { resolveCalls++; return {} } }
  if (req === '@/lib/r2' || req === '@/lib/video/music') return {}
  if (req.startsWith('@/')) return original.call(this, path.join(web, req.slice(2)), parent, main)
  if (req === 'next/server') return original.call(this, path.join(web, 'node_modules/next/server'), parent, main)
  return original.call(this, req, parent, main)
}
const { POST } = require(path.join(web, 'app/api/content/[id]/video/route.ts'))
const { posterPreferences } = require(path.join(web, 'lib/video/preferences.ts'))
const request = body => POST(new Request('https://example.test/api/content/fixture/video', { method: 'POST', body: JSON.stringify(body) }), { params: Promise.resolve({ id: 'fixture' }) })
async function main() {
  assert.equal(await posterPreferences(tenant, uid), null)
  assert.equal((await request({ action: 'draft_chinese', title: '' })).status, 400); assert.equal(aiCalls, 0)
  const result = await request({ action: 'draft_chinese', title: '大阪秋日' }); assert.equal(result.status, 200); assert((await result.json()).draft.includes('大阪')); assert.equal(rows.size, 0)
  const extracted = await request({ action: 'draft_chinese', title: '金澤', source: '木格窗與金箔工藝，體驗需預約。', copy_voice: 'culture' }); assert.equal(extracted.status, 200)
  assert.equal(JSON.parse(lastAI.content[0].text).source, '木格窗與金箔工藝，體驗需預約。'); assert(lastAI.system.includes('本篇表达方向：人文观察')); assert.equal(rows.size, 0)
  locked = true; assert.equal((await request({ action: 'draft_chinese', title: '大阪' })).status, 409); locked = false
  running = true; assert.equal((await request({ action: 'remember_preferences' })).status, 409); running = false
  failAI = true; assert.equal((await request({ action: 'draft_chinese', title: '大阪' })).status, 400); failAI = false
  assert.equal((await request({ action: 'remember_preferences', poster_options: { company_name: true, contact: true, endcard: 'off', note: '仅本次主题', copy_voice: 'culture', transition_seed: 8 } })).status, 200)
  assert.equal(resolveCalls, 1)
  const saved = await posterPreferences(tenant, uid)
  assert(saved.company_name && saved.contact); assert.equal(saved.copy_voice, undefined); assert.equal(saved.note, ''); assert.equal(saved.transition_seed, 1)
  uid = 'user-b'; assert.equal(await posterPreferences(tenant, uid), null)
  tenant = 'tenant-b'; uid = 'user-a'; assert.equal(await posterPreferences(tenant, uid), null)
  failRead = true; await assert.rejects(() => posterPreferences(tenant, uid)); failRead = false
  uid = ''; assert.equal((await request({ action: 'draft_chinese', title: '大阪' })).status, 401)
  console.log('通过：中文创作稿预览不自动写库、空标题/锁定/生成中保护、AI 失败、常用设置持久化、个人及租户隔离、不继承上一条宣传重点。')
}
main().catch(e => { console.error(e); process.exitCode = 1 })
