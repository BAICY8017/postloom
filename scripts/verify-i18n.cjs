// 界面翻译的匹配规则：整句、带变量的句式、拼接句兜底，以及不误伤运营自己写的内容。
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const web = path.resolve(__dirname, '../apps/web')
const ts = require(path.join(web, 'node_modules/typescript'))
require.extensions['.ts'] = (mod, file) => mod._compile(ts.transpileModule(fs.readFileSync(file, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, file)
const { createTranslator, normalizeLocale, LOCALES } = require(path.join(web, 'lib/i18n/translate.ts'))

const t = createTranslator({
  s: { '保存': 'Save', '素材库': 'Material library', '建立': 'Create ', '咨询入口': ' entry', '发布': 'Publish', '个': 'items' },
  p: { '已启用 {0} 个': '{0} enabled', '第 {0} 页，共 {1} 页': 'Page {0} of {1}', '打开{0}': 'Open {0}' },
})
assert.equal(t('保存'), 'Save')
assert.equal(t('  保存 '), '  Save ', '首尾空白是排版的一部分')
assert.equal(t('已启用 3 个'), '3 enabled')
assert.equal(t('第 2 页，共 9 页'), 'Page 2 of 9')
assert.equal(t('打开素材库'), 'Open Material library', '变量本身是界面词时一并翻译')
assert.equal(t('建立Instagram咨询入口'), 'Create Instagram entry', '代码里拼接出来的句子按词条逐段替换')
assert.equal(t('京都发布会回顾'), '京都发布会回顾', '只覆盖一部分汉字的是用户内容，不能动')
assert.equal(t('Hello 123'), 'Hello 123')
{
  const strict = createTranslator({ s: { '视频': 'Video', '生成': 'Generate', '素材': 'Materials' }, p: { '视频{0}': 'Video {0}', '生成{0}': 'Generate {0}', '{0} 人': '{0} people', '已将「{0}」恢复到工作台': '"{0}" restored to Today' } })
  assert.equal(strict('视频脚本初稿'), '视频脚本初稿', '短句式不能拆开运营写的标题')
  assert.equal(strict('生成素材'), 'Generate Materials', '变量是界面词时短句式照常生效')
  assert.equal(strict('3 人'), '3 people')
  assert.equal(strict('北海道 人'), '北海道 人')
  assert.equal(strict('已将「京都笔记」恢复到工作台'), '"京都笔记" restored to Today', '静态文字足够多的句式可以带用户内容')
  const long = '张图 '.repeat(6000)
  const started = Date.now(); assert.equal(strict(long), long); assert(Date.now() - started < 200, '超长文本直接跳过')
}
assert.equal(normalizeLocale('zh-Hant-TW'), 'zh-TW'); assert.equal(normalizeLocale('zh'), 'zh-CN')
assert.equal(normalizeLocale('ja-JP'), 'ja'); assert.equal(normalizeLocale('fr'), null)

// 每种语言的词典都要能加载，且句式的占位符齐全。
const source = JSON.parse(fs.readFileSync(path.join(web, 'lib/i18n/source.json'), 'utf8'))
for (const { code } of LOCALES) {
  if (code === 'zh-CN') continue
  const dictionary = JSON.parse(fs.readFileSync(path.join(web, 'public/i18n', code + '.json'), 'utf8'))
  const translate = createTranslator(dictionary)
  for (const key of source.p) {
    for (const slot of key.match(/\{\d+\}/g) || []) assert(dictionary.p[key]?.includes(slot), `${code} 句式缺占位符：${key}`)
  }
  assert.notEqual(translate('保存'), '', code)
}
console.log('界面翻译通过：整句、句式变量、拼接句兜底、用户内容不误伤、语言识别及各语言词典占位符。')
