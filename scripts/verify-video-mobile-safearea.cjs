// 成片在浏览器里完整不代表手机上可读；直接检查透明文字层，避免回退到导航和正文覆盖区。
const fs = require('node:fs'), path = require('node:path'), assert = require('node:assert/strict')
const web = path.resolve(__dirname, '../apps/web'), ts = require(path.join(web, 'node_modules/typescript'))
require.extensions['.ts'] = (m, f) => m._compile(ts.transpileModule(fs.readFileSync(f, 'utf8'), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText, f)
process.chdir(web)
const sharp = require(path.join(web, 'node_modules/sharp'))
const { posterOverlay, coverOverlay, scrimOverlay } = require(path.join(web, 'lib/video/render.ts'))
const cases = [
  { language: 'en', title: 'Perth: South or North?', subtitle: 'Plan extra road time', body: 'Allow more driving time in the north. Kalbarri is not a day trip from Perth.' },
  { language: 'zh-TW', title: '珀斯南線，還是北線？', subtitle: '先選風景，再排行程', body: '北線需要預留更多車程，不適合把珀斯到卡爾巴里安排為當天往返。' },
]
async function check(png, name) {
  const { data, info } = await sharp(png).ensureAlpha().raw().toBuffer({ resolveWithObject: true })
  let minX = 1080, minY = 1920, maxX = 0, maxY = 0
  for (let y = 0; y < info.height; y++) for (let x = 0; x < info.width; x++) if (data[(y * info.width + x) * info.channels + 3] > 24) {
    minX = Math.min(minX, x); maxX = Math.max(maxX, x); minY = Math.min(minY, y); maxY = Math.max(maxY, y)
  }
  assert(minX >= 100 && maxX <= 860, `${name} 进入侧边裁切或互动栏：${minX},${maxX}`)
  assert(minY >= 250 && maxY <= 1390, `${name} 进入顶部导航或底部说明区：${minY},${maxY}`)
}
;(async () => {
  for (const style of ['editorial', 'cinema', 'frame']) for (const c of cases) {
    const scene = { ...c, media_index: 0, start: 0, seconds: 6, focus: 'center' }
    await check(await posterOverlay(scene, style, c.language, 0), `${style}/${c.language}/分幕`)
    for (const position of ['top', 'center']) await check(await coverOverlay({ source_key: '', start: 0, title: c.title, subtitle: c.subtitle, position, focus: 'center', batch: 0 }, style, c.language), `${style}/${c.language}/片头/${position}`)
  }
  for (const style of ['editorial','cinema']) {
    const {data,info}=await sharp(await scrimOverlay(style,'zh-TW')).ensureAlpha().raw().toBuffer({resolveWithObject:true})
    for (const y of [1080,1160,1240]) assert(data[(y*info.width+500)*info.channels+3]>=153, `${style} 正文区域未获得足够压暗：${y}`)
  }
  console.log('三种版式、繁中英文、分幕和两种片头位置的手机可读范围检查通过')
})().catch(e => { console.error(e); process.exitCode = 1 })
