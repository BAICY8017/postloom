// ============================================================
// 素材地区：自由文本，不设固定词表
//
// 通用版不知道使用者做哪个国家、哪个行业，任何写死的地区列表都会
// 让别的团队的素材「筛不到、配不上」。所以地区只认图库里已经出现过的值：
// 筛选项、下拉建议、按主题配图，全都从素材自身的 region 去重得来。
//
// 本文件不引服务端依赖，浏览器页面和服务端都能用。
// ============================================================

/** 地区上限：再长就不是地名而是一句话了，存进去只会把筛选项撑乱 */
export const REGION_MAX = 24

/** 人工填写或模型返回的地区统一收拾一遍；空值和过长的都当作没填 */
export function cleanRegion(v: unknown): string | null {
  if (typeof v !== 'string') return null
  const s = v.replace(/\s+/g, ' ').trim()
  if (!s || s.length > REGION_MAX) return null
  return s
}

/** 去重并按出现次数排序：常用的地区排前面，运营不用在长列表里找 */
export function distinctRegions(values: unknown[]): string[] {
  const count = new Map<string, number>()
  for (const v of values) {
    const s = cleanRegion(v)
    if (s) count.set(s, (count.get(s) ?? 0) + 1)
  }
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([k]) => k)
}

/**
 * 主题文字里提到了图库里的哪个地区。
 *
 * 不维护「地名 → 地区」映射表：那种表只能覆盖写表的人熟悉的地方。
 * 直接看素材自己的地区字符串有没有出现在文字里，图库里有什么就能匹配什么。
 *
 * · 「A·B·C」「A/B」这类合并写法拆开逐段比 —— 文字里只会提到其中一个
 * · 同时命中多个时取最长的那段所属地区：「京都市」比「京都」更具体
 * · 单个字不参与匹配，否则「东」「南」会到处误中
 */
export function matchRegion(text: string, regions: string[]): string | null {
  const hay = text.toLowerCase()
  let best: { region: string; len: number } | null = null
  for (const region of regions) {
    const parts = [region, ...region.split(/[·・\/／、,，|｜]/)]
      .map((p) => p.trim().toLowerCase()).filter((p) => p.length >= 2)
    for (const p of parts) {
      if (hay.includes(p) && (!best || p.length > best.len)) best = { region, len: p.length }
    }
  }
  return best?.region ?? null
}
