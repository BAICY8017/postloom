// 用真实编码器验证循环短素材、多素材、音轨和三种版式，避免只测 JSON 就把坏 MP4 上线。
const path = require('node:path')
const fs = require('node:fs')
const os = require('node:os')
const assert = require('node:assert/strict')
const web = path.resolve(__dirname, '../apps/web')
const ts = require(path.join(web, 'node_modules/typescript'))
require.extensions['.ts'] = (module, filename) => {
  module._compile(ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText, filename)
}
process.chdir(web)
const { mediaCommand } = require(path.join(web, 'lib/video/media.ts'))
const { posterOverlay, renderPosterVideo, renderPosterCover } = require(path.join(web, 'lib/video/render.ts'))
const { normalizeCover, coverCandidates } = require(path.join(web, 'lib/video/cover.ts'))
const { validateScenes } = require(path.join(web, 'lib/video/types.ts'))
const { normalizePosterOptions, posterTimeline, withContact, contactUrl } = require(path.join(web, 'lib/video/options.ts'))
const { composePublishCaption } = require(path.join(web, 'lib/contact-cta.ts'))

async function main() {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'motion-poster-qa-'))
  const source = path.join(work, 'source.mp4')
  await mediaCommand('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'testsrc2=size=720x1280:rate=30', '-t', '2', '-c:v', 'libx264', '-preset', 'ultrafast', source])
  const still = path.join(work, 'still.jpg')
  await mediaCommand('ffmpeg', ['-v', 'error', '-y', '-i', source, '-frames:v', '1', still])
  const music = path.join(work, 'tone.wav')
  await mediaCommand('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'sine=frequency=220:duration=3', music])
  const media = [
    { asset: { key: 'test-video', name: '短素材', type: 'video/mp4', duration: 2, size: 1 }, path: source, frames: [] },
    { asset: { key: 'test-image', name: '图片', type: 'image/jpeg', duration: 30, size: 1 }, path: still, frames: [] },
  ]
  const scenes = Array.from({ length: 5 }, (_, i) => ({ media_index: i % 2, start: i * 0.1, seconds: 6,
    title: '京都，慢一点', subtitle: '把一天留给一条街', body: '不急着赶往下一个景点，走累了就坐下来喝杯茶。', focus: ['left', 'center', 'right'][i % 3] }))
  assert(validateScenes(scenes, media.map((m) => m.asset)))
  assert(!validateScenes(scenes.slice(0, 4), media.map((m) => m.asset)))
  assert(!validateScenes([{ ...scenes[0], start: -1 }, ...scenes.slice(1)], media.map((m) => m.asset)))
  for (const endcard of ['off', 'brand']) for (const transition of ['none', 'soft', 'lively']) {
    const options = normalizePosterOptions({ endcard, transition, transition_seed: 42 })
    const timeline = posterTimeline(scenes, options)
    assert.equal(timeline.reduce((n, p) => n + p.frames, 0), 900)
    assert.deepEqual(timeline, posterTimeline(scenes, options))
    assert.equal(timeline.at(-1).duration, endcard === 'off' ? 6 : 3)
    const withIntro = posterTimeline(scenes, options, true)
    assert.equal(withIntro.reduce((n, p) => n + p.frames, 0), 900)
    assert.equal(withIntro[0].frames, 60)
    if (endcard !== 'off') assert.equal(withIntro.at(-1).frames, 90)
  }
  assert.equal(posterTimeline(scenes.map(s => ({ ...s, media_index: 0 })), normalizePosterOptions({})).every(t => t.effect === 'cut'), true)
  assert.throws(() => contactUrl('javascript:alert(1)'))
  assert.throws(() => contactUrl('https://user:pass@example.com'))
  assert.equal(withContact('Travel', '', 'en'), 'Travel')
  assert.equal(withContact(withContact('Travel', 'https://example.com/', 'en'), 'https://example.com/', 'en'), withContact('Travel', 'https://example.com/', 'en'))
  assert(!composePublishCaption({ caption: '旅行笔记', hashtags: ['京都'], platform: 'tiktok', language: 'zh-CN', includeContact: false }).includes('WhatsApp'))
  assert.throws(() => normalizeCover({ source_key: 'foreign' }, media.map(m => m.asset)))
  assert.throws(() => normalizeCover({ start: NaN }))
  assert.throws(() => normalizeCover({ start: -1 }))
  const selectedCover = normalizeCover({ source_key: 'test-video', start: 1.5, title: 'Kyoto at your own pace' }, media.map(m => m.asset))
  assert.equal(coverCandidates(selectedCover, media.map(m => m.asset)).length, 3)
  assert.notDeepEqual(coverCandidates(selectedCover, media.map(m => m.asset)), coverCandidates({ ...selectedCover, batch: 1 }, media.map(m => m.asset)))
  for (const [style, language] of [['editorial', 'zh-CN'], ['frame', 'en'], ['cinema', 'ja']]) {
    const localized = scenes.map((s) => ({ ...s, ...(language === 'en' ? { title: 'Kyoto, at your own pace', subtitle: 'A whole day for one quiet street', body: 'Leave room for a quiet walk, a small cafe, and the moments you did not plan.' } : language === 'ja' ? { title: '京都を、ゆっくり。', subtitle: '一日を、ひとつの通りに', body: '次の目的地を急がず、歩き疲れたらお茶を一杯。' } : {}) }))
    fs.writeFileSync(path.join(work, `${style}-overlay.png`), await posterOverlay(localized[0], style, language, 0))
    const options = normalizePosterOptions({ transition: style === 'editorial' ? 'none' : style === 'frame' ? 'soft' : 'lively', endcard: style === 'frame' ? 'brand' : 'off', transition_seed: 12 })
    const cover = { ...selectedCover, title: localized[0].title, subtitle: localized[0].subtitle, position: style === 'cinema' ? 'center' : 'top', focus: style === 'frame' ? 'right' : 'center' }
    fs.writeFileSync(path.join(work, `${style}-cover-preview.jpg`), await renderPosterCover({ media, cover, style, language, work }))
    const output = await renderPosterVideo({ media, scenes: localized, style, language, work, musicPath: style === 'frame' ? music : undefined, options, endcardPath: style === 'frame' ? still : undefined, cover })
    fs.writeFileSync(path.join(work, `${style}.mp4`), output.video)
    fs.writeFileSync(path.join(work, `${style}.jpg`), output.cover)
    const probe = JSON.parse(await mediaCommand('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', path.join(work, `${style}.mp4`)]))
    assert.equal(Number(probe.streams.find(s => s.codec_type === 'video').nb_frames), 900)
    await mediaCommand('ffmpeg', ['-v', 'error', '-i', path.join(work, `${style}.mp4`), '-f', 'null', '-'])
    console.log(`${style}: 30 秒、1080×1920、H.264/AAC 合成通过`)
  }
  console.log(`预览目录：${work}`)
}
main().catch((e) => { console.error(e.message); process.exitCode = 1 })
