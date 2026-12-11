// 不联网、不写业务数据；验证慢连接、固定来源及下载大小限制。
const fs = require('node:fs'), os = require('node:os'), path = require('node:path'), Module = require('node:module'), assert = require('node:assert/strict')
const { Readable } = require('node:stream'), { EventEmitter } = require('node:events')
const web = path.resolve(__dirname, '../apps/web'), ts = require(path.join(web, 'node_modules/typescript'))
let mode = 'ok', captured
const original = Module._load
Module._load = function (request, parent, main) {
  if (request === 'node:https') return { get(url, options, callback) {
    captured = { url, options }
    const request = new EventEmitter()
    process.nextTick(() => {
      if (mode === 'connection') return request.emit('error', new Error('network'))
      const response = Readable.from([Buffer.from('music')])
      response.statusCode = mode === 'redirect' ? 302 : 200
      callback(response)
    })
    return request
  } }
  return original.call(this, request, parent, main)
}
const filename = path.join(web, 'lib/video/music-download.ts'), compiled = new Module(filename, module)
compiled.filename = filename; compiled.paths = module.paths
compiled._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, filename)
const { downloadRecommendedMusic } = compiled.exports
async function main() {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'music-download-')), target = path.join(folder, 'track.mp3')
  try {
    await downloadRecommendedMusic('Easy Lemon.mp3', target)
    assert.equal(fs.readFileSync(target, 'utf8'), 'music')
    assert.equal(captured.url, 'https://www.incompetech.com/music/royalty-free/mp3-royaltyfree/Easy%20Lemon.mp3')
    assert.equal(captured.options.family, 4); assert(captured.options.signal instanceof AbortSignal)
    await assert.rejects(() => downloadRecommendedMusic('track.mp3', target, 2), /音乐文件过大/)
    mode = 'redirect'; await assert.rejects(() => downloadRecommendedMusic('track.mp3', target), /读取推荐音乐失败/)
    mode = 'connection'; await assert.rejects(() => downloadRecommendedMusic('track.mp3', target), /network/)
    console.log('通过：音乐官网固定来源、IPv4、整体超时信号、完整下载、大小上限、非200及连接错误。')
  } finally { fs.rmSync(folder, { recursive: true, force: true }) }
}
main().catch(error => { console.error(error); process.exitCode = 1 })
