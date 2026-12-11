// 配置放在页面已有的 JSON 中，沿用数据库对生成中和已发布页面的原子保护。
import { FONT_OPTIONS, type FontScheme } from './font-options'
export interface StoryEditorSettings {
  planConfirmed?: boolean
  renderMode?: 'compose' | 'generate'
  referenceIds?: string[]
  correction?: string
  position?: 'top' | 'center' | 'bottom'
  align?: 'left' | 'center' | 'right'
  font?: FontScheme
  size?: number
  color?: string
  shade?: 'light' | 'medium' | 'heavy'
  bulletsPosition?: 'bottom' | 'with-title'
  showBullets?: boolean
  x?: number; y?: number; textWidth?: number
  opacity?: number; shadeOpacity?: number; lineHeight?: number; letterSpacing?: number
  shadow?: 'none' | 'soft' | 'strong'
  subtitleFont?: FontScheme; subtitleSize?: number; subtitleColor?: string; subtitleOpacity?: number
  subtitleX?: number; subtitleY?: number; subtitleLineHeight?: number
  bulletsFont?: FontScheme; bulletsSize?: number; bulletsColor?: string; bulletsOpacity?: number
  bulletsX?: number; bulletsY?: number; bulletsLineHeight?: number
}

export function cleanStoryEditor(value: unknown): StoryEditorSettings {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const v = value as Record<string, unknown>
  const out: Record<string, unknown> = {}
  const enums: Record<string, string[]> = {
    renderMode: ['compose', 'generate'], position: ['top', 'center', 'bottom'],
    align: ['left', 'center', 'right'], font: FONT_OPTIONS.map(f => f.key),
    subtitleFont: FONT_OPTIONS.map(f => f.key), bulletsFont: FONT_OPTIONS.map(f => f.key),
    shadow: ['none', 'soft', 'strong'],
    shade: ['light', 'medium', 'heavy'],
    bulletsPosition: ['bottom', 'with-title'],
  }
  for (const [key, choices] of Object.entries(enums)) {
    if (choices.includes(String(v[key]))) out[key] = v[key]
  }
  if (typeof v.correction === 'string') out.correction = v.correction.trim().slice(0, 1600)
  if (Array.isArray(v.referenceIds)) out.referenceIds = [...new Set(v.referenceIds.filter(
    (id): id is string => typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id),
  ))].slice(0, 3)
  const ranges: Record<string,[number,number]> = { size:[.4,1.6],x:[0,80],y:[0,90],textWidth:[20,100],
    opacity:[0,1],shadeOpacity:[0,1],lineHeight:[.9,2],letterSpacing:[-2,20],
    subtitleSize:[.5,2],subtitleOpacity:[0,1],subtitleX:[0,80],subtitleY:[0,90],subtitleLineHeight:[1,2.5],
    bulletsSize:[.5,2],bulletsOpacity:[0,1],bulletsX:[0,80],bulletsY:[0,90],bulletsLineHeight:[1,2.5] }
  for (const [key,[min,max]] of Object.entries(ranges)) if(typeof v[key] === 'number' && Number.isFinite(v[key])) out[key]=Math.min(max,Math.max(min,v[key] as number))
  for (const key of ['color','subtitleColor','bulletsColor']) if (typeof v[key] === 'string' && /^#[0-9a-f]{6}$/i.test(v[key] as string)) out[key] = v[key]
  if (typeof v.planConfirmed === 'boolean') out.planConfirmed = v.planConfirmed
  if (typeof v.showBullets === 'boolean') out.showBullets = v.showBullets
  return out as StoryEditorSettings
}

export function storyBaseId(page: { background_mode?: string; background_material_id?: string | null; reference_material_id?: string | null; generated_material_id?: string | null }) {
  return page.background_mode === 'generate' ? page.generated_material_id
    : page.background_material_id || page.reference_material_id
}

// 旧策划或手动改过提示词时，构思摘要可能过时；审核时始终解释当前真正会发送的画面。
export function storySceneDescription(prompt: string, fallback: string) {
  const scenes = [...prompt.matchAll(/【(?:主题|内容)】([\s\S]*?)(?=【[^】]+】|$)/g)]
    .map(match => match[1].trim()).filter(Boolean)
  return (scenes.join('\n') || prompt.trim() || fallback).slice(0, 600)
}
