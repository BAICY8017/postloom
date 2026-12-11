import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin, invalidateSessionCache } from '@/lib/supabase/server'
import { loadR2Config, presignMany } from '@/lib/r2'
import { invalidateBrand } from '@/lib/refdata'
import { contactUrl } from '@/lib/video/options'

export const dynamic = 'force-dynamic'

/**
 * 品牌信息。
 * 这份配置同时喂给两处：侧栏顶部的名字与色块，
 * 以及渲染出的每一张图上的角标和配色。
 */
export async function GET() {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const { data, error } = await createSupabaseAdmin()
    .from('tenant').select('id, name, slug, brand_config')
    .eq('id', user.tenantId).maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // logo 存在私有桶，签个短期链接给界面预览
  const bc = (data?.brand_config ?? {}) as Record<string, string>
  const keys = [bc.logoLight, bc.logoDark, bc.qrCode, bc.qrLine, bc.qrWhatsapp, bc.videoEndcard].filter(Boolean)
  let urls: Record<string, string> = {}
  if (keys.length) {
    try { urls = await presignMany(await loadR2Config(user.tenantId), keys) } catch { /* 预览不到不影响配置 */ }
  }
  return NextResponse.json({
    tenant: data,
    canEdit: true,
    logos: {
      video_endcard: bc.videoEndcard ? { key: bc.videoEndcard, url: urls[bc.videoEndcard] ?? null } : null,
      light: bc.logoLight ? { key: bc.logoLight, url: urls[bc.logoLight] ?? null } : null,
      dark: bc.logoDark ? { key: bc.logoDark, url: urls[bc.logoDark] ?? null } : null,
      qr: bc.qrCode ? { key: bc.qrCode, url: urls[bc.qrCode] ?? null } : null,
      qr_line: bc.qrLine ? { key: bc.qrLine, url: urls[bc.qrLine] ?? null } : null,
      qr_whatsapp: bc.qrWhatsapp ? { key: bc.qrWhatsapp, url: urls[bc.qrWhatsapp] ?? null } : null,
    },
  })
}

export async function PATCH(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const { name, brand_config } = (await req.json()) as {
    name?: string; brand_config?: Record<string, string>
  }
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (name?.trim()) patch.name = name.trim()

  if (brand_config) {
    // 只收认识的键，避免界面上手滑写进一堆没人读的字段
    const allow = [
      'badge', 'deep', 'main', 'light', 'gold', 'logoText', 'letterhead',
      // 对标封面上那些不随内容变的字
      'watermark', 'subtitleEn', 'keywords', 'badgeEn', 'keywordsEn', 'sloganEn',
      // 站点标题、字体风格。logo 和二维码走 /api/brand/logo 上传，不在这里改
      'siteTitle', 'fontScheme',
      // AI 生图合成品牌层时用：宣传语、二维码旁那行字、网站
      'slogan', 'qrCaption', 'website', 'contactLink',
    ] as const
    const clean: Record<string, string> = {}
    for (const k of allow) {
      const v = brand_config[k]
      if (typeof v === 'string' && v.trim()) clean[k] = v.trim()
    }
    if (['badgeEn', 'keywordsEn', 'sloganEn'].some((k) => /\p{Script=Han}/u.test(clean[k] || ''))) {
      return NextResponse.json({ error: '英文品牌文字请使用英文，中文版本保留在原字段里' }, { status: 422 })
    }
    try { if (clean.contactLink) clean.contactLink = contactUrl(clean.contactLink) }
    catch { return NextResponse.json({ error: '统一联系链接需为完整 HTTPS 地址' }, { status: 400 }) }
    // logo 的路径由上传接口写入，这里不能丢掉
    const { data: cur } = await createSupabaseAdmin()
      .from('tenant').select('brand_config').eq('id', user!.tenantId!).maybeSingle()
    const old = (cur?.brand_config ?? {}) as Record<string, string>
    // 二维码同理：它也是上传接口写的，普通保存不能把它抹掉
    for (const k of ['logoLight', 'logoDark', 'qrCode', 'qrLine', 'qrWhatsapp', 'videoEndcard'] as const) if (old[k]) clean[k] = old[k]
    patch.brand_config = clean
  }

  const { error } = await createSupabaseAdmin()
    .from('tenant').update(patch).eq('id', user!.tenantId!)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // 侧栏的品牌来自会话缓存里的 tenant，改完要立刻看得见
  invalidateSessionCache()
  invalidateBrand(user!.tenantId!)
  return NextResponse.json({ ok: true })
}
