// ============================================================
// 参照数据的统一读取口
//
// 平台规格、语言、品牌配置、文案资料这四样：每个页面都要读，
// 但一周也未必改一次。数据库和应用往往不在同一机房，一次往返几十毫秒，
// 所以它们是「每次点击都要等一下」里最划算的一块。
//
// 统一从这里读，好处有两个：缓存只写一遍；改配置时只要在写入侧
// 调一次 invalidate，全站立刻生效，不用等 TTL。
// ============================================================
import { cached, invalidate } from './cache'
import { createSupabaseAdmin } from './supabase/server'

export interface SpecRow {
  id: string; platform: string; platform_label: string | null
  form: string; label: string
  width: number; height: number; aspect_ratio: string
  max_images: number | null; caption_limit: number | null; hashtag_limit: number | null
  layout_mode: string; enabled: boolean; sort_order: number
}

/** 平台规格全表。这张表没有 tenant_id，全租户共用 */
export async function allSpecs(): Promise<SpecRow[]> {
  return cached('spec:all', async () => {
    const { data } = await createSupabaseAdmin().from('platform_spec')
      .select('*').order('sort_order').order('label')
    return (data ?? []) as unknown as SpecRow[]
  })
}

export async function enabledSpecs(): Promise<SpecRow[]> {
  return (await allSpecs()).filter((s) => s.enabled)
}

export async function specById(id: string | null | undefined): Promise<SpecRow | null> {
  if (!id) return null
  return (await allSpecs()).find((s) => s.id === id) ?? null
}

export interface LangRow { code: string; label: string; market: string | null }

export async function languages(): Promise<LangRow[]> {
  return cached('lang:all', async () => {
    const { data } = await createSupabaseAdmin().from('app_language')
      .select('code, label, market').eq('enabled', true).order('sort_order')
    return (data ?? []) as unknown as LangRow[]
  })
}

/** 品牌变量。logo 路径、水印、关键词、字体、二维码键都在这里 */
export async function brandConfig(tenantId: string): Promise<Record<string, string>> {
  return cached(`brand:${tenantId}`, async () => {
    const { data } = await createSupabaseAdmin().from('tenant')
      .select('brand_config').eq('id', tenantId).maybeSingle()
    return (data?.brand_config ?? {}) as Record<string, string>
  })
}

export interface BlockRow {
  key: string; label: string; content: string; use_for: string[]
}

/** 公司资料与宣传文案块 */
export async function copyBlocks(tenantId: string): Promise<BlockRow[]> {
  return cached(`copy:${tenantId}`, async () => {
    const { data } = await createSupabaseAdmin().from('copy_block')
      .select('key, label, content, use_for')
      .eq('tenant_id', tenantId).eq('enabled', true).order('sort_order')
    return ((data ?? []) as unknown as BlockRow[])
      .filter((b) => String(b.content ?? '').trim())
  })
}

/**
 * 按母题取文案块。use_for 为空的块所有任务都带；
 * 填了母题的只在对应任务里出现。
 */
export async function copyBlocksFor(tenantId: string, topicType?: string): Promise<BlockRow[]> {
  const all = await copyBlocks(tenantId)
  return all.filter((b) => {
    const uf = b.use_for ?? []
    return uf.length === 0 || (topicType ? uf.includes(topicType) : false)
  })
}

// ---------- 写入侧调用，立刻失效 ----------
export const invalidateSpecs = () => invalidate('spec:')
export const invalidateBrand = (tenantId: string) => invalidate(`brand:${tenantId}`)
export const invalidateCopyBlocks = (tenantId: string) => invalidate(`copy:${tenantId}`)
export const invalidateLanguages = () => invalidate('lang:')
