import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import sharp from 'sharp'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { loadR2Config, materialKey, putObject, presignDownload, deleteObject } from '@/lib/r2'

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const form = await req.formData()
  const pageId = form.get('page_id')
  const file = form.get('file')
  if (typeof pageId !== 'string' || !(file instanceof File) || !file.size || file.size > 15 * 1024 * 1024
    || !['image/jpeg', 'image/png', 'image/webp', 'image/avif'].includes(file.type)) {
    return NextResponse.json({ error: '请选择不超过 15MB 的 JPG、PNG、WebP 或 AVIF 图片' }, { status: 400 })
  }
  const admin = createSupabaseAdmin()
  const [{ data: page }, { data: tasks, error: taskError }] = await Promise.all([
    admin.from('content_page').select('id, status').eq('tenant_id', user.tenantId)
      .eq('content_id', id).eq('id', pageId).maybeSingle(),
    admin.from('publish_task').select('id').eq('tenant_id', user.tenantId).eq('content_id', id).limit(1),
  ])
  if (!page) return NextResponse.json({ error: '页面不存在' }, { status: 404 })
  if (taskError) return NextResponse.json({ error: '无法核对发布状态，请重试' }, { status: 500 })
  if (tasks?.length || !['draft', 'done', 'failed'].includes(page.status)) {
    return NextResponse.json({ error: '页面正在生成或已进入发布任务，暂时不能上传参考图' }, { status: 409 })
  }
  try {
    const png = await sharp(Buffer.from(await file.arrayBuffer()), { limitInputPixels: 40_000_000 })
      .rotate().resize(1536, 1536, { fit: 'inside', withoutEnlargement: true }).png().toBuffer()
    const materialId = randomUUID()
    const key = materialKey(user.tenantId, materialId, '.png')
    const r2 = await loadR2Config(user.tenantId)
    await putObject(r2, key, png, 'image/png')
    const title = file.name.replace(/\.[^.]+$/, '').slice(0, 80)
    const { error } = await admin.from('asset_material').insert({
      id: materialId, tenant_id: user.tenantId, kind: 'image', storage_key: key,
      title, mime_type: 'image/png', size_bytes: png.length, source: 'external',
      usable: true, ai_status: 'skipped', uploaded_by: user.id,
      gen_meta: { inspiration_only: true, content_id: id, page_id: pageId },
    })
    if (error) {
      await deleteObject(r2, key).catch(() => {})
      return NextResponse.json({ error: '参考图登记失败，请重试' }, { status: 500 })
    }
    return NextResponse.json({ reference: { id: materialId, title, url: await presignDownload(r2, key, 3600) } })
  } catch {
    return NextResponse.json({ error: '参考图读取或上传失败，请重新选择有效图片' }, { status: 502 })
  }
}
