// ============================================================
// logo 预处理
//
// 上传的 logo 十有八九是从名片/PPT 里抠出来的白底 PNG/JPG。
// 白底 logo 压在照片上就是一块白色贴纸 —— 对标账号那种「logo 直接
// 落在画面上」的效果，前提是背景透明（真实反馈：logo 跟字体要照
// 参考版本调）。
//
// 所以这里做一件事：没有透明通道、且四角是白的，就把接近白的像素
// 抠成透明。边缘按亮度做软过渡，不然抠完满是锯齿。
// ============================================================
import sharp from 'sharp'

/** 纯白判定阈值：三通道都高于它就当背景 */
const PURE = 244
/** 软过渡下限：低于它完全不透明，之间线性过渡 */
const SOFT = 212

/**
 * 白底抠成透明。
 *
 * 判据不能只看「有没有 alpha 通道」—— Figma / PPT 导出的 PNG
 * 往往带着 alpha 通道，但整张都是不透明的白底，照样是块白贴纸。
 * 所以看的是四角：只有四角都是「不透明的白」才动手；
 * 四角已经透明（人家做好了）或不是白的（深色底 logo）都原样返回。
 */
export async function knockoutWhite(buf: Buffer): Promise<Buffer> {
  const { data, info } = await sharp(buf)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true })

  const { width: w, height: h, channels: ch } = info
  const px = (x: number, y: number) => {
    const i = (y * w + x) * ch
    return { lum: (data[i] + data[i + 1] + data[i + 2]) / 3, a: data[i + 3] }
  }
  const corners = [px(0, 0), px(w - 1, 0), px(0, h - 1), px(w - 1, h - 1)]
  // 有一角是透明的 → 已经处理过；有一角不是白 → 底色本来就不是白
  if (corners.some((c) => c.a < 250 || c.lum < PURE)) return buf

  for (let i = 0; i < data.length; i += ch) {
    const r = data[i]; const g = data[i + 1]; const b = data[i + 2]
    const lum = (r + g + b) / 3
    // 彩色像素别动：白背景是无彩的，logo 本身的浅色部分往往有色偏
    const chroma = Math.max(r, g, b) - Math.min(r, g, b)
    if (chroma > 26) continue
    if (lum >= PURE) data[i + 3] = 0
    else if (lum > SOFT) data[i + 3] = Math.round(255 * (1 - (lum - SOFT) / (PURE - SOFT)))
  }

  return sharp(data, { raw: { width: w, height: h, channels: ch as 4 } }).png().toBuffer()
}
