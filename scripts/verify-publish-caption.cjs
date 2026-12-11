// 纯离线验收，不调用 AI、不连接数据库、不发送平台帖子。
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const web = path.resolve(__dirname, '../apps/web'), ts = require(path.join(web, 'node_modules/typescript'))
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
}).outputText, file)
const { composePublishCaption: compose, captionContactUrl, confirmedProfileLink } = require(path.join(web, 'lib/contact-cta.ts'))
const { xCaptionLength } = require(path.join(web, 'lib/contact-cta.ts'))
const { splitCaptionHashtags } = require(path.join(web, 'lib/hashtags.ts'))
const { postizFailureMessage } = require(path.join(web, 'lib/postiz-failure.ts'))
const contact = 'https://linktr.ee/example.brand'
const input = {
  caption: `Osaka in autumn, beyond the usual 🍁\n\nA slower autumn journey.\n\n#OsakaTravel #JapanAutumn #MinooPark #Katsuoji#JapanCustomTravel #PrivateTour\n\nPlan your trip: ${contact}`,
  hashtags: ['OsakaTravel', 'JapanAutumn', 'CustomTravel', 'PrivateTour', 'HiddenJapan'],
  platform: 'instagram', language: 'en', hashtagLimit: 5, limit: 2200,
}
const ig = compose(input)
assert(ig.startsWith('Osaka in autumn')); assert(ig.includes('DM us')); assert(!ig.includes('link in our bio'))
assert.equal(ig.split(contact).length - 1, 1); assert(ig.endsWith(contact)); assert.equal((ig.match(/#OsakaTravel/g) || []).length, 1)
assert.equal((ig.match(/#[\p{L}\p{N}_]+/gu) || []).length, 5)
assert.equal(compose({ ...input, caption: ig }), ig)
assert.equal(captionContactUrl(input.caption), contact)
const { withContact } = require(path.join(web, 'lib/video/options.ts'))
const master = withContact(input.caption, contact, 'en')
// 现行前缀和早期版本写入的旧前缀都要认得：旧正文里还留着旧前缀，认不出就会重复追加联系行。
for (const label of ['Contact us', '联系我们', '聯絡我們', 'お問い合わせ', 'Plan your trip', '行程咨询', '行程諮詢', '旅のご相談']) {
  const existing = `Product update.\n\n${label}: ${contact}`
  assert.equal(captionContactUrl(existing), contact, `${label} 的联系网址应被识别`)
  const published = compose({ ...input, caption: existing, hashtags: [] })
  assert.equal(published.split(contact).length - 1, 1, `${label} 不能让联系网址重复`)
  assert(!published.includes(`${label}: ${contact}`), `${label} 的旧联系行应被替换`)
  assert.equal(withContact(existing, contact, 'en').split(contact).length - 1, 2, `${label} 的旧联系行不能在母文案里叠加`)
  assert.equal(captionContactUrl(`✉️ ${label}\n${contact}\n\nProduct update.`), contact, `${label} 的分行写法应被识别`)
}
assert.equal(master.split(contact).length - 1, 2)
assert.equal(withContact(master, contact, 'en'), master)
assert.equal(captionContactUrl(master), contact)
for (const platform of ['instagram', 'youtube', 'tiktok', 'facebook']) {
  const output = compose({ ...input, caption: master, platform })
  assert.equal(output.split(contact).length - 1, 1)
  assert(output.startsWith('Osaka in autumn'))
  assert(output.endsWith(contact))
  assert.equal(compose({ ...input, caption: output, platform }), output)
}
const verified = { contactProfileUrl: contact, contactProfileHandle: '@EXAMPLEBRAND' }
assert.equal(confirmedProfileLink(verified, 'examplebrand'), contact)
assert.equal(confirmedProfileLink(verified, 'another'), '')
assert(compose({ ...input, profileUrl: contact }).includes('link in our bio'))
assert(!compose({ ...input, profileUrl: 'https://example.com' }).includes('link in our bio'))
assert(compose({ ...input, platform: 'youtube', profileUrl: contact }).includes('channel profile'))
assert(compose({ ...input, platform: 'youtube' }).includes('copy this URL'))
assert(compose({ ...input, platform: 'facebook' }).includes(contact))
assert(!compose({ ...input, includeContact: false, caption: 'Travel only.' }).includes('✉️'))
assert(!compose({ ...input, caption: 'Product update.' }).includes('https://'), '没有配置联系链接时不能自动加入其他品牌的网址')
assert(compose({ ...input, language: 'zh-TW' }).includes('私訊'))
assert(compose({ ...input, language: 'ja' }).includes('DM'))
// 非日本线路经过预览、导出、发布的共同出口时不能串入固定目的地或私信口令。
for (const language of ['zh-CN', 'zh-TW', 'ja', 'en']) {
  for (const platform of ['instagram', 'youtube', 'tiktok', 'xiaohongshu']) {
    for (const profileUrl of ['', contact]) {
      const args = { ...input, caption: 'Perth: Busselton or Kalbarri?', hashtags: ['PerthTravel'], language, platform, contactUrl: contact, profileUrl }
      const output = compose(args)
      assert(!/Japan|日本/i.test(output), `${platform}/${language} 联系引导不能写死目的地`)
      assert(output.includes(args.caption)); assert(output.includes('#PerthTravel'))
      assert.equal(output.split(contact).length - 1, 1)
      assert(output.startsWith('Perth:'))
      assert.equal(compose({ ...args, caption: output }), output)
    }
  }
}
assert.deepEqual(splitCaptionHashtags('Visit #大阪#京都#Tokyo. C# https://example.com/#map'), {
  caption: 'Visit . C# https://example.com/#map', hashtags: ['大阪', '京都', 'Tokyo'],
})
assert.deepEqual(splitCaptionHashtags('[#Osaka](https://www.instagram.com/explore/tags/osaka/) #osaka'), {caption:'',hashtags:['Osaka']})
const credit = '[Music credit]\n"Carefree" — Kevin MacLeod. https://incompetech.com/music/royalty-free/index.html?isrc=USUAN1400037 · CC BY 4.0: https://creativecommons.org/licenses/by/4.0/ · Edited.'
assert.throws(() => compose({ ...input, caption: 'A'.repeat(2500) + '\n\n' + credit, limit: 500 }), /正文超出平台字数限制/)
assert.throws(() => compose({ ...input, caption: credit, limit: 40 }), /音乐授权/)
assert(!compose({ ...input, hashtagLimit: 0 }).includes('#'))
for (const language of ['zh-CN', 'zh-TW', 'ja', 'en']) {
  const args = { ...input, platform: 'x', language, contactUrl: contact, caption: '京都旅行🍁', hashtags: ['京都旅行', 'Japan'], limit: 280 }
  const output = compose(args)
  assert(xCaptionLength(output) <= 280, 'X 必须计算中文、表情、标签及末尾联系网址的总预算')
  assert(output.includes('京都')); assert(output.endsWith(contact))
  assert.equal(output.split(contact).length - 1, 1)
  assert.equal(compose({ ...args, caption: output }), output)
}
assert.equal(xCaptionLength('中文ab'), 6)
assert.equal(xCaptionLength('https://a.co'), 23)
assert.throws(() => compose({ ...input, platform: 'x', limit: null, caption: '中'.repeat(300) }), /正文超出平台字数限制/)
assert.throws(() => compose({ ...input, platform: 'x', limit: 100, includeContact: false, caption: '中'.repeat(300) }), /正文超出平台字数限制/)
const post = { id: 'p1', state: 'ERROR', integration: {providerIdentifier:'tiktok'}, publishDate:'2026-09-25T03:46:00Z' }
const n = [{content:'An error occurred while posting on tiktok: App not approved for public posting, contact support',createdAt:'2026-09-25T03:46:13Z'}]
assert(postizFailureMessage(post,n).includes('同期通知')); assert(postizFailureMessage(post,n).includes('审核'))
assert(!postizFailureMessage({...post, integration:{providerIdentifier:'instagram'}},n).includes('审核'))
assert(!postizFailureMessage({...post,publishDate:'2026-08-25T03:46:00Z'},n).includes('审核'))
assert(postizFailureMessage({...post,error:'Please re-authenticate your YouTube account'}).includes('YouTube 授权已失效'))
assert(!postizFailureMessage({...post,error:'secret=NEVER_RETURN_THIS'}).includes('NEVER_RETURN_THIS'))
console.log('标签单一出口、相邻/中文/Markdown 标签、CTA 幂等、主页面确认与账号绑定、关闭引流、音乐许可保留、字数上限、错误脱敏及同期通知边界通过。')

