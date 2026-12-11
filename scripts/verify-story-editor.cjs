// 用真实任务和路由配内存替身验证，禁止连接线上库、AI 网关和 R2。
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module'), assert = require('node:assert/strict')
const web = path.resolve(__dirname, '../apps/web'), ts = require(path.join(web, 'node_modules/typescript'))
const sharp = require(path.join(web, 'node_modules/sharp'))
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, f)
const tid = 'editor-tenant', refId = '10000000-0000-4000-8000-000000000001'
let db, calls, writes, image, locked, signedIn, failGeneration, failMaterial
let renderedTree
function reset() {
  calls = []; writes = []; locked = false; signedIn = true; failGeneration = false; failMaterial = false
  db = {
    content_item: [{ id: 'c', source_language: 'en', aigc_spec_id: 's', aigc_page_count: 1,
      gen_refs: {}, gen_material_ids: [], inspiration_material_ids: ['global-ref'], created_by: 'u' }],
    content_page: [{ id: 'p', content_id: 'c', status: 'done', background_mode: 'generate', generated_material_id: 'raw', image_key: 'old-result', brand_layout: {} }],
    asset_material: [{ id: 'raw', storage_key: 'raw-image', usable: true, kind: 'image' },
      { id: refId, storage_key: 'page-reference', usable: true, kind: 'image' },
      { id: 'global-ref', storage_key: 'global-reference', usable: true, kind: 'image' }],
    platform_spec: [{ id: 's', width: 300, height: 400 }], tenant: [{ id: tid, brand_config: {} }],
  }
}
const admin = {
  from(table) {
    let mode = 'select', payload, single = false, filters = []
    const q = {
      select() { return q }, order() { return q }, limit() { return q },
      eq(k, v) { filters.push([k, v]); return q }, in(k, v) { filters.push([k, v]); return q },
      update(value) { mode = 'update'; payload = value; return q },
      insert(value) { mode = 'insert'; payload = value; return q },
      maybeSingle() { single = true; return q },
      then(ok, bad) {
        assert(['platform_spec', 'tenant', 'app_language'].includes(table) || mode === 'insert'
          ? ['platform_spec', 'tenant', 'app_language'].includes(table) || payload.tenant_id === tid
          : filters.some(([k, v]) => k === 'tenant_id' && v === tid), `租户隔离：${table}`)
        let rows = (db[table] ?? []).filter(row => filters.every(([k, v]) => k === 'tenant_id' || (Array.isArray(v) ? v.includes(row[k]) : row[k] === v)))
        let error = null
        if (mode !== 'select') {
          writes.push({ table, payload })
          if ((locked && table === 'content_page') || (failMaterial && table === 'asset_material')) error = { message: '模拟数据库拒绝' }
          else if (mode === 'update') rows.forEach(row => Object.assign(row, payload))
          else { db[table].push(payload); rows = [payload] }
        }
        return Promise.resolve({ data: single ? rows[0] ?? null : rows, error }).then(ok, bad)
      },
    }
    return q
  },
  async rpc(name) { calls.push({ name }); return { error: null } },
}
const original = Module._load
Module._load = function (name, parent, main) {
  if (name === 'satori') {
    const library = original.call(this, name, parent, main)
    return { __esModule: true, default: async (tree, options) => { renderedTree = tree; return (library.default || library)(tree, options) } }
  }
  if (name === '../supabase/server' || name === '@/lib/supabase/server') return {
    createSupabaseAdmin: () => admin, getCurrentUser: async () => signedIn ? { id: 'u', tenantId: tid } : null,
  }
  if (name === '../r2' || name === '@/lib/r2') return {
    loadR2Config: async () => ({}), presignDownload: async (_, key) => `https://fixture.invalid/${key}`,
    deleteObject: async () => {},
    presignMany: async (_, keys) => { calls.push({ signed: keys }); return Object.fromEntries(keys.map(k => [k, `https://fixture.invalid/${k}`])) },
    putObject: async (_, key) => calls.push({ upload: key }), materialKey: (_, id) => `raw/${id}`, renderKey: () => 'new-result',
  }
  if (name === './image') return {
    loadImageConfig: async () => { calls.push({ config: true }); return { model: 'fixture' } },
    fitImageToCanvas: async raw => ({ png: raw, area: { left: 0, top: 0, width: 300, height: 400 } }),
    generateImage: async (_, args) => {
      calls.push({ generate: args }); if (failGeneration) throw Error('模拟生成失败')
      return { png: image, raw: image, area: { left: 0, top: 0, width: 300, height: 400 }, referenceMode: args.refs.length ? 'direct' : 'none' }
    },
  }
  if (name === '../refdata') return { brandConfig: async()=>({}), copyBlocks: async()=>[] }
  if (name === '../materials/suggest-refs') return { suggestPageBackgrounds: async () => [] }
  if (name === './gateway' || name === '@/lib/ai/gateway') return { parseJson: JSON.parse, complete: async args => {
    if (args.scope === 'story_outline') return JSON.stringify({pages:[{page_no:1,role:'Walk',title:'Travel slowly',subtitle:'A quieter day',bullets:[],visual_brief:'Family walking',show_logo:false,show_qr:false,show_website:false}]})
    if (args.scope === 'story_page_prompts') { calls.push({promptDraft:args}); return JSON.stringify({pages:[{page_no:1,theme:'Quiet street',content:'No people, open sky',style:'Photographic',control:'No text',brand:'Open space',note:''}]}) }
    if (args.scope === 'story_page_revision') { calls.push({ revision: args }); return JSON.stringify({ title: 'Travel slowly', subtitle: 'A calmer day', bullets: ['Rest when needed'], prompt: 'Clear sky. No text.', correction: '', changeBackground: false, reply: '已缩短标题，保留底图。' }) }
    if (args.scope === 'story_brief_assistant') {
      calls.push({ brief: args }); return JSON.stringify({ intent: '亲子慢旅行', brief: '创作建议：侧重从容的旅行节奏。', reply: '已减少广告感。', questions: ['请确认目的地。'] })
    }
    calls.push({ vision: args }); return '明亮暖色，右侧主体，左侧留白'
  } }
  if (name === '../render/story-page') return { renderStoryPage: async (_, args) => { calls.push({ render: args }); return image } }
  if (name === '../render/brandplate') return { compositeFloatingBrand: async value => value }
  if (name === '@/lib/ai/story-plan') return { composeStoryPrompt: value => Object.values(value).join('\n') }
  if (name === '@/lib/materials/auto-pick') return { settleFeedback: async () => {} }
  if (name === '@/lib/materials/suggest-refs') return { suggestRefs: async () => [] }
  if (name.startsWith('@/')) return original.call(this, path.join(web, name.slice(2)), parent, main)
  return original.call(this, name, parent, main)
}
const nativeFetch = global.fetch
global.fetch = async url => {
  if (String(url).startsWith('data:')) return nativeFetch(url)
  assert(String(url).startsWith('https://fixture.invalid/'), '离线验收禁止联网')
  calls.push({ download: String(url) }); return new Response(image)
}
const ctx = { params: Promise.resolve({ id: 'c' }) }
const request = body => new Request('http://fixture.invalid/api', { method: 'PATCH', body: JSON.stringify({ page_id: 'p', ...body }) })
const job = patch => ({ ...db.content_page[0], tenant_id: tid, content_id: 'c', page_no: 1,
  role: 'Travel', title: 'Kyoto slowly', subtitle: 'A quieter journey', bullets: [], prompt: 'Kyoto garden', ...patch })
