import { createSupabaseAdmin } from '../supabase/server'
import { normalizePosterOptions, type PosterOptions } from './options'

const preferenceKey = (userId: string) => `video_preference:${userId}`

export async function posterPreferences(tenantId: string, userId: string): Promise<PosterOptions | null> {
  const { data, error } = await createSupabaseAdmin().from('app_setting').select('value')
    .eq('tenant_id', tenantId).eq('key', preferenceKey(userId)).maybeSingle()
  if (error) throw new Error('读取常用宣传设置失败，请稍后重试')
  if (!data?.value) return null
  try { return normalizePosterOptions(JSON.parse(data.value)) } catch { return null }
}

export async function rememberPosterPreferences(tenantId: string, userId: string, options: PosterOptions) {
  // 只继承固定品牌选择，不把上一主题的宣传重点或随机转场种子带到新视频。
  const value = normalizePosterOptions({ ...options, layout_mode: undefined, layout_reason: undefined, copy_voice: 'auto', note: '', transition_seed: 1 })
  const { error } = await createSupabaseAdmin().from('app_setting').upsert({
    tenant_id: tenantId, key: preferenceKey(userId), category: 'general', label: '个人视频常用设置',
    value_type: 'textarea', value: JSON.stringify(value), is_secret: false, updated_by: userId,
  }, { onConflict: 'tenant_id,key' })
  if (error) throw new Error('保存常用宣传设置失败，请重试')
}
