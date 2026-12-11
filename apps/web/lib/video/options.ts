import { normalizeCopyVoice, type CopyVoice } from '../ai/copy-voice'
import { CONTACT_LABELS } from '../contact-cta'
import type { PosterScene } from './types'

export interface PosterOptions {
  copy_voice?: CopyVoice
  layout_mode?: 'auto' | 'manual'
  layout_reason?: string
  block_ids: string[]
  company_name: boolean
  slogan: boolean
  contact: boolean
  note: string
  endcard: 'off' | 'brand' | 'material' | 'preset'
  endcard_material_id: string
  endcard_preset_id: string
  transition: 'none' | 'soft' | 'lively'
  transition_seed: number
}
export interface PromotionSnapshot {
  texts: string[]
  contact_url: string
  endcard_key: string
  endcard_title: string
}
export const DEFAULT_POSTER_OPTIONS: PosterOptions = {
  block_ids: [], company_name: false, slogan: false, contact: false, note: '',
  endcard: 'off', endcard_material_id: '', endcard_preset_id: '', transition: 'soft', transition_seed: 1,
}
export function normalizePosterOptions(value: unknown): PosterOptions {
  const o = (value && typeof value === 'object' ? value : {}) as Partial<PosterOptions>
  if (o.block_ids !== undefined && (!Array.isArray(o.block_ids) || o.block_ids.length > 20 || o.block_ids.some(v => typeof v !== 'string' || !/^[\da-f-]{36}$/i.test(v)))) throw new Error('请选择有效的公司资料')
  if (o.endcard !== undefined && !['off', 'brand', 'material', 'preset'].includes(o.endcard)) throw new Error('封底选项无效')
  if (o.endcard_preset_id !== undefined && (typeof o.endcard_preset_id !== 'string' || !/^[a-z-]{0,40}$/.test(o.endcard_preset_id))) throw new Error('封底样式无效')
  if (o.transition !== undefined && !['none', 'soft', 'lively'].includes(o.transition)) throw new Error('转场选项无效')
  return { ...(o.layout_mode === 'auto' || o.layout_mode === 'manual' ? {layout_mode:o.layout_mode} : {}), ...(typeof o.layout_reason === 'string' && o.layout_reason.trim() ? {layout_reason:o.layout_reason.trim().slice(0,240)} : {}), ...(normalizeCopyVoice(o.copy_voice) !== 'auto' ? { copy_voice: normalizeCopyVoice(o.copy_voice) } : {}), block_ids: [...new Set(o.block_ids || [])].sort(), company_name: o.company_name === true, slogan: o.slogan === true, contact: o.contact === true,
    note: String(o.note || '').trim().slice(0, 1500), endcard: o.endcard || 'off', endcard_material_id: String(o.endcard_material_id || '').slice(0, 36), endcard_preset_id: o.endcard_preset_id || '',
    transition: o.transition || 'soft', transition_seed: Number.isSafeInteger(o.transition_seed) ? Math.abs(o.transition_seed!) % 2147483647 : 1 }
}
export function contactUrl(value: string) {
  if (!value.trim()) return ''
  try { const url = new URL(value.trim()); if (url.protocol !== 'https:' || url.username || url.password || value.length > 500) throw new Error(); return url.toString() }
  catch { throw new Error('联系链接需为完整 HTTPS 地址，不含账号密码') }
}
export function promotionText(snapshot: PromotionSnapshot) { return (snapshot.texts || []).join('\n\n') }
export function captionContext(snapshot: PromotionSnapshot) { return JSON.stringify({ texts: snapshot.texts || [], contact_url: snapshot.contact_url || '' }) }
export function withContact(caption: string, url: string, language: string) {
  if (!url) return caption
  const label = language === 'zh-TW' || language === 'zh-HK' ? '聯絡我們' : language.startsWith('zh') ? '联系我们' : language.startsWith('ja') ? 'お問い合わせ' : 'Contact us'
  const body = caption.replace(new RegExp(`^(?:${CONTACT_LABELS})\\s*[:：]\\s*https:\\/\\/\\S+[ \\t]*$`, 'gim'), '').trim()
  const contact = `${label}:\n${url}`
  return [contact, body, contact].filter(Boolean).join('\n\n')
}

// 以帧计时；转场会重叠，所以给前段补足重叠帧，最终时长不会变短。
export function posterTimeline(scenes: PosterScene[], options: PosterOptions, intro = false) {
  const withEnd = options.endcard !== 'off', total = scenes.reduce((n, s) => n + s.seconds, 0)
  if (!total || scenes.length > 10) throw new Error('分幕时长无效')
  const budget = (withEnd ? 810 : 900) - (intro ? 60 : 0)
  let allocated = 0, seed = options.transition_seed || 1
  const next = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed }
  const frames = scenes.map((s, i) => { const end = i === scenes.length - 1 ? budget : Math.round(scenes.slice(0, i + 1).reduce((n, p) => n + p.seconds, 0) / total * budget); const f = end - allocated; allocated = end; return f })
  if (withEnd) frames.push(90)
  const effects = frames.slice(1).map((_, i) => {
    if (options.transition === 'none' || (i + 1 < scenes.length && scenes[i].media_index === scenes[i + 1].media_index)) return 'cut'
    // 「柔和」不再用 dissolve：它是随机像素颗粒溶解，转场中段两幕文字叠在一起、
    // 满屏噪点（实拍抽帧确认）。改用整幅淡入淡出与上滑过渡
    const choices = options.transition === 'lively' ? ['fade', 'wipeleft', 'wiperight', 'wipedown', 'circleopen'] : ['fade', 'smoothup']
    return i === scenes.length - 1 ? 'fade' : choices[next() % choices.length]
  })
  const timeline = frames.map((f, i) => ({ frames: f, duration: f / 30, effect: effects[i] || 'cut', overlap: effects[i] && effects[i] !== 'cut' ? 0.4 : 0, clipDuration: f / 30 + (effects[i] && effects[i] !== 'cut' ? 0.4 : 0) }))
  if (intro) timeline.unshift({ frames: 60, duration: 2, effect: options.transition === 'none' ? 'cut' : 'fade', overlap: options.transition === 'none' ? 0 : .4, clipDuration: options.transition === 'none' ? 2 : 2.4 })
  return timeline
}
