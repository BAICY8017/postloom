// 服务端真实路由 + 内存替身；不得连接 AI、R2、数据库或真正的 Postiz。
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module'), assert = require('node:assert/strict')
const web = path.resolve(__dirname, '../apps/web'), ts = require(path.join(web, 'node_modules/typescript'))
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, f)
const tenant = 'pipeline-tenant'
let signedIn, db, writes, rpcCalls, queueState, saveError, rpcError, aiCalls, aiText, aiTags, sent, reserved, platform, aiPrompt
function reset() {
  signedIn = true; writes = []; rpcCalls = []; queueState = 'done'; saveError = ''; rpcError = false
  aiCalls = 0; aiText = 'A quieter journey through Kyoto.'; aiTags = ['Japan']; sent = []; reserved = false; platform = 'facebook'
  db = {
    content_item: [{ id: 'c', title: '内部中文名称', gen_mode: 'aigc', account_ids: ['a'], aigc_spec_id: 's', aigc_page_count: 2,
      source_language: 'en', master_caption: 'Reviewed English master.', status: 'ready', brief: '京都慢旅行', gen_refs: {}, fields: {}, translations: {} }],
    social_account: [{ id: 'a', spec_id: 's', language: 'en', enabled: true, name: '英文号', handle: 'fixture' }],
    publish_task: [], content_render: [], video_project: [],
    content_page: [{ id: 'p', page_no: 1, status: 'done', title: 'Kyoto' }, { id: 'p2', page_no: 2, status: 'done', title: 'Slow travel' }],
    app_language: [{ code: 'en', label: 'English', market: 'Inbound travellers' }],
    platform_spec: [{ id: 's', platform: 'facebook', caption_limit: 2200 }],
    copy_block: [], tenant: [{ name: 'Example Brand', brand_config: {} }],
  }
}
const admin = {
  from(table) {
    let action = 'select', payload, single = false, filters = []
    const q = {
      select() { return q }, order() { return q }, limit() { return q },
      eq(k, v) { filters.push([k, v]); return q }, in(k, v) { filters.push([k, v]); return q },
      is(k, v) { filters.push([k, v]); return q },
      update(v) { action = 'update'; payload = v; return q }, upsert(v) { action = 'upsert'; payload = v; return q },
      maybeSingle() { single = true; return q },
      then(ok, bad) {
        if (!['tenant', 'app_language', 'platform_spec', 'layout_template'].includes(table)) {
          assert(action === 'upsert' ? payload.tenant_id === tenant : filters.some(([k, v]) => k === 'tenant_id' && v === tenant), `租户隔离 ${table}`)
        }
        let rows = db[table] || [], error = null
        if (table === 'platform_spec') rows = [{ ...rows[0], platform }]
        if (table === 'content_page' && action === 'update') {
          assert(filters.some(([k, v]) => k === 'status' && Array.isArray(v) && !v.includes('running') && !v.includes('queued') && !v.includes('compositing')))
          rows = ['queued', 'running', 'compositing'].includes(queueState) ? [] : [{ id: 'p' }]
        }
        if (action !== 'select') {
          writes.push({ table, action, payload, filters })
          if (table === saveError) error = { message: '模拟写入失败' }
          if (table === 'publish_task') {
            if (payload.postiz_status === 'submitting') reserved = true
            rows = [{ id: 'task' }]
          }
        }
        if (table === 'content_render' && action === 'select' && reserved && rows.length) rows = [{ ...rows[0], caption: aiText }]
        const data = single ? rows[0] || null : rows
        return Promise.resolve({ data, error }).then(ok, bad)
      },
    }
    return q
  },
  async rpc(name, args) {
    rpcCalls.push({ name, args }); assert.equal(args.p_tenant, tenant)
    return rpcError ? { data: null, error: { message: '已有交付记录，禁止操作' } }
      : { data: name === 'prepare_image_publication' ? 0 : ['fixture-key'], error: null }
  },
}
const original = Module._load
class PostizError extends Error { constructor(message, status = 502) { super(message); this.status = status } }
Module._load = function (r, p, m) {
  if (r === '@/lib/supabase/server' || r.endsWith('/supabase/server') || r === '../supabase/server') return {
    createSupabaseAdmin: () => admin, getCurrentUser: async () => signedIn ? { id: 'u', email: 'operator@example.test', tenantId: tenant, tenant: { brand_config: {} } } : null, writeAudit: async () => {},
  }
  if (r === '@/lib/r2') return { loadR2Config: async () => ({}), deleteObject: async () => writes.push({ table: 'r2-delete' }), presignDownload: async () => 'https://fixture.invalid/image', presignMany: async () => ({}) }
  if (r === '@/lib/materials/auto-pick') return { settleFeedback: async () => 0 }
  if (r === '@/lib/publish-status') return { refreshContentPublishStatus: async () => {} }
  if (r === '@/lib/publish-video') return { ensurePublishVideo: async () => 'https://fixture.invalid/video' }
  if (r === '@/lib/postiz') return {
    PostizError, listPostizIntegrations: async () => [{ id: 'i' }], matchPostizIntegration: rows => rows[0],
    uploadPostizFromUrl: async () => ({ id: 'media', path: 'fixture' }),
    createPostizPost: async (_, body) => { sent.push(body); return [{ integration: 'i', postId: 'post' }] },
  }
  if (r === '@/lib/ai/gateway' || r === './gateway') return {
    AINotConfiguredError: class extends Error {}, parseJson: JSON.parse,
    complete: async args => {
      aiCalls++; aiPrompt = args.system; assert(args.system.includes('English'), '模型必须收到英文语言要求')
      return JSON.stringify({ caption: aiText, hashtags: aiTags })
    },
  }
  if (r.startsWith('@/')) return original.call(this, path.join(web, r.slice(2)), p, m)
  return original.call(this, r, p, m)
}
global.fetch = async () => { throw Error('离线验收禁止联网') }
const ctx = { params: Promise.resolve({ id: 'c' }) }
const req = body => new Request('http://fixture.invalid/api', { method: 'POST', body: JSON.stringify(body || {}) })
async function main() {
  const caption = require(path.join(web, 'app/api/content/[id]/caption/route.ts'))
  const queue = require(path.join(web, 'app/api/content/[id]/queue-pages/route.ts'))
  const publish = require(path.join(web, 'app/api/publish/route.ts'))
  const content = require(path.join(web, 'app/api/content/[id]/route.ts'))
  const master = require(path.join(web, 'app/api/content/[id]/master-caption/route.ts'))
  const postiz = require(path.join(web, 'app/api/publish/postiz/route.ts'))
  reset(); saveError = 'content_render'
  let response = await caption.POST(req({}), ctx)
  assert.equal(response.status, 502); assert.equal((await response.json()).results[0].ok, false)
  reset(); response = await caption.POST(req({}), ctx)
  assert.equal(response.status, 200, await response.clone().text()); assert.equal(writes[0].payload.caption, aiText)
  for (const text of ['Long English copy. '.repeat(30), 'A'.repeat(300), '🍁'.repeat(100)]) {
    reset(); platform = 'x'; aiText = text; aiTags = ['Japan', 'Kyoto', 'Travel']
    response = await caption.POST(req({}), ctx)
    assert.equal(response.status, 200)
    assert(aiPrompt.includes('正文不超过 140 字')); assert(!aiPrompt.includes('正文不超过 2200 字'))
    assert(writes[0].payload.caption.length <= 140, '模型不遵守限制、无空格长词及表情都必须兜住')
    assert.equal(writes[0].payload.hashtags.length, 2)
  }
  reset(); db.social_account[0].language = 'zh-CN'
  response = await caption.POST(req({}), ctx)
  assert.equal(response.status, 200); assert.equal(writes[0].payload.language, 'en', '同一账号的英文版本不能保存到默认中文行')
  reset(); db.social_account[0].language = 'zh-CN'; platform = 'xiaohongshu'
  assert.equal((await caption.POST(req({}), ctx)).status, 400, '小红书不放宽语言')
  reset(); aiText = '中文兜底稿'
  assert.equal((await caption.POST(req({}), ctx)).status, 502); assert.equal(writes.length, 0)
  reset(); aiTags = ['京都']
  assert.equal((await caption.POST(req({}), ctx)).status, 502); assert.equal(writes.length, 0)
  reset(); db.publish_task = [{ account_id: 'a', status: 'published' }]
  assert.equal((await caption.POST(req({}), ctx)).status, 200); assert.equal(aiCalls, 0); assert.equal(writes.length, 0)
  reset(); saveError = 'content_item'
  assert.equal((await master.POST(req(), ctx)).status, 500)
  reset(); response = await master.POST(req(), ctx); assert.equal(response.status, 200)
  assert.equal((await response.json()).caption, aiText)
  for (const state of ['queued', 'running', 'compositing']) {
    reset(); queueState = state; assert.equal((await queue.POST(req({ page_id: 'p' }), ctx)).status, 409)
  }
  reset(); assert.equal((await queue.POST(req({ page_id: 'p' }), ctx)).status, 200)
  reset(); assert.equal((await publish.POST(req({ content_id: 'c' }))).status, 200)
  assert.equal(rpcCalls[0].name, 'prepare_image_publication'); assert.equal(writes.length, 0)
  reset(); rpcError = true; assert.equal((await content.DELETE(req(), ctx)).status, 409)
  assert.equal(rpcCalls[0].name, 'delete_unsubmitted_image_content'); assert.equal(writes.length, 0, '数据库拒绝时不可删除任何文件')
  reset(); assert.equal((await content.DELETE(req(), ctx)).status, 200); assert.equal(writes[0].table, 'r2-delete')
  for (const target of ['youtube', 'tiktok', 'facebook']) {
    reset(); platform = target
    db.publish_task = [{ id: 'task', content_id: 'c', account_id: 'a', status: 'pending', postiz_post_id: null, postiz_status: null }]
    db.content_render = [{ status: 'done', image_keys: ['fixture'], caption: 'Earlier reviewed copy.', language: 'en', engine: 'aigc', hashtags: ['Japan'] }]
    assert.equal((await postiz.POST(req({ task_id: 'task' }))).status, 200)
    const submission = writes.find(w => w.table === 'publish_task' && w.payload.postiz_status === 'submitting').payload
    assert.equal(submission.submitted_by, 'u'); assert.equal(submission.submitted_username, 'operator')
    assert(Number.isFinite(Date.parse(submission.submitted_at)), '发布操作时间必须与真实提交一起记录')
    assert(sent[0].posts[0].value[0].content.includes(aiText), '提交必须用抢占后冻结的正文')
    if (target !== 'facebook') assert.equal(sent[0].posts[0].settings.title, aiText)
  }
  reset(); platform = 'youtube'; db.social_account[0].language = 'zh-CN'
  db.publish_task = [{ id: 'task', content_id: 'c', account_id: 'a', status: 'pending' }]
  db.content_render = [{ status: 'done', image_keys: ['fixture'], caption: aiText, language: 'en', engine: 'aigc', hashtags: ['Japan'] }]
  assert.equal((await postiz.POST(req({ task_id: 'task' }))).status, 200, 'Postiz 必须使用本次成品语言')
  assert.equal(sent[0].posts[0].settings.title, aiText)
  // 现行前缀与旧正文里留存的旧前缀都不能被当成标题。
  for (const prefix of ['Plan your trip', 'Contact us']) {
  reset(); platform = 'youtube'; aiText = `${prefix}:\nhttps://example.test/contact\nIceland: daylight first.`
  db.content_item[0].gen_mode = 'video'
  db.publish_task = [{ id: 'task', content_id: 'c', account_id: 'a', status: 'pending' }]
  db.content_render = [{ status: 'done', image_keys: ['video.mp4'], cover_key: 'optional-cover.jpg', caption: aiText, language: 'en', engine: 'video' }]
  assert.equal((await postiz.POST(req({ task_id: 'task' }))).status, 200)
  assert.equal(sent[0].posts[0].settings.title, 'Iceland: daylight first.', `联系引导（${prefix}）不能冒充视频主题标题`)
  assert.equal(sent[0].posts[0].settings.thumbnail, null, '已审核封面仍可导出，但不得触发 Shorts 独立缩略图权限失败')
  }
  reset(); db.publish_task = [{ id: 'task', content_id: 'c', account_id: 'a', status: 'pending' }]
  db.content_render = [{ status: 'done', image_keys: ['fixture'], caption: 'English', language: 'en', engine: 'aigc' }]
  aiText = '中文稿'; assert.equal((await postiz.POST(req({ task_id: 'task' }))).status, 422); assert.equal(sent.length, 0)
  const { fieldsFor } = require(path.join(web, 'lib/ai/translate.ts'))
  assert.throws(() => fieldsFor({ source_language: 'zh-CN', fields: { title: '中文' }, translations: {} }, 'en'), /缺少/)
  assert.throws(() => fieldsFor({ source_language: 'zh-CN', fields: {}, translations: { en: { title: '中文' } } }, 'en'), /中文/)
  const { brandForLanguage } = require(path.join(web, 'lib/render/brand-language.ts'))
  const brand = { badge: '中文品牌', keywords: '省心', slogan: '中文口号', sloganEn: 'Japan journeys, made for you.', logoLight: 'real-logo' }
  assert.deepEqual(brandForLanguage(brand, 'en'), { ...brand, badge: '', keywords: '', slogan: brand.sloganEn })
  assert.deepEqual(brandForLanguage(brand, 'zh-TW'), { ...brand, slogan: '中文口號' })
  assert.equal(brand.slogan, '中文口号', '繁中输出不能修改保存的品牌配置')
  assert.equal(brandForLanguage(brand, 'zh-CN'), brand)
  const { clipText } = require(path.join(web, 'lib/render/typeset.ts'))
  assert.equal(clipText('Discover Kyoto slowly', 12), 'Discover')
  reset(); signedIn = false
  for (const route of [caption, queue, master]) assert.equal((await route.POST(req(), ctx)).status, 401)
  console.log('图文链路通过：文案写库失败不报成功、运行页互斥、事务建任务与删除、英文母稿/账号稿/标签保护、旧任务不改稿、锁后正文及海外平台标题。')
}
main().catch(e => { console.error(e); process.exitCode = 1 })
