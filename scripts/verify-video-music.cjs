const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const web = path.resolve(__dirname, '../apps/web')
const ts = require(path.join(web, 'node_modules/typescript'))
const compiled = ts.transpileModule(fs.readFileSync(path.join(web, 'lib/video/music.ts'), 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
// 只测署名变换，不连接生产数据库。
const output = { exports: {} }
new Function('require', 'module', 'exports', compiled)(() => ({}), output, output.exports)
const { CURATED_MUSIC, musicCredit, withMusicCredit } = output.exports
const first = musicCredit(CURATED_MUSIC[0]), second = musicCredit(CURATED_MUSIC[1])
const caption = withMusicCredit('Travel slowly.', first)
assert.match(caption, /Carefree/)
assert.match(caption, /creativecommons.org\/licenses\/by\/4.0/)
assert.equal(withMusicCredit(caption, first), caption)
assert.equal(withMusicCredit(caption, ''), 'Travel slowly.')
assert.doesNotMatch(withMusicCredit(caption, second), /Carefree/)
assert.match(withMusicCredit(caption, second), /Clean Soul/)
assert.ok(withMusicCredit('x'.repeat(2200), first).length <= 2200)
console.log('音乐署名：添加、幂等、换曲、移除与正文长度验证通过')
