import sharp from 'sharp'

export type Corner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right'

export interface LayoutAnalysis {
  textPosition: Corner
  brandPosition: Corner
  textTone: 'light' | 'dark'
  brandStyle: 'light' | 'dark' | 'glass'
  variant: 'editorial' | 'minimal'
  scores: Record<Corner, number>
}

const CORNERS: Corner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right']

/**
 * 真正的底图出来后再找安全区。策划阶段要求模型预留某个角落并不可靠，
 * 用实际像素的纹理复杂度与亮度决定位置，才能避免卡片压脸、压建筑主体。
 */
export async function analyzeStoryLayout(
  image: Buffer,
  area: { left: number; top: number; width: number; height: number },
  pageNo: number,
): Promise<LayoutAnalysis> {
  const cropW = Math.max(1, Math.round(area.width * 0.58))
  const cropH = Math.max(1, Math.round(area.height * 0.32))
  const rectOf = (corner: Corner) => ({
    left: Math.round(area.left + (corner.endsWith('right') ? area.width - cropW : 0)),
    top: Math.round(area.top + (corner.startsWith('bottom') ? area.height - cropH : 0)),
    width: cropW,
    height: cropH,
  })

  const measured = await Promise.all(CORNERS.map(async (corner) => {
    const stats = await sharp(image).extract(rectOf(corner)).stats()
    const [r, g, b] = stats.channels
    const lum = (0.299 * r.mean + 0.587 * g.mean + 0.114 * b.mean) / 255
    // entropy 越小越干净；靠近中灰时白字黑字都不稳，额外惩罚。
    const contrastPenalty = 1 - Math.abs(lum - 0.5) * 2
    return { corner, score: stats.entropy + contrastPenalty * 0.8, lum }
  }))
  measured.sort((a, b) => a.score - b.score)
  // 系列海报的主标题位于上半区，只在两个上角里选，避免分析挑中下角后
  // 渲染器又把文字放回顶部，造成“分析成功、实际仍压在亮背景上”的假自动。
  const text = measured.filter((x) => x.corner.startsWith('top'))
    .sort((a, b) => a.score - b.score)[0]
  const opposite: Corner = text.corner === 'top-left' ? 'bottom-right'
    : text.corner === 'top-right' ? 'bottom-left'
      : text.corner === 'bottom-left' ? 'top-right' : 'top-left'
  const brand = measured.find((x) => x.corner === opposite) ?? measured[1]
  return {
    textPosition: text.corner,
    brandPosition: brand.corner,
    // 白字 + 深色渐变是品牌的默认面貌（对标账号也都这么做），
    // 只有区域亮到接近纯白（雪地、白墙）才换深字 —— 0.58 会把普通蓝天也判成深字，
    // 结果白雾底把照片洗糊（真实反馈）
    textTone: text.lum > 0.68 ? 'dark' : 'light',
    brandStyle: brand.lum > 0.58 ? 'light' : 'dark',
    variant: pageNo === 1 ? 'editorial' : 'minimal',
    scores: Object.fromEntries(measured.map((x) => [x.corner, Number(x.score.toFixed(3))])) as Record<Corner, number>,
  }
}