async function main() {
  const { storySceneDescription,cleanStoryEditor } = require(path.join(web, 'lib/story-editor.ts'))
  const clean=cleanStoryEditor({font:'xiaowei',subtitleFont:'cormorant',bulletsFont:'kuaile',x:900,y:-20,opacity:0,shadeOpacity:0,size:5,subtitleColor:'#ab12cd',color:'url(evil)',letterSpacing:Infinity,subtitleX:25.5,bulletsY:72.1,align:'right'})
  assert.equal(clean.x,80);assert.equal(clean.y,0);assert.equal(clean.opacity,0);assert.equal(clean.shadeOpacity,0);assert.equal(clean.size,1.6)
  assert.equal(clean.color,undefined);assert.equal(clean.letterSpacing,undefined);assert.equal(clean.font,'xiaowei');assert.equal(clean.subtitleColor,'#ab12cd');assert.equal(clean.align,'right')
  assert.equal(storySceneDescription('【主题】雪原【内容】无人，开阔天空【风格】明亮', '亲子散步'), '雪原\n无人，开阔天空', '旧画面说明不能与实际提示词矛盾')
  assert.equal(storySceneDescription('New scene without people', '旧画面'), 'New scene without people')

  const { createStoryUrlCache } = require(path.join(web, 'lib/story-page-urls.ts'))
  let clock = 0, signatures = 0
  const cache = createStoryUrlCache(100, 2, () => clock)
  const signer = async keys => { signatures++; return Object.fromEntries(keys.map(key => [key, `url-${signatures}-${key}`])) }
  const first = await cache('tenant-a', ['a', 'a'], signer)
  assert.deepEqual(await cache('tenant-a', ['a'], signer), first); assert.equal(signatures, 1)
  assert.notDeepEqual(await cache('tenant-b', ['a'], signer), first, '相同对象键按租户隔离')
  await cache('tenant-a', ['new'], signer)
  await cache('tenant-a', ['a'], signer); assert.equal(signatures, 4, '缓存有容量上限')
  clock = 101
  await cache('tenant-a', ['a'], signer); assert.equal(signatures, 5, '过期签名重新获取')
  await assert.rejects(cache('tenant-a', ['failed'], async () => { throw new Error('签名失败') }))
  await cache('tenant-a', ['failed'], signer); assert.equal(signatures, 6, '失败不缓存')

  image = await sharp({ create: { width: 300, height: 400, channels: 3, background: '#719682' } }).png().toBuffer()
  const worker = require(path.join(web, 'lib/ai/story-sweeper.ts'))
  const pages = require(path.join(web, 'app/api/content/[id]/pages/route.ts'))
  const reference = require(path.join(web, 'app/api/content/[id]/page-reference/route.ts'))
  const planner = require(path.join(web, 'lib/ai/story-plan.ts'))
  const revision = require(path.join(web, 'app/api/content/[id]/page-assistant/route.ts'))
  const composePage = require(path.join(web, 'app/api/content/[id]/compose-page/route.ts'))
  const queue = require(path.join(web, 'app/api/content/[id]/queue-pages/route.ts'))
  const brief = require(path.join(web, 'app/api/content/[id]/brief-assistant/route.ts'))
  const {brandForLanguage}=require(path.join(web,'lib/render/brand-language.ts'))
  const brandSource={keywords:'安全省心 | 资源整合 | 专业服务 | 客制化',slogan:'让旅程更轻松',logoLight:'original-logo'}
  const tcBrand=brandForLanguage(brandSource,'zh-TW')
  assert(tcBrand.keywords.includes('資源整合'));assert(tcBrand.keywords.includes('專業服務'))
  assert.equal(tcBrand.logoLight,'original-logo');assert(brandSource.keywords.includes('资源'),'不修改保存的品牌配置')
  reset(); Object.assign(db.content_page[0],job({brand_layout:{editor:{renderMode:'compose'}}}))
  assert.equal((await composePage.POST(request({}),ctx)).status,200)
  assert.equal(db.content_page[0].status,'done')
  assert.equal(db.content_page[0].generated_material_id,'raw')
  assert(!calls.some(c=>c.generate || c.config || c.vision),'直接保存文字成品不能调用任何 AI')
  reset(); Object.assign(db.content_page[0],job({background_mode:'library',background_material_id:refId,brand_layout:{editor:{renderMode:'compose'}}}))
  assert.equal((await composePage.POST(request({}),ctx)).status,200,'图库页也可直接保存改字')
  reset(); db.content_page[0].brand_layout={editor:{renderMode:'generate'}}
  assert.equal((await composePage.POST(request({}),ctx)).status,400,'直接排版入口不能误入生图')
  reset(); db.publish_task=[{id:'locked',content_id:'c'}]
  assert.equal((await composePage.POST(request({}),ctx)).status,409)
  reset()
  const planned = await planner.draftStoryPlan({tenantId:tid,userId:'u',brief:'Walk slowly',creativeIntent:'Family time',pageCount:1,spec:{id:'s',label:'Instagram',width:1080,height:1350},language:{code:'en',label:'English'},flags:{logo:false,qr:[],website:false}})
  assert(planned[0].visual_brief.includes('No people'), '审核构思要反映最终镜头，不能保留已被改掉的首轮描述')
  assert(!planned[0].visual_brief.includes('Family walking'))
  assert(planned[0].prompt.includes('1080×1350'))
  assert(calls.find(c=>c.promptDraft).promptDraft.system.includes('竖版'), 'Instagram 4:5 不能当方形')
  reset()
  let result = await revision.POST(request({ request: '缩短标题' }), ctx)
  assert.equal(result.status, 200); assert.equal((await result.json()).changeBackground, false)
  assert.equal(writes.length, 0, '聊天只返回建议，不能自动覆盖成品')
  reset(); db.content_page[0].image_key = null
  assert.equal((await revision.POST(request({ request: '缩短标题' }), ctx)).status, 409, '没有成品时禁止进入二次修改')
  reset(); db.publish_task = [{ id: 't', content_id: 'c' }]
  assert.equal((await revision.POST(request({ request: '缩短标题' }), ctx)).status, 409)
  reset(); Object.assign(db.content_item[0], {gen_mode:'aigc'}); Object.assign(db.content_page[0], { status:'draft', image_key:null, title:'Travel',prompt:'No text',background_mode:'generate' })
  assert.equal((await queue.POST(request({ require_confirmation:true }),ctx)).status,409)
  assert.equal(writes.length,0,'未确认不排队')
  await pages.PATCH(request({brand_layout:{editor:{renderMode:'generate',planConfirmed:true}}}),ctx)
  assert.equal(db.content_page[0].brand_layout.editor.planConfirmed,true,'确认在刷新后仍保留')
  assert.equal((await queue.POST(request({require_confirmation:true}),ctx)).status,200)
  reset()
  calls=[]
  assert.equal((await pages.GET(new Request('http://fixture.invalid/api?status_only=1'),ctx)).status,200)
  assert(!calls.length,'轻量进度不签图片、不请求 AI')
  const contentRoute = require(path.join(web, 'app/api/content/[id]/route.ts'))
  Object.assign(db.content_item[0], {gen_mode:'aigc',material_ids:['raw']})
  db.content_render=[{content_id:'c',account_id:'a',caption:'Reviewed caption',image_keys:['render-image']}]
  let workspace = await (await contentRoute.GET(new Request('http://fixture.invalid/api?view=workspace'),ctx)).json()
  assert.equal(workspace.renders[0].caption,'Reviewed caption'); assert.equal(workspace.item.publish_locked,false)
  assert.deepEqual(workspace.renders[0].urls,[]); assert.deepEqual(workspace.materials,[])
  assert(!calls.some(c=>c.signed?.includes('render-image')),'工作台不重复签用不到的账号图片')
  assert.equal(workspace.workspace_pages.pages.length,1,'母内容应一起带回页面，避免前端串行再等一次请求')
  workspace=await (await contentRoute.GET(new Request('http://fixture.invalid/api'),ctx)).json()
  assert.equal(workspace.materials.length,1); assert.equal(workspace.renders[0].urls.length,1,'旧消费者仍收到完整图片地址')
  db.publish_task=[{id:'task',content_id:'c'}]
  workspace=await (await contentRoute.GET(new Request('http://fixture.invalid/api?view=workspace'),ctx)).json()
  assert.equal(workspace.item.publish_locked,true,'精简响应不能漏掉发布锁')
  reset()
  await worker.processStoryPageJob(job({ brand_layout: { editor: { renderMode: 'compose', font: 'sans', position: 'bottom', color: '#ffffff' } } }))
  assert(!calls.some(c => c.generate || c.config || c.vision), '只改字绝不能调用任何 AI')
  assert(calls.some(c => c.download?.endsWith('/raw-image')))
  assert.equal(db.content_page[0].generated_material_id, 'raw', '重排必须保留底图关联')
  assert.equal(db.content_page[0].image_key, 'new-result')
  assert.equal(calls.find(c => c.render).render.editor.position, 'bottom')
  reset()
  await worker.processStoryPageJob(job({ background_mode: 'library', background_material_id: refId, brand_layout: { editor: { renderMode: 'compose' } } }))
  assert(!calls.some(c => c.generate)); assert(calls.some(c => c.download?.endsWith('/page-reference')))
  reset()
  await worker.processStoryPageJob(job({ brand_layout: { editor: { renderMode: 'generate', referenceIds: [refId], correction: '主体靠右，光线更亮' } } }))
  const generated = calls.find(c => c.generate).generate
  assert.equal(generated.refs.length, 1)
  assert(generated.prompt.includes('主体靠右，光线更亮')); assert(generated.prompt.includes('右侧主体'))
  assert(!calls.some(c => c.download?.endsWith('/global-reference')), '本页参考必须覆盖整套参考')
  reset()
  await worker.processStoryPageJob(job({ brand_layout: { editor: { renderMode: 'generate', referenceIds: [] } } }))
  assert.equal(calls.find(c => c.generate).generate.refs.length, 0)
  reset(); failGeneration = true
  await worker.processStoryPageJob(job({ brand_layout: { editor: { renderMode: 'generate' } } }))
  assert.equal(db.content_page[0].status, 'failed'); assert.equal(db.content_page[0].image_key, 'old-result')
  reset(); failMaterial = true
  await worker.processStoryPageJob(job({ brand_layout: { editor: { renderMode: 'generate' } } }))
  assert.equal(db.content_page[0].status, 'failed'); assert.equal(db.content_page[0].image_key, 'old-result')
  reset()
  let response = await pages.PATCH(request({ brand_layout: { editor: { renderMode: 'compose', referenceIds: [refId], font: 'sans' } } }), ctx)
  assert.equal(response.status, 200); assert.equal(db.content_page[0].brand_layout.editor.font, 'sans')
  reset(); response = await pages.PATCH(request({ role: '  Family Plans  ' }), ctx)
  assert.equal(response.status, 200); assert.equal(db.content_page[0].role, 'Family Plans')
  assert.equal(db.content_page[0].status, 'draft', '修改栏目字样后须重新排版')
  reset(); db.asset_material = db.asset_material.filter(m => m.id !== refId)
  assert.equal((await pages.PATCH(request({ brand_layout: { editor: { referenceIds: [refId] } } }), ctx)).status, 400)
  assert.equal(writes.length, 0, '外租户或不存在的素材不能写入')
  reset(); db.asset_material.find(m => m.id === refId).source = 'external'
  assert.equal((await pages.PATCH(request({ background_material_id: refId, background_mode: 'library' }), ctx)).status, 400)
  reset(); db.content_page[0].generated_material_id = null
  assert.equal((await pages.PATCH(request({ brand_layout: { editor: { renderMode: 'compose' } } }), ctx)).status, 400)
  for (const status of ['queued', 'running', 'compositing']) {
    reset(); db.content_page[0].status = status
    assert.equal((await pages.PATCH(request({ title: 'Changed' }), ctx)).status, 409)
    assert.equal(writes.length, 0)
  }
  reset(); locked = true
  assert.equal((await pages.PATCH(request({ title: 'Changed' }), ctx)).status, 500)
  reset(); signedIn = false; assert.equal((await pages.PATCH(request({}), ctx)).status, 401)
  const upload = (type = 'image/png', page = 'p') => {
    const form = new FormData(); form.set('page_id', page); form.set('file', new File([image], 'reference.png', { type }))
    return new Request('http://fixture.invalid/api', { method: 'POST', body: form })
  }
  reset(); response = await reference.POST(upload(), ctx)
  assert.equal(response.status, 200)
  const uploaded = await response.json()
  assert(uploaded.reference.id); assert.equal(db.asset_material.at(-1).source, 'external')
  assert.equal(db.asset_material.at(-1).gen_meta.page_id, 'p')
  reset(); assert.equal((await reference.POST(upload('text/plain'), ctx)).status, 400); assert.equal(writes.length, 0)
  reset(); assert.equal((await reference.POST(upload('image/png', 'other-page'), ctx)).status, 404); assert.equal(writes.length, 0)
  reset(); db.content_page = []
  response = await brief.POST(request({ title: '京都亲子旅行', brief: '只知道地点', request: '减少广告感', history: [{ role: 'assistant', text: '旧草稿' }] }), ctx)
  assert.equal(response.status, 200); assert.equal(writes.length, 0, 'AI 草稿必须预览，不得自动写库')
  assert(calls.find(c => c.brief).brief.system.includes('对话中的 AI 草稿不是新事实'))
  reset(); assert.equal((await brief.POST(request({ title: '京都' }), ctx)).status, 409)
  assert(!calls.some(c => c.brief))
  const { supportsContentLanguage, contentLanguage } = require(path.join(web, 'lib/content-language.ts'))
  assert(supportsContentLanguage('instagram', 'zh-TW', 'en')); assert(supportsContentLanguage('facebook', 'en', 'zh-CN'))
  assert(!supportsContentLanguage('xiaohongshu', 'en', 'zh-CN'))
  assert.equal(contentLanguage({ gen_mode: 'aigc', source_language: 'en' }, 'zh-CN'), 'en')
  const { storyTiming, remainingTime } = require(path.join(web, 'lib/story-timing.ts'))
  const estimates = storyTiming([10, 20, 30, 40, 50].map(seconds => ({ started_at: '2026-10-14T00:00:00Z', finished_at: `2026-10-14T00:00:${seconds}Z`, layout_analysis: { imageApiCalled: true } })))
  assert.equal(estimates.generate.typical, 30); assert(remainingTime(estimates.generate, 50).includes('超过常见耗时'))
  assert(remainingTime(undefined, 10).includes('尚无'))
  // 真渲染确认静态字体、位置、字号和颜色配置能生成 PNG，而非只检查参数传递。
  process.chdir(web)
  const { renderPosterSeries } = require(path.join(web, 'lib/render/poster-series.ts'))
  const { styleById } = require(path.join(web, 'lib/render/styles.ts'))
  const a = await renderPosterSeries(image, { pageNo: 1, role: 'Travel', title: 'Kyoto slowly', editor: { position: 'top', font: 'sans', color: '#ffffff' } }, { width: 300, height: 400, lang: 'en', style: styleById('quiet') })
  const b = await renderPosterSeries(image, { pageNo: 1, role: 'Travel', title: 'Kyoto slowly', editor: { position: 'bottom', font: 'serif', size: .85, color: '#15201f', shade: 'heavy' } }, { width: 300, height: 400, lang: 'en', style: styleById('quiet') })
  assert.equal((await sharp(b).metadata()).width, 300); assert(!a.equals(b))
  function absoluteParent(text, tree = renderedTree, ancestors = []) {
    if (typeof tree.props?.children === 'string') return tree.props.children === text ? ancestors.findLast(node => node.props.style?.position === 'absolute') : null
    for (const child of tree.props?.children ?? []) { const found = absoluteParent(text, child, [...ancestors, tree]); if (found) return found }
    return null
  }
  const text = { pageNo: 2, role: 'Travel', title: 'Kyoto', bullets: ['Keep this point'] }
  await renderPosterSeries(image, { ...text, editor: { position: 'top' } }, { width: 300, height: 400, lang: 'en' })
  assert.notEqual(absoluteParent('Kyoto'), absoluteParent('Keep this point'), '标题上移不应把要点带到人脸区域')
  await renderPosterSeries(image, { ...text, editor: { position: 'top', bulletsPosition: 'with-title' } }, { width: 300, height: 400, lang: 'en' })
  assert.equal(absoluteParent('Kyoto'), absoluteParent('Keep this point'))
  await renderPosterSeries(image, { ...text, editor: { showBullets: false } }, { width: 300, height: 400, lang: 'en' })
  assert.equal(absoluteParent('Keep this point'), null, '隐藏不删除原要点，却不能印到成品')
  const precise=await renderPosterSeries(image,{...text,subtitle:'A calmer pace',editor:{font:'cormorant',x:12,y:22,textWidth:70,align:'right',opacity:.4,subtitleFont:'display',subtitleX:20,subtitleY:50,subtitleSize:1.2,subtitleColor:'#f97316',subtitleOpacity:.6,bulletsFont:'serif',bulletsX:10,bulletsY:73,bulletsOpacity:.8,lineHeight:1.3,letterSpacing:2,shadeOpacity:0,shadow:'none'}},{width:300,height:400,lang:'en'})
  assert.equal(absoluteParent('Kyoto').props.style.left,36);assert.equal(absoluteParent('Kyoto').props.style.top,88)
  assert.equal(absoluteParent('A calmer pace').props.style.left,60);assert.equal(absoluteParent('A calmer pace').props.style.top,200)
  assert.equal(absoluteParent('Keep this point').props.style.left,30);assert.equal(absoluteParent('Keep this point').props.style.top,292)
  assert.notEqual(absoluteParent('A calmer pace'),absoluteParent('Kyoto'),'副标题可独立定位')
  const newFonts=[]
  for(const [font,lang,title] of [['xiaowei','zh-CN','京都慢旅行'],['kuaile','zh-CN','京都慢旅行'],['mashanzheng','zh-CN','京都慢旅行'],['mincho','ja','京都の旅']]){
    const png=await renderPosterSeries(image,{pageNo:1,role:'旅行',title,editor:{font}},{width:300,height:400,lang})
    assert.equal((await sharp(png).metadata()).width,300);newFonts.push([font,png])
  }
  assert(!newFonts[0][1].equals(newFonts[1][1]),'字体选项必须真的改变成品')
  const {FONT_OPTIONS,titleFontFile}=require(path.join(web,'lib/font-options.ts'))
  assert.equal(FONT_OPTIONS.length,11)
  for(const f of FONT_OPTIONS)for(const lang of ['zh-CN','zh-TW','ja','en']){
    const bytes=fs.readFileSync(path.join(web,'assets/fonts',titleFontFile(f.key,lang))),n=bytes.readUInt16BE(4)
    for(let i=0;i<n;i++)assert.notEqual(bytes.toString('ascii',12+i*16,16+i*16),'fvar','Satori 只能用静态字体')
  }
  const fontRoute=require(path.join(web,'app/api/editor-fonts/[font]/route.ts'))
  signedIn=false;assert.equal((await fontRoute.GET(new Request('http://fixture.invalid/api'),{params:Promise.resolve({font:'sans'})})).status,401);signedIn=true
  assert.equal((await fontRoute.GET(new Request('http://fixture.invalid/api'),{params:Promise.resolve({font:'../../secret'})})).status,404)
  assert.equal((await fontRoute.GET(new Request('http://fixture.invalid/api?lang=en'),{params:Promise.resolve({font:'cormorant'})})).status,200)
  const output = path.resolve(web, '../../.local-build/story-editor-check')
  fs.mkdirSync(output, { recursive: true }); fs.writeFileSync(path.join(output, 'render-top.png'), a); fs.writeFileSync(path.join(output, 'render-bottom.png'), b)
  fs.writeFileSync(path.join(output,'render-precise.png'),precise);for(const [font,png]of newFonts)fs.writeFileSync(path.join(output,`font-${font}.png`),png)
  console.log('逐页编辑通过：保留底图零 AI 调用、图库选图、本页参考隔离及描述兜底、修改要求传递、失败保留旧成品、素材租户与来源校验、生成互斥、发布锁保护、真实字体与排版渲染。')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
