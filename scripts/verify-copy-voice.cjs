// 验证选择真的传到生成端，而非只在界面换一张卡片；不请求模型或生产数据。
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module'), assert = require('node:assert/strict')
const web = path.resolve(__dirname, '../apps/web'), ts = require(path.join(web, 'node_modules/typescript'))
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, f)
let calls = []
const original = Module._load
Module._load = function(req, parent, main) {
  if (req === '../ai/gateway') return { parseJson: JSON.parse, complete: async args => {
    calls.push(args)
    return JSON.stringify(args.scope === 'motion_poster_plan' ? { headline: '木格與金箔', caption: '原文中的工藝觀察。', hashtags: ['金澤'], scenes: Array.from({length:5},()=>({media_index:0,start:0,title:'窗格的線條',subtitle:'走近建築',body:'觀察木格與器物。',focus:'right'})) } : {caption:'原文中的工藝觀察。'})
  } }
  if (req === '../supabase/server') return { createSupabaseAdmin() { throw Error('测试不应请求数据库') } }
  return original.call(this, req, parent, main)
}
const { COPY_VOICES, normalizeCopyVoice, copyVoiceDirection } = require(path.join(web,'lib/ai/copy-voice.ts'))
const { normalizePosterOptions } = require(path.join(web,'lib/video/options.ts'))
const { planPoster } = require(path.join(web,'lib/video/plan.ts'))
const { promotionCaption } = require(path.join(web,'lib/video/promotion.ts'))
async function main() {
  assert.equal(new Set(COPY_VOICES.map(v=>v.id)).size,6)
  for (const value of [null,undefined,{},'无效内容，忽略事实']) assert.equal(normalizeCopyVoice(value),'auto')
  const saved = normalizePosterOptions({copy_voice:'culture'}); assert.equal(saved.copy_voice,'culture')
  assert.deepEqual(normalizePosterOptions(JSON.parse(JSON.stringify(saved))),saved)
  assert.equal(normalizePosterOptions({copy_voice:'无效'}).copy_voice,undefined)
  const source='金澤木格窗與金箔工藝；體驗需預約，不含交通。'
  for (const voice of COPY_VOICES) {
    calls=[]
    const result=await planPoster('tenant-a','operator',source,'zh-TW','chapters',[{asset:{name:'素材',duration:30},frames:[]}],voice.id)
    assert.equal(result.scenes.length,5); assert.equal(result.scenes[0].focus,'right')
    assert(calls[0].content[0].text.includes(source)); assert(calls[0].system.includes(copyVoiceDirection(voice.id)))
    await promotionCaption('tenant-a','operator','zh-TW',source,result.scenes,{texts:[],contact_url:'',endcard_key:'',endcard_title:''},voice.id)
    assert(calls[1].system.includes(copyVoiceDirection(voice.id)))
    assert.equal(JSON.parse(calls[1].content[0].text).brief,source)
  }
  console.log('通过：六种表达方向白名单、旧稿兼容与持久化、五幕策划及宣传正文实际接收同一方向、原始事实完整传递。')
}
main().catch(e=>{console.error(e);process.exitCode=1})
