// 非中文海报同样要按词换行；标题不应出现「quie / ter」式截词。
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const web = path.resolve(__dirname, '../apps/web'), ts = require(path.join(web, 'node_modules/typescript'))
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, f)
const { layoutTitle } = require(path.join(web, 'lib/render/typeset.ts'))
for (const title of ['Discover the quieter side of Kyoto', 'A relaxed family holiday in Japan', 'Unforgettable autumn journeys', 'Découvrez les couleurs de Kyoto', 'Travel beyond the ordinary', 'Tell Us Your Family’s Natural Pace', "Find Your Family's Natural Pace", "Don't Rush Your Kyoto Day"]) {
  const result = layoutTitle(title, 8.6, 3)
  assert.equal(result.lines.join(' '), title)
  assert(result.lines.every(line => line === line.trim()))
  assert(result.lines.length <= 3)
  assert(result.lines.every(line => !/^['’]/u.test(line) && !/['’]$/u.test(line)))
}
for (const title of ['带父母出行，别把远方走成赶路', '秋日京都，留一點時間給自己', '车门一关，赶路就到此为止']) {
  const { lines } = layoutTitle(title, 8.6, 3)
  assert.equal(lines.join(''), title)
  assert(lines.every(line => !/^[，。、：；！？]/u.test(line)))
  assert(lines.every(line => line.length >= 3))
}
console.log('标题排版通过：英文/重音西文按词换行、原文完整、无首尾空白及简繁中文不留孤字。')
