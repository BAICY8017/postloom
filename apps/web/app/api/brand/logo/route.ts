import { NextResponse } from 'next/server'
import { randomUUID } from 'node:crypto'
import sharp from 'sharp'
import { getCurrentUser, createSupabaseAdmin, invalidateSessionCache } from '@/lib/supabase/server'
import { loadR2Config, putObject } from '@/lib/r2'
import { knockoutWhite } from '@/lib/render/logo'
import { invalidateBrand } from '@/lib/refdata'

export const dynamic = 'force-dynamic'
export const maxDuration = 120

// qr 是老槽位（企业微信），保留兼容；新增 LINE / WhatsApp 各一个。
// 二维码分渠道存：运营按投放平台勾选要叠哪个，小红书放企业微信、
// IG/FB 放 WhatsApp 或 LINE
const SLOTS = {
  light: 'logoLight', dark: 'logoDark',
  qr: 'qrCode', qr_line: 'qrLine', qr_whatsapp: 'qrWhatsapp',
  video_endcard: 'videoEndcard',
} as const

// 二维码绝对不能抠白底：白底是二维码的一部分，抠掉就扫不出来了
const NO_KNOCKOUT = new Set(['qr', 'qr_line', 'qr_whatsapp', 'video_endcard'])

/**
 * 上传 logo。
 *
 * 两个槽位：light 是压在照片上的浅色版（通常是白色透明 PNG），
 * dark 是用在白底文字面上的深色版。一张图上两种底色都会出现，
 * 只传一版的话另一种场景下 logo 会看不见。
 */
export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const form = await req.formData()
  const slot = String(form.get('slot') ?? 'light') as keyof typeof SLOTS
  const file = form.get('file')
  if (!SLOTS[slot]) return NextResponse.json({ error: '未知槽位' }, { status: 400 })
  if (!(file instanceof File)) return NextResponse.json({ error: '缺少文件' }, { status: 400 })
  if (file.size > (slot === 'video_endcard' ? 10 : 4) * 1024 * 1024) return NextResponse.json({ error: slot === 'video_endcard' ? '封底超过 10MB' : 'logo 超过 4MB' }, { status: 400 })
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) return NextResponse.json({ error: '请上传 PNG、JPG 或 WebP 图片' }, { status: 400 })

  const raw = Buffer.from(await file.arrayBuffer())
  let png: Buffer
  let meta: Awaited<ReturnType<ReturnType<typeof sharp>['metadata']>>
  try {
    meta = await sharp(raw).metadata()
    // 白底 logo 压在照片上是一块白贴纸，先抠掉背景再存 ——
    // 存干净的，比每次渲染都算一遍省
    const clean = NO_KNOCKOUT.has(slot) ? raw : await knockoutWhite(raw)
    // 统一转 PNG 保留透明通道；限高 400，再大对角标没意义
    png = slot === 'video_endcard'
      // 完整保留封底里的文字和二维码；非竖版加边，不裁掉公司信息。
      ? await sharp(clean).rotate().resize(1080, 1920, { fit: 'contain', background: '#102f2d' }).flatten({ background: '#102f2d' }).png().toBuffer()
      : NO_KNOCKOUT.has(slot)
      // 二维码限 800 见方：太小扫不动，太大白占空间
      ? await sharp(clean).resize(800, 800, { fit: 'inside', withoutEnlargement: true }).png().toBuffer()
      : await sharp(clean).resize(1200, 400, { fit: 'inside', withoutEnlargement: true }).png().toBuffer()
  } catch {
    return NextResponse.json({ error: '这个文件解析不出图像' }, { status: 400 })
  }

  const cfg = await loadR2Config(user!.tenantId!)
  const key = `tenant/${user!.tenantId!}/brand/logo-${slot}-${randomUUID().slice(0, 8)}.png`
  await putObject(cfg, key, png, 'image/png')

  const admin = createSupabaseAdmin()
  const { data: t } = await admin.from('tenant')
    .select('brand_config').eq('id', user!.tenantId!).maybeSingle()
  const bc = { ...((t?.brand_config ?? {}) as Record<string, string>), [SLOTS[slot]]: key }
  const { error } = await admin.from('tenant')
    .update({ brand_config: bc, updated_at: new Date().toISOString() })
    .eq('id', user!.tenantId!)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  invalidateSessionCache()
  invalidateBrand(user!.tenantId!)
  return NextResponse.json({
    key, width: meta.width, height: meta.height,
    // 抠底之后基本都带透明了；仍为 false 说明底不是白的，需要人工处理
    hasAlpha: (await sharp(png).metadata()).hasAlpha ?? false,
    knockedOut: !(meta.hasAlpha ?? false),
  })
}

export async function DELETE(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const slot = new URL(req.url).searchParams.get('slot') as keyof typeof SLOTS
  if (!SLOTS[slot]) return NextResponse.json({ error: '未知槽位' }, { status: 400 })

  const admin = createSupabaseAdmin()
  const { data: t } = await admin.from('tenant')
    .select('brand_config').eq('id', user!.tenantId!).maybeSingle()
  const bc = { ...((t?.brand_config ?? {}) as Record<string, string>) }
  delete bc[SLOTS[slot]]
  await admin.from('tenant').update({ brand_config: bc }).eq('id', user!.tenantId!)
  invalidateSessionCache()
  invalidateBrand(user!.tenantId!)
  return NextResponse.json({ ok: true })
}
