import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { loadR2Config, presignMany } from '@/lib/r2'
import { getSettings } from '@/lib/settings'
import { tagMaterial } from '@/lib/ai/tag-material'
import { listRegions } from '@/lib/materials/auto-pick'

export const dynamic = 'force-dynamic'

/** 列表：支持关键词、区域、季节、主体、版权状态筛选 */
export async function GET(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const u = new URL(req.url)
  const q = u.searchParams.get('q')?.trim()
  const region = u.searchParams.get('region')
  const season = u.searchParams.get('season')
  const subject = u.searchParams.get('subject')
  const usable = u.searchParams.get('usable')
  // 横幅上「只看这些」用它 —— 几百张里靠翻页找那一张不现实
  const notTravel = u.searchParams.get('not_travel')
  // 观感 1–2 分：技术上没毛病但难看，自动配图不会选它们
  const dull = u.searchParams.get('dull')
  // AI 生成的图单独能筛：它们的来历（哪条内容、什么提示词）在 gen_meta 里
  const source = u.searchParams.get('source')
  const kind = u.searchParams.get('kind')
  const library = u.searchParams.get('view') === 'library'
  const parsedLimit = Number(u.searchParams.get('limit') ?? (library ? 24 : 60))
  const parsedOffset = Number(u.searchParams.get('offset') ?? 0)
  const limit = Number.isSafeInteger(parsedLimit) ? Math.max(1,Math.min(parsedLimit,200)) : 24
  const offset = Number.isSafeInteger(parsedOffset) ? Math.max(0,parsedOffset) : 0
  const libraryFields = 'id,kind,title,storage_key,mime_type,width,height,duration_ms,size_bytes,tags,region,season,subject,source,usable,portrait_consent,used_count,last_used_at,created_at,ai_status,ai_is_travel_asset,ai_appeal,ai_quality,ai_orientation,ai_clear_zones'


  let query = createSupabaseAdmin()
    .from('asset_material')
    // 图库是全品牌共享的，多人协作时得看得出每张是谁传的
    .select(library ? libraryFields : '*, uploader:uploaded_by(name, email)', { count: 'exact' })
    .eq('tenant_id', user.tenantId)
    .order('created_at', { ascending: false })
    .range(offset, offset + limit - 1)

  // 标注已经有场景和地标，但旧搜索只看标题与tags，识别结果因此搜不到。
  const term=(q||'').replace(/[,.(){}"'\\]/g,' ').trim().slice(0,100)
  if (term) query = query.or(`title.ilike.%${term}%,tags.cs.{${term}},ai_keywords.cs.{${term}},ai_scene.ilike.%${term}%,ai_landmark.ilike.%${term}%`)

  if (region) query = query.eq('region', region)
  if (season) query = query.eq('season', season)
  if (subject) query = query.contains('subject', [subject])
  if (usable === 'false') query = query.eq('usable', false)
  if (usable === 'true') query = query.eq('usable', true)
  if (notTravel === '1') query = query.eq('ai_is_travel_asset', false)
  if (dull === '1') query = query.lte('ai_appeal', 2)
  if (source) query = query.eq('source', source)
  if (kind === 'media') query = query.in('kind', ['image', 'video'])
  else if (kind && ['image', 'video', 'audio'].includes(kind)) query = query.eq('kind', kind)

  const { data: rawRows, error, count } = await query
  const data = rawRows as unknown as Record<string,unknown>[] | null
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // 私有桶：批量签发短期读取 URL 供缩略图展示
  let urls: Record<string, string> = {}
  if (data?.length && !library) {
    try {
      const cfg = await loadR2Config(user.tenantId)
      urls = await presignMany(cfg, data.map((m) => m.storage_key as string))
    } catch {
      // R2 未配置时仍返回元数据，前端显示占位图
    }
  }

  // 地区没有固定词表，筛选项和输入建议只能来自图库里已有的值。
  // 要了才查：选图弹窗等别的调用方用不上，不必每次多一轮查询
  const regions = u.searchParams.get('regions') === '1' ? await listRegions(user.tenantId) : undefined

  return NextResponse.json({
    ...(regions ? { regions } : {}),
    materials: (data ?? []).map((m) => ({ ...m, url: library ? m.kind === 'image' ? `/api/materials/${m.id}/thumbnail` : null : urls[m.storage_key as string] ?? null })),
    total: count ?? 0,
  })
}

/** 上传完成后登记素材记录 */
export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const body = (await req.json().catch(() => null)) as {
    source?: string
    items: {
      id: string; key: string; title: string; mime: string
      width?: number; height?: number; duration_ms?: number; size?: number; hash?: string
    }[]
  } | null
  const items = body?.items, source = body?.source
  if (!Array.isArray(items) || items.length === 0) {
    return NextResponse.json({ error: '缺少素材' }, { status: 400 })
  }

  // 编号和存储路径都是浏览器传回来的，不能照单全收：路径一旦指到别的工作区，
  // 之后的预览、下载、删除都会按这条记录去签名，等于越权读写别人的文件。
  // 只认上传签名接口（materialKey）发出去的形状：本工作区前缀 + material/年/月/同一个编号.扩展名。
  const tenantPattern = user.tenantId.replace(/[^\w-]/g, '\\$&')
  for (const it of items) {
    if (!it || typeof it !== 'object') return NextResponse.json({ error: '素材信息格式不正确' }, { status: 400 })
    if (typeof it.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(it.id)) {
      return NextResponse.json({ error: '素材编号不正确，请重新上传' }, { status: 400 })
    }
    if (typeof it.key !== 'string' || it.key.includes('..')
        || !new RegExp(`^tenant/${tenantPattern}/material/\\d{4}/\\d{2}/${it.id}\\.[a-z0-9]+$`).test(it.key)) {
      return NextResponse.json({ error: '素材存储位置不正确，请重新上传' }, { status: 400 })
    }
    if (typeof it.mime !== 'string' || !/^(image|video)\/[\w.+-]+$/.test(it.mime)) {
      return NextResponse.json({ error: '素材类型不正确，请重新上传' }, { status: 400 })
    }
  }

  const origin=['own','licensed','supplier','customer','stock','external','unknown','generated'].includes(source||'')?source!:'unknown'
  const rows = items.map((it) => ({
    id: it.id,
    tenant_id: user.tenantId,
    kind: it.mime.startsWith('video/') ? 'video' : 'image',
    storage_key: it.key,
    mime_type: it.mime,
    width: it.width ?? null,
    height: it.height ?? null,
    duration_ms: it.duration_ms ?? null,
    size_bytes: it.size ?? null,
    file_hash: it.hash ?? null,
    title: it.title,
    // 来源可选填，只作记录不阻断使用
    source: origin,
    ai_status: it.mime.startsWith('video/') ? 'skipped' : 'pending',
    uploaded_by: user.id,
  }))

  const { data, error } = await createSupabaseAdmin()
    .from('asset_material')
    .upsert(rows, { onConflict: 'tenant_id,file_hash', ignoreDuplicates: true })
    .select('id, kind')

  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  // 上传后自动打标：不阻塞响应，前端轮询状态即可
  const { auto_tag_on_upload } = await getSettings(user.tenantId, ['auto_tag_on_upload'])
  if (auto_tag_on_upload !== 'false' && data?.length) {
    // 不阻塞响应；内部限并发，一次传几十张也不会打满供应商限流
    const ids = data.filter((r) => r.kind === 'image').map((r) => r.id as string)
    if (!ids.length) return NextResponse.json({ created: data.length, duplicated: items.length - data.length, autoTagging: false })
    void (async () => {
      let cursor = 0
      const worker = async () => {
        for (;;) {
          const i = cursor++
          if (i >= ids.length) return
          await tagMaterial(user.tenantId!, ids[i], user.id).catch(() => {})
        }
      }
      await Promise.all(Array.from({ length: Math.min(4, ids.length) }, worker))
    })()
  }

  return NextResponse.json({
    created: data?.length ?? 0,
    duplicated: items.length - (data?.length ?? 0),
    autoTagging: auto_tag_on_upload !== 'false',
  })
}
