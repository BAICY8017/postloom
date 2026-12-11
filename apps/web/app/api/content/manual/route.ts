import { NextResponse } from 'next/server'
import sharp from 'sharp'
import { randomUUID } from 'node:crypto'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { loadR2Config, putObject, renderKey, inspectObject } from '@/lib/r2'

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const admin = createSupabaseAdmin()
  try {
    const body = await req.json()
    if (!uuid.test(body.id || '') || typeof body.title !== 'string' || typeof body.caption !== 'string'
      || !body.title.trim() || body.title.length > 200 || !body.caption.trim() || body.caption.length > 20000
      || (body.language != null && !['zh-TW', 'en', 'zh-CN', 'ja'].includes(body.language))
      || !Array.isArray(body.accounts) || !body.accounts.length || body.accounts.length > 20 || body.accounts.some((id: unknown) => typeof id !== 'string' || !uuid.test(id))
      || !Array.isArray(body.keys) || !body.keys.length || body.keys.length > 10) throw new Error('请填写标题、正文、目标账号及1至10张图片')
    const prefix = renderKey(user.tenantId, body.id, 'manual/')
    if (body.keys.some((key: unknown) => typeof key !== 'string' || !key.startsWith(prefix))) throw new Error('图片不属于本内容')
    const { data: accounts, error: accountError } = await admin.from('social_account').select('id,spec_id')
      .eq('tenant_id', user.tenantId).eq('enabled', true).in('id', body.accounts)
    if (accountError || accounts?.length !== new Set(body.accounts).size) throw new Error('目标账号不可用，请重新选择')
    // 共享字典没有租户字段。先挡住确定的平台限制，避免运营到发布时才发现图片超量。
    const { data: specs, error: specError } = await admin.from('platform_spec').select('id,platform').in('id', accounts.map(a => a.spec_id))
    if (specError) throw new Error('平台规格读取失败')
    if (specs?.some(s => s.platform === 'x') && body.keys.length > 4) throw new Error('X 每条最多4张图片，请减少图片或分开建立内容')
    const cfg = await loadR2Config(user.tenantId)
    await Promise.all(body.keys.map((key: string) => inspectObject(cfg, key)))
    const { data, error } = await admin.rpc('save_manual_content', { p_tenant: user.tenantId, p_user: user.id, p_id: body.id,
      p_title: body.title.trim(), p_caption: body.caption.trim(), p_accounts: [...new Set(body.accounts)], p_keys: body.keys, p_language: body.language ?? null })
    if (error) throw new Error(error.message)
    return NextResponse.json({ id: data })
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : '保存失败' }, { status: 400 }) }
}

export async function PUT(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  try {
    const id = new URL(req.url).searchParams.get('id') || ''
    if (!uuid.test(id)) throw new Error('内容编号无效')
    if (Number(req.headers.get('content-length')) > 15 * 1024 * 1024) throw new Error('单张图片最多15MB')
    const reader = req.body?.getReader()
    if (!reader) throw new Error('请选择图片')
    const chunks: Uint8Array[] = []
    let total = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > 15 * 1024 * 1024) { await reader.cancel(); throw new Error('单张图片最多15MB') }
        chunks.push(value)
      }
    } finally { reader.releaseLock() }
    const bytes = Buffer.concat(chunks)
    if (!bytes.length || bytes.length > 15 * 1024 * 1024) throw new Error('单张图片最多15MB')
    const image = sharp(bytes, { limitInputPixels: 40000000 })
    const metadata = await image.metadata()
    if (!['jpeg', 'png', 'webp'].includes(metadata.format || '') || (metadata.pages || 1) > 1) throw new Error('请选择静态 JPG、PNG 或 WebP 图片')
    // 解码再编码，方向信息落到像素中，避免社媒旋转及异常图片进入发布。
    const output = await image.rotate().jpeg({ quality: 95 }).toBuffer()
    const key = renderKey(user.tenantId, id, `manual/${randomUUID()}.jpg`)
    await putObject(await loadR2Config(user.tenantId), key, output, 'image/jpeg')
    return NextResponse.json({ key })
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : '上传失败' }, { status: 400 }) }
}
