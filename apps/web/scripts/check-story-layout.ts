import { readFile } from 'node:fs/promises'
import sharp from 'sharp'
import { renderStoryPage } from '../lib/render/story-page'

// 用实际照片检查手机阅读尺度；只写本地样张，不触碰线上内容。
async function main() {
  const source = process.argv[2]
  if (!source) throw new Error('需要一张本地照片路径')
  const photo = await sharp(await readFile(source)).resize(1080, 1440, { fit: 'cover' }).png().toBuffer()
  for (const pageNo of [1, 2]) {
    const png = await renderStoryPage(photo, {
      pageNo, role: '不应出现在成品里的策划说明',
      title: pageNo === 1 ? '自己能订还要服务吗' : '把时间留给真正重要的事',
      subtitle: '从咨询到交付，全程有人跟进',
      bullets: ['交付时间提前确认', '计划变化及时协调'],
      brand: {
        name: 'Example Brand', watermark: 'BRAND',
        keywords: '专业可靠｜响应及时｜按需定制',
      },
      textPosition: 'top-left', textTone: 'light',
    }, { width: 1080, height: 1440 })
    await sharp(png).resize(390).toFile(`/tmp/postloom-readable-${pageNo}.png`)
  }
}
void main()
