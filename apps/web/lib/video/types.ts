export interface VideoAsset {
  key: string; name: string; type: string; size: number; material_id?: string
  duration?: number; width?: number; height?: number; url?: string | null
}
export interface PosterScene {
  media_index: number; start: number; seconds: number
  title: string; subtitle: string; body: string
  focus: 'center' | 'left' | 'right'
}
export type PosterStyle = 'editorial' | 'frame' | 'cinema'
export type PosterMode = 'single' | 'chapters'

// 循环输入能补足片段尾部；不能为凑时长把运营选好的起点往前挪。
export function loopStart(asset: VideoAsset, start: number): number {
  if (!asset.type.startsWith('video/')) return 0
  if (!Number.isFinite(start) || start < 0 || !Number.isFinite(asset.duration) || asset.duration! < 0.5) {
    throw new Error('素材取片时间无效，请重新选择')
  }
  return Math.min(start, Math.max(0, asset.duration! - 0.1))
}
export const POSTER_STYLES = [
  { id: 'editorial', name: '大字杂志', note: '醒目大标题，画面流动，说明逐段展开' },
  { id: 'frame', name: '留白画框', note: '暖白纸面与视频画框，文字清晰舒展' },
  { id: 'cinema', name: '电影质感', note: '深色渐变与克制的文字，适合氛围叙事' },
] as const

export function validateScenes(value: unknown, assets: VideoAsset[]): value is PosterScene[] {
  if (!Array.isArray(value) || !value.length || value.length > 10) return false
  return value.every((s: PosterScene) => Number.isInteger(s.media_index) && !!assets[s.media_index]
    && Number.isFinite(s.start) && s.start >= 0 && s.start <= 36000
    && Number.isInteger(s.seconds) && s.seconds >= 3 && s.seconds <= 15
    && ['center', 'left', 'right'].includes(s.focus)
    && typeof s.title === 'string' && s.title.length > 0 && s.title.length <= 72
    && typeof s.subtitle === 'string' && s.subtitle.length <= 100
    && typeof s.body === 'string' && s.body.length <= 180)
    && value.reduce((n: number, s: PosterScene) => n + s.seconds, 0) === 30
}
