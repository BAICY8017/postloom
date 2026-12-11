// 从源码抽取界面中文文案，生成待翻译清单 apps/web/lib/i18n/source.json。
// 运行：node scripts/i18n-extract.cjs          （只更新清单）
//       node scripts/i18n-extract.cjs --check  （清单或词典缺词条时以非零退出，供 CI 用）
// 词典 apps/web/public/i18n/<语言>.json 由翻译者对照清单维护；键是中文原文。
const fs = require('node:fs')
const path = require('node:path')
const web = path.resolve(__dirname, '../apps/web')
const ts = require(path.join(web, 'node_modules/typescript'))
const HAN = /[㐀-鿿]/
// 提示词和成品渲染里的中文是给模型或印在图上的，不是界面文案。
const SKIP_DIRS = ['lib/ai/prompts', 'lib/i18n', 'node_modules', '.next']
const LONG = 300

function files(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name)
    const rel = path.relative(web, full)
    if (SKIP_DIRS.some(skip => rel === skip || rel.startsWith(skip + path.sep))) continue
    if (entry.isDirectory()) files(full, out)
    else if (/\.tsx?$/.test(entry.name) && !entry.name.endsWith('.d.ts')) out.push(full)
  }
  return out
}

const sentences = new Set(), patterns = new Set()
const clean = text => text.replace(/\s*\n\s*/g, ' ').trim()
function add(text) {
  const value = clean(text)
  // 含换行的长段落基本是提示词，交给模型的话不翻译。
  if (!value || !HAN.test(value) || value.length > LONG) return
  sentences.add(value)
}
// 这些目录里的中文绝大多数是提示词或印到成品上的字；只有抛给界面的报错需要翻译。
const ERRORS_ONLY = ['lib/ai/', 'lib/render/', 'lib/video/plan.ts', 'lib/video/promotion.ts', 'lib/materials/suggest-refs.ts']
const inError = node => { for (let n = node.parent; n; n = n.parent) if ((ts.isNewExpression(n) || ts.isCallExpression(n)) && /Error$/.test(n.expression.getText())) return true; return false }
function visit(node, source) {
  if (source.errorsOnly && (ts.isJsxText(node) || ts.isStringLiteralLike(node) || ts.isTemplateExpression(node)) && !inError(node)) return
  if (ts.isJsxText(node)) add(node.text)
  else if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    // import 路径、类型字面量里不会有中文，无需特判。
    if (!/\n/.test(node.text) || node.text.length <= LONG) add(node.text)
  } else if (ts.isTemplateExpression(node)) {
    let text = node.head.text, index = 0
    for (const span of node.templateSpans) text += `{${index++}}` + span.literal.text
    const value = clean(text)
    if (HAN.test(value) && value.length <= LONG && !/\n/.test(text)) {
      patterns.add(value)
      // 变量之间的固定片段也单独收一份，供拼接句兜底。
      for (const piece of [node.head.text, ...node.templateSpans.map(span => span.literal.text)]) {
        const part = piece.replace(/^[\s:：，,。.（）()·\-—/|]+|[\s:：，,。.（）()·\-—/|]+$/g, '')
        if (part.length >= 2) add(part)
      }
    }
  }
  ts.forEachChild(node, child => visit(child, source))
}
for (const file of [...files(path.join(web, 'app')), ...files(path.join(web, 'lib')), path.join(web, 'middleware.ts')]) {
  const code = fs.readFileSync(file, 'utf8')
  if (!HAN.test(code)) continue
  const source = ts.createSourceFile(file, code, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
  const rel = path.relative(web, file).split(path.sep).join('/')
  source.errorsOnly = ERRORS_ONLY.some(prefix => rel.startsWith(prefix))
  visit(source, source)
}
// 新工作区的初始数据（配置项名称、文案栏目、内置版式等）以中文写入数据库后原样显示，
// 源码里抽不到，单独登记在 seed-strings.json；改了 seed_workspace() 里的文字要同步这里。
for (const item of JSON.parse(fs.readFileSync(path.join(web, 'lib/i18n/seed-strings.json'), 'utf8'))) if (HAN.test(item)) sentences.add(clean(item))
const source = { s: [...sentences].sort(), p: [...patterns].sort() }
const target = path.join(web, 'lib/i18n/source.json')
const check = process.argv.includes('--check')
const text = JSON.stringify(source, null, 1) + '\n'
if (check) {
  let failed = false
  if (!fs.existsSync(target) || fs.readFileSync(target, 'utf8') !== text) { console.error('文案清单已过期，请运行 node scripts/i18n-extract.cjs'); failed = true }
  for (const locale of ['zh-TW', 'en', 'ja']) {
    const dictionary = JSON.parse(fs.readFileSync(path.join(web, 'public/i18n', locale + '.json'), 'utf8'))
    const missing = [...source.s.filter(key => !(key in dictionary.s)), ...source.p.filter(key => !(key in dictionary.p))]
    // 句式译文必须保留全部占位符，否则变量会丢。
    const broken = source.p.filter(key => key in dictionary.p &&
      (key.match(/\{\d+\}/g) || []).some(slot => !dictionary.p[key].includes(slot)))
    if (missing.length || broken.length) {
      failed = true
      console.error(`${locale}：缺 ${missing.length} 条，占位符不全 ${broken.length} 条`, [...missing, ...broken].slice(0, 5))
    }
  }
  process.exit(failed ? 1 : 0)
}
fs.writeFileSync(target, text)
console.log(`整句 ${source.s.length} 条，句式 ${source.p.length} 条 → ${path.relative(process.cwd(), target)}`)
