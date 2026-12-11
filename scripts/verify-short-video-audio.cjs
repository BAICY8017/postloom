// 检查真实渲染函数的媒体下载、时长、音轨映射和上传路径；编码进程替身不代替真实 FFmpeg 验收。
const fs = require('node:fs'), path = require('node:path'), Module = require('node:module'), assert = require('node:assert/strict'), { EventEmitter } = require('node:events')
const web = path.resolve(__dirname, '../apps/web'), ts = require(path.join(web, 'node_modules/typescript'))
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, f)
const commands = [], uploads = [], downloads = []
let logo = false
const original = Module._load
Module._load = function(req, parent, main) {
  if (req === 'node:child_process') return { spawn: (binary, args) => {
    assert.equal(binary, 'ffmpeg'); commands.push(args)
    const child = new EventEmitter(); child.stderr = new EventEmitter()
    process.nextTick(() => { fs.writeFileSync(args.at(-1), '编码替身'); child.emit('close', 0) })
    return child
  } }
  if (req === '../refdata') return { brandConfig: async () => ({ logoLight: logo ? 'logo' : '' }) }
  if (req === '../r2') return { loadR2Config: async () => ({}), presignDownload: async (_cfg, key) => `https://fixture.test/${key}`, renderKey: (tenant, project, file) => `tenant/${tenant}/${project}/${file}`, putObject: async (_cfg, key, buffer, type) => { assert(buffer.length); uploads.push({ key, type }) } }
  if (req === '../video/media') return { downloadMedia: async (url, file, limit) => { assert.equal(limit, 50 * 1024 * 1024); downloads.push(url); fs.writeFileSync(file, '测试音频') } }
  return original.call(this, req, parent, main)
}
global.fetch = async () => new Response('本地素材')
const { renderShortVideo } = require(path.join(web, 'lib/render/short-video.ts'))
async function main() {
  for (const [duration, musicKey, withLogo] of [[30, 'tenant/a/one.mp3', false], [60, 'tenant/a/two.mp3', true], [30, undefined, false]]) {
    logo = withLogo
    await renderShortVideo({ tenantId: 'a', projectId: 'p', assets: [{ key: 'image', type: 'image/jpeg' }], plan: [{ media_index: 0, seconds: duration, title: 'Trip', subtitle: 'Travel', body: 'Slowly' }], language: 'en', musicKey })
    const mux = commands.findLast(cmd => cmd.at(-1).endsWith('with-music.mp4'))
    assert.equal(mux[mux.indexOf('-t') + 1], String(duration)); assert(mux.includes('0:v:0') && mux.includes('1:a:0'))
    assert.equal(mux[mux.indexOf('-c:v') + 1], 'copy'); assert.equal(mux[mux.indexOf('-c:a') + 1], 'aac')
    assert(mux.includes(`volume=0.5,afade=t=in:d=1.2,afade=t=out:st=${duration - 2.4}:d=2.4`))
    assert.equal(mux.includes('-stream_loop'), !!musicKey); assert.equal(mux.includes('anullsrc=channel_layout=stereo:sample_rate=48000'), !musicKey)
    const video = uploads.at(-2); assert.equal(video.type, 'video/mp4')
  }
  assert.deepEqual(downloads, ['https://fixture.test/tenant/a/one.mp3', 'https://fixture.test/tenant/a/two.mp3'])
  console.log('通过：短视频30/60秒、音乐循环/截取、AAC音轨/静音回退、淡入淡出、音量、含Logo路径与成片上传（编码命令替身）。')
}
main().catch(e => { console.error(e); process.exitCode = 1 })
