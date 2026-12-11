import { NextResponse } from 'next/server'
import { randomUUID, createHash } from 'node:crypto'
import sharp from 'sharp'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { loadR2Config, putObject, materialKey } from '@/lib/r2'
import { pdfToImages, MAX_PDF_PAGES } from '@/lib/pdf'
import { getSettings } from '@/lib/settings'
import { tagMaterial } from '@/lib/ai/tag-material'

export const dynamic = 'force-dynamic'
export const maxDuration = 600

/**
 * PDF 入库：拆页 → 每页一张图 → 登记素材 → 自动打标。
 *
 * 走服务端而不是浏览器直传：拆页要跑 poppler，只能在服务端做。
 * 文件本身不落库，只留拆出来的图。
 */
export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const form = await req.formData()
  const file = form.get('file')
  if (!(file instanceof File)) return NextResponse.json({ error: '缺少文件' }, { status: 400 })
  if (file.size > 60 * 1024 * 1024) {
    return NextResponse.json({ error: 'PDF 超过 60MB' }, { status: 400 })
  }
  const maxPages = Math.min(Number(form.get('maxPages') ?? MAX_PDF_PAGES), 50)

  let pages
  try {
    pages = await pdfToImages(Buffer.from(await file.arrayBuffer()), { maxPages })
  } catch (e) {
    return NextResponse.json(
      { error: `拆页失败：${e instanceof Error ? e.message : '未知错误'}` }, { status: 400 },
    )
  }
  if (!pages.length) return NextResponse.json({ error: '这个 PDF 里没有可用页面' }, { status: 400 })

  const cfg = await loadR2Config(user.tenantId)
  const admin = createSupabaseAdmin()
  const base = file.name.replace(/\.pdf$/i, '').slice(0, 40)

  const rows = await Promise.all(pages.map(async (p) => {
    const id = randomUUID()
    const key = materialKey(user.tenantId!, id, '.jpg')
    const meta = await sharp(p.jpeg).metadata()
    await putObject(cfg, key, p.jpeg, 'image/jpeg')
    return {
      id, tenant_id: user.tenantId, kind: 'image',
      storage_key: key, mime_type: 'image/jpeg',
      width: meta.width ?? null, height: meta.height ?? null,
      size_bytes: p.jpeg.length,
      file_hash: createHash('sha256').update(p.jpeg).digest('hex'),
      title: `${base} 第 ${p.index} 页`,
      source: ['own','licensed','supplier','customer','stock','external','unknown','generated'].includes(String(form.get('source')))?String(form.get('source')):'unknown',
      license_note: `由 ${file.name} 第 ${p.index} 页转换`,
      uploaded_by: user.id,
    }
  }))

  const { data, error } = await admin.from('asset_material')
    .upsert(rows, { onConflict: 'tenant_id,file_hash', ignoreDuplicates: true })
    .select('id')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  const { auto_tag_on_upload } = await getSettings(user.tenantId, ['auto_tag_on_upload'])
  if (auto_tag_on_upload !== 'false' && data?.length) {
    const ids = data.map((r) => r.id as string)
    void (async () => {
      let cur = 0
      const worker = async () => {
        for (;;) {
          const i = cur++
          if (i >= ids.length) return
          await tagMaterial(user.tenantId!, ids[i], user.id).catch(() => {})
        }
      }
      await Promise.all(Array.from({ length: Math.min(4, ids.length) }, worker))
    })()
  }

  return NextResponse.json({
    pages: pages.length,
    created: data?.length ?? 0,
    duplicated: pages.length - (data?.length ?? 0),
    truncated: pages.length >= maxPages,
  })
}
