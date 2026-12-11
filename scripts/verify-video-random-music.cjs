// 全部数据库与媒体依赖使用替身，不领取任务、不连接生产、不调用模型。
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module'), assert = require('node:assert/strict')
const web = path.resolve(__dirname, '../apps/web'), ts = require(path.join(web, 'node_modules/typescript'))
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, f)
let tracks, project, tenant = 'tenant-a', failRead = false, stale = false, pickLast = false, picks = 0, rendered = [], failRender = false, contentRows = [], renderRows = []
const audio = (id, extra = {}) => ({ id, tenant_id: tenant, kind: 'audio', usable: true, title: id, storage_key: `tenant/${tenant}/${id}.mp3`, gen_meta: { music_credit: `Credit ${id}` }, ...extra })
const reset = () => {
  tracks = [audio('one'), audio('two'), audio('foreign', { tenant_id: 'tenant-b' }), audio('disabled', { usable: false }), audio('picture', { kind: 'image' })]
  project = { id: 'project', tenant_id: tenant, content_id: 'content', updated_at: 'v1', publish_locked: false, status: 'draft', brief: 'Travel', language: 'en', poster_style: 'editorial', poster_mode: 'single', source_assets: [{ key: 'image' }], plan: [], music_asset_id: null, poster_options: {}, promotion_snapshot: {}, cover_options: {}, duration_seconds: 30 }
  failRead = stale = pickLast = failRender = false; rendered = []; picks = 0; contentRows = [{ id: 'content', tenant_id: tenant, master_caption: 'Travel' }]; renderRows = []
}
let version = 0
const admin = { from(table) {
  let filters = [], values, start, end, opts, ordered = false, inserted, upserted, deleted = false
  const q = {
    select(_cols, options) { opts = options; return q }, update(v) { values = v; return q },
    insert(v) { inserted = v; return q }, upsert(v) { upserted = v; return q }, delete() { deleted = true; return q },
    in(k, v) { filters.push(r => v.includes(r[k])); return q },
    eq(k, v) { filters.push(r => r[k] === v); if (k === 'tenant_id') q.hasTenant = true; return q },
    neq(k, v) { filters.push(r => r[k] !== v); return q }, is(k, v) { filters.push(r => r[k] === v); return q },
    order() { ordered = true; return q }, range(a, b) { start = a; end = b; return q },
    maybeSingle() { return exec(true) }, single() { return exec(true) }, then(resolve, reject) { return exec(false).then(resolve, reject) },
  }
  async function exec(single) {
    if (!['app_language', 'platform_spec'].includes(table) && !inserted && !upserted) assert(q.hasTenant, `${table} 必须按租户过滤`)
    if (table === 'asset_material' && failRead) return { error: {}, count: null }
    if (inserted) { assert.equal(inserted.tenant_id, tenant); const row = { ...inserted, id: 'new-content' }; contentRows.push(row); return { data: row, error: null } }
    if (upserted) { assert(upserted.every(r => r.tenant_id === tenant)); if (table === 'content_render') renderRows.push(...upserted); return { error: null } }
    let rows = table === 'asset_material' ? tracks : table === 'video_project' ? [project] : table === 'app_language' ? [{ code: 'en', enabled: true }] : table === 'content_item' ? contentRows : table === 'content_render' ? renderRows : table === 'social_account' ? [{ id: 'account', tenant_id: tenant, enabled: true, spec_id: 'spec', language: 'en' }] : table === 'platform_spec' ? [{ id: 'spec', platform: 'youtube' }] : []
    rows = rows.filter(r => filters.every(f => f(r)))
    const count = rows.length
    if (ordered) rows = [...rows].sort((a, b) => a.id.localeCompare(b.id))
    if (start !== undefined) rows = rows.slice(start, end + 1)
    if (values) {
      if (stale && table === 'video_project') return { data: [], error: null }
      for (const row of rows) Object.assign(row, values, table === 'video_project' ? { updated_at: `v${++version}` } : {})
    }
    return { data: opts?.head ? null : single ? rows[0] ? structuredClone(rows[0]) : null : structuredClone(rows), count, error: null }
  }
  return q
} }
const original = Module._load
Module._load = function(req, parent, main) {
  if (req === 'node:crypto') return { ...original.call(this, req, parent, main), randomInt: n => { picks++; return pickLast ? n - 1 : 0 } }
  if (req === '@/lib/supabase/server' || req === '../supabase/server') return { createSupabaseAdmin: () => admin, getCurrentUser: async () => ({ id: 'user', tenantId: tenant }) }
  if (req === '@/lib/operation-plan-server') return original.call(this, path.join(web, 'lib/operation-plan-server.ts'), parent, main)
  if (req === '@/lib/video/music') return original.call(this, path.join(web, 'lib/video/music.ts'), parent, main)
  if (req === '@/lib/video/types') return { validateScenes: () => true }
  if (req === '@/lib/video/options') return { normalizePosterOptions: v => v || {}, captionContext: () => '', withContact: v => v }
  if (req === '@/lib/video/cover') return { normalizeCover: v => v || {} }
  if (req === '@/lib/video/promotion') return { resolvePromotion: async () => ({}) }
  if (req === '@/lib/render/short-video') return { renderShortVideo: async args => { rendered.push(args); if (failRender) throw Error('模拟编码失败'); return { outputKey: 'output', coverKey: 'cover' } } }
  if (req === '@/lib/ai/generate-copy') return { writeCaption: async () => ({ caption: 'Generated copy', hashtags: ['Trip'] }) }
  if (req === '@/lib/ai/video-plan') return { draftVideoPlan: async () => ({ segments: project.plan, musicMood: '', musicReason: '' }) }
  if (req.startsWith('@/')) return {}
  if (req === 'next/server') return original.call(this, path.join(web, 'node_modules/next/server'), parent, main)
  return original.call(this, req, parent, main)
}
const { randomLibraryMusic } = require(path.join(web, 'lib/video/music.ts'))
const poster = require(path.join(web, 'app/api/content/[id]/video/route.ts')).POST
const legacy = require(path.join(web, 'app/api/videos/route.ts')).POST
const request = (handler, action, extra = {}) => handler(new Request('https://example.test/api/videos', { method: 'POST', body: JSON.stringify({ action, id: 'project', ...extra }) }), { params: Promise.resolve({ id: 'content' }) })
async function main() {
  reset()
  assert.equal((await randomLibraryMusic(tenant)).id, 'one')
  assert.equal((await randomLibraryMusic(tenant, 'one')).id, 'two')
  tracks = [audio('one')]; assert.equal(await randomLibraryMusic(tenant, 'one'), null)
  tracks = []; assert.equal(await randomLibraryMusic(tenant), null)
  failRead = true; await assert.rejects(() => randomLibraryMusic(tenant), /读取音乐库失败/)
  reset(); tracks = Array.from({ length: 1501 }, (_, i) => audio(String(i).padStart(4, '0'))); pickLast = true
  assert.equal((await randomLibraryMusic(tenant)).id, '1500')
  reset()
  assert.equal((await request(poster, 'generate')).status, 200); assert.equal(project.music_asset_id, 'one'); assert.equal(project.status, 'rendering')
  project.status = 'failed'; assert.equal((await request(poster, 'generate')).status, 200); assert.equal(project.music_asset_id, 'one'); assert.equal(picks, 1)
  project.status = 'done'; project.plan = [{}]; project.output_key = 'old'
  assert.equal((await request(poster, 'shuffle_music')).status, 200); assert.equal(project.music_asset_id, 'two'); assert.equal(project.output_key, null); assert.equal(project.status, 'planned')
  tracks = [audio('two')]; const snapshot = structuredClone(project)
  assert.equal((await request(poster, 'shuffle_music')).status, 400); assert.deepEqual(project, snapshot)
  project.publish_locked = true; assert.equal((await request(poster, 'shuffle_music')).status, 409)
  project.publish_locked = false; project.status = 'rendering'; assert.equal((await request(poster, 'shuffle_music')).status, 409)
  reset(); stale = true; assert.equal((await request(poster, 'generate')).status, 400); assert.equal(project.music_asset_id, null)
  reset(); tracks = []; assert.equal((await request(poster, 'generate')).status, 200); assert.equal(project.music_asset_id, null)
  reset(); project.cover_options = { title: 'Trip' }; assert.equal((await request(poster, 'cover')).status, 200); assert.equal(picks, 0)
  reset(); const concurrent = await Promise.all([request(poster, 'generate'), request(poster, 'generate')]); assert.deepEqual(concurrent.map(r => r.status).sort(), [200, 400]); assert.equal(project.music_asset_id, 'one')
  reset(); project.content_id = null; project.plan = Array.from({ length: 5 }, () => ({ media_index: 0, seconds: 6, title: 'Trip', subtitle: 'Travel', body: 'Slowly' }))
  assert.equal((await request(legacy, 'plan')).status, 200); assert.equal(project.music_asset_id, 'one')
  failRender = true; assert.equal((await request(legacy, 'render')).status, 500); assert.equal(project.music_asset_id, 'one')
  failRender = false; assert.equal((await request(legacy, 'render')).status, 200); assert.equal(rendered.at(-1).musicKey, `tenant/${tenant}/one.mp3`); assert.equal(picks, 1)
  assert.equal((await request(legacy, 'shuffle_music')).status, 200); assert.equal(project.music_asset_id, 'two'); assert.equal(project.output_key, null)
  stale = true; assert.equal((await request(legacy, 'render')).status, 409); assert.equal(project.music_asset_id, 'two')
  stale = false; tracks = tracks.map(t => t.id === 'two' ? { ...t, usable: false } : t); assert.equal((await request(legacy, 'render')).status, 409); assert.equal(project.music_asset_id, 'two')
  project.status = 'rendering'; assert.equal((await request(legacy, 'shuffle_music')).status, 409)
  project.status = 'done'; project.content_id = 'content'; assert.equal((await request(legacy, 'shuffle_music')).status, 409)
  reset(); project.content_id = null; project.status = 'done'; project.output_key = 'output'; project.music_asset_id = 'one'
  assert.equal((await request(legacy, 'create_tasks', { account_ids: ['account'] })).status, 200)
  assert.match(contentRows.at(-1).master_caption, /Credit one/); assert.match(renderRows[0].caption, /Generated copy/); assert.match(renderRows[0].caption, /Credit one/)
  console.log('通过：随机抽曲、完整曲库分页、租户/可用音频过滤、固定与失败重试、换曲排除当前、空库/单曲/读取失败、并发保护、发布及生成锁定、两种视频入口。')
}
main().catch(e => { console.error(e); process.exitCode = 1 })
