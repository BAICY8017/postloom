import type { VideoAsset } from './types'

export interface PosterCover {
  source_key: string
  start: number
  title: string
  subtitle: string
  position: 'top' | 'center'
  focus: 'left' | 'center' | 'right'
  batch: number
}
export interface CoverCandidate { key: string; options: PosterCover; url?: string }
export const DEFAULT_COVER: PosterCover = { source_key: '', start: 0, title: '', subtitle: '', position: 'top', focus: 'center', batch: 0 }
export function normalizeCover(value: unknown, assets?: VideoAsset[]): PosterCover {
  const c = (value && typeof value === 'object' ? value : {}) as Partial<PosterCover>
  const source = String(c.source_key || '')
  if (source && assets && !assets.some(a => a.key === source)) throw new Error('封面素材已移除，请重新选择')
  if (c.start !== undefined && (!Number.isFinite(c.start) || c.start < 0 || c.start > 36000)) throw new Error('封面取景时间无效')
  return { source_key: source, start: c.start || 0, title: String(c.title || '').trim().slice(0, 40), subtitle: String(c.subtitle || '').trim().slice(0, 50),
    position: c.position === 'center' ? 'center' : 'top', focus: c.focus === 'left' || c.focus === 'right' ? c.focus : 'center', batch: Number.isSafeInteger(c.batch) ? Math.abs(c.batch!) % 10000 : 0 }
}
// 候选是取景建议，不宣称做过逐帧美学分析；换批遍历不同素材与时间点。
export function coverCandidates(cover: PosterCover, assets: VideoAsset[]): PosterCover[] {
  if (!assets.length) throw new Error('请先加入视频或图片')
  const selected = Math.max(0, assets.findIndex(a => a.key === cover.source_key))
  return [0, 1, 2].map(i => {
    const a = assets[(selected + i + cover.batch) % assets.length]
    const start = i === 0 && cover.batch === 0 ? cover.start : Math.max(0, (a.duration || 0) - 2.4) * ((i * .31 + cover.batch * .19 + .12) % 1)
    return { ...cover, source_key: a.key, start: a.type.startsWith('video/') ? Math.round(Math.min(start, Math.max(0, (a.duration || 0) - .1)) * 10) / 10 : 0 }
  })
}
