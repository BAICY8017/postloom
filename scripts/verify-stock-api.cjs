const assert = require('node:assert/strict')
const path = require('node:path')
const fs = require('node:fs')
const web = path.resolve(__dirname, '../apps/web')
const ts = require(path.join(web, 'node_modules/typescript'))
require.extensions['.ts'] = (module, filename) => module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText, filename)
const { stockVideoUrl, fetchStockJson } = require(path.join(web, 'lib/video/stock-api.ts'))
async function main() {
  assert.equal(stockVideoUrl(123), 'https://api.pexels.com/v1/videos/videos/123')
  for (const id of [0, -1, 1.5, '123', NaN]) assert.throws(() => stockVideoUrl(id))
  for (const [status, message] of [[401, '授权失败'], [403, '授权失败'], [404, '读取视频详情失败'], [429, '额度'], [500, '读取视频详情失败']]) {
    global.fetch = async () => new Response('', { status })
    await assert.rejects(fetchStockJson(stockVideoUrl(123), 'test-only', '读取视频详情'), new RegExp(message))
  }
  global.fetch = async () => { throw new Error('do not expose upstream details') }
  await assert.rejects(fetchStockJson(stockVideoUrl(123), 'test-only', '读取视频详情'), /网络异常/)
  global.fetch = async () => new Response('not json')
  await assert.rejects(fetchStockJson(stockVideoUrl(123), 'test-only', '读取视频详情'), /无效数据/)
  global.fetch = async (url) => { assert.equal(url, stockVideoUrl(123)); return Response.json({ id: 123, video_files: [] }) }
  assert.equal((await fetchStockJson(stockVideoUrl(123), 'test-only', '读取视频详情')).id, 123)
  console.log('详情路径、编号校验、授权、限流、缺失素材、服务异常、网络错误与成功返回验证通过')
}
main().catch(error => { console.error(error); process.exitCode = 1 })
