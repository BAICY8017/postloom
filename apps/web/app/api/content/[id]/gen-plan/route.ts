import { NextResponse } from 'next/server'
import sharp from 'sharp'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { draftGenPlan, type RefImage } from '@/lib/ai/gen-plan'
import { AINotConfiguredError } from '@/lib/ai/gateway'
import { loadR2Config, presignDownload } from '@/lib/r2'

export const dynamic = 'force-dynamic'
export const maxDuration = 180

/** 参考图上限。视觉模型看四张已经够提炼基因，再多是花钱不长见识 */
const MAX_REFS = 3

/**
 * 把素材库里的参考图取回来，缩到 768 见方 —— 提基因不需要看清细节，
 * 分辨率越小视觉 token 越省
 */
async function loadRefs(tenantId: string, ids: string[], precise: boolean): Promise<RefImage[]> {
  if (!ids.length) return []
  const admin = createSupabaseAdmin()
  const { data: mats } = await admin.from('asset_material')
    .select('id, title, storage_key, ai_scene, ai_landmark, ai_dominant_colors, ai_mood, ai_time_of_day, ai_weather, ai_composition')
    .eq('tenant_id', tenantId).in('id', ids.slice(0, MAX_REFS))
  if (!mats?.length) return []
  const metaOf = (m: Record<string, unknown>) => ({
    scene: m.ai_scene as string, landmark: m.ai_landmark as string,
    colors: (m.ai_dominant_colors ?? []) as string[], mood: (m.ai_mood ?? []) as string[],
    time: m.ai_time_of_day as string, weather: m.ai_weather as string,
    composition: m.ai_composition as string,
  })
  // 默认不下载图：打标信息足够提炼基因，省一次视觉调用
  if (!precise) {
    const order = new Map(ids.map((x, i) => [x, i]))
    return [...mats]
      .sort((a, b) => (order.get(a.id as string) ?? 99) - (order.get(b.id as string) ?? 99))
      .map((m) => ({ title: m.title as string, meta: metaOf(m as Record<string, unknown>) }))
  }
  const r2 = await loadR2Config(tenantId)
  // 保持运营挑选的顺序（第一张通常是最想要的那张）
  const order = new Map(ids.map((x, i) => [x, i]))
  mats.sort((a, b) => (order.get(a.id as string) ?? 99) - (order.get(b.id as string) ?? 99))

  const out: RefImage[] = []
  for (const m of mats) {
    try {
      const url = await presignDownload(r2, m.storage_key as string, 600)
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) })
      if (!res.ok) continue
      const jpeg = await sharp(Buffer.from(await res.arrayBuffer()))
        .resize(768, 768, { fit: 'inside' }).jpeg({ quality: 82 }).toBuffer()
      out.push({ base64: jpeg.toString('base64'), title: m.title as string, meta: metaOf(m as Record<string, unknown>) })
    } catch {
      // 一张取不到不该拦住整个方案
    }
  }
  return out
}

/** 内容 + 参考图 → 生图方案。只出方案不生图，让人先确认（一张图 30-70 秒且按张计费） */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params

  const b = (await req.json()) as {
    brief?: string; mode?: 'draw' | 'plate'; styleTier?: 'free' | 'promo' | 'premium'
    ref_material_ids?: string[]
    gen_refs?: { photos?: string[]; logo?: boolean; qr?: string[]; website?: boolean }
    /** 精细提炼：真把图发给视觉模型看。默认用打标信息，更便宜 */
    precise?: boolean
  }
  if (!b.brief?.trim()) return NextResponse.json({ error: '先把要做什么写进来' }, { status: 400 })
  const mode = b.mode === 'plate' ? 'plate' : 'draw'
  const refIds = ((b.gen_refs?.photos?.length ? b.gen_refs.photos : b.ref_material_ids) ?? [])
    .filter(Boolean).slice(0, MAX_REFS)
  const gen_refs = {
    photos: refIds,
    logo: b.gen_refs?.logo !== false,
    qr: (b.gen_refs?.qr ?? []).filter((x) => ['wecom', 'line', 'whatsapp'].includes(x)),
    website: Boolean(b.gen_refs?.website),
  }

  const admin = createSupabaseAdmin()
  const { data: item } = await admin.from('content_item')
    .select('id, gen_plan').eq('id', id).eq('tenant_id', user.tenantId).maybeSingle()
  if (!item) return NextResponse.json({ error: '内容不存在' }, { status: 404 })

  try {
    const tier = (['free', 'promo', 'premium'] as const).includes(b.styleTier as never)
      ? b.styleTier! : 'free'
    const refs = await loadRefs(user.tenantId, refIds, Boolean(b.precise))
    const plan = await draftGenPlan(user.tenantId, b.brief.trim(), mode, user.id, tier, refs, Boolean(b.precise))
    // 方案连同选项一起存下 —— 人要在界面上改它，改完才生图
    const gen_plan = { ...plan, mode }
    await admin.from('content_item')
      .update({
        gen_plan, brief: b.brief.trim(), gen_mode: 'aigc',
        ref_material_ids: refIds, gen_refs, updated_at: new Date().toISOString(),
      })
      .eq('id', id).eq('tenant_id', user.tenantId)
    return NextResponse.json({ plan: gen_plan, refs_used: refs.length })
  } catch (e) {
    const status = e instanceof AINotConfiguredError ? 400 : 500
    return NextResponse.json({ error: e instanceof Error ? e.message : '整理方案失败' }, { status })
  }
}
