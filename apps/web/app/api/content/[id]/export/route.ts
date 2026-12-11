import { NextResponse } from 'next/server'
import JSZip from 'jszip'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { loadR2Config, presignDownload } from '@/lib/r2'
import { composePublishCaption, captionContactUrl, confirmedProfileLink } from '@/lib/contact-cta'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

/**
 * 发布包：按平台分目录打包图片和正文。
 * 小红书走手动发布；下载包必须完整，不能把缺图的 ZIP 当作成功交付。
 */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const admin = createSupabaseAdmin()

  const { data: item } = await admin.from('content_item')
    .select('title, gen_mode, aigc_page_count, aigc_spec_id, account_ids, master_caption, master_hashtags, source_language').eq('id', id).eq('tenant_id', user.tenantId).maybeSingle()
  if (!item) return NextResponse.json({ error: '内容不存在' }, { status: 404 })

  const [{ data: renders, error: renderError }, { data: pages, error: pageError }] = await Promise.all([
    (() => {
      const q = admin.from('content_render').select('image_keys, cover_key, caption, hashtags, spec_id, account_id, status, engine, language')
        .eq('content_id', id).eq('tenant_id', user.tenantId)
      if (item.gen_mode === 'aigc') return q.eq('spec_id', item.aigc_spec_id).eq('language', item.source_language)
      return item.gen_mode === 'video' ? q.eq('status', 'done').eq('language', item.source_language) : q.eq('status', 'done')
    })(),
    admin.from('content_page').select('page_no, image_key, status')
      .eq('tenant_id', user.tenantId).eq('content_id', id).order('page_no'),
  ])
  if (renderError || pageError) return NextResponse.json({ error: '读取成品失败，请重试' }, { status: 500 })
  if (item.gen_mode === 'aigc' && (!pages?.length || pages.length !== Number(item.aigc_page_count)
    || pages.some((p, i) => p.status !== 'done' || !p.image_key || p.page_no !== i + 1))) {
    return NextResponse.json({ error: '整套页面尚未全部完成，不能导出缺页素材包' }, { status: 409 })
  }
  const { data: video } = item.gen_mode === 'video'
    ? await admin.from('video_project').select('output_key, cover_key').eq('tenant_id', user.tenantId).eq('content_id', id).eq('status', 'done').maybeSingle()
    : { data: null }
  if (!renders?.length && !pages?.length && !video?.output_key) return NextResponse.json({ error: '还没有生成成品' }, { status: 400 })

  const [{ data: specs }, { data: accounts }] = await Promise.all([
    admin.from('platform_spec').select('id, label, platform, form, caption_limit, hashtag_limit'),
    admin.from('social_account').select('id, name, spec_id, language, brand, handle').eq('tenant_id', user.tenantId),
  ])
  const specById = new Map((specs ?? []).map((s) => [s.id as string, s]))
  const accById = new Map((accounts ?? []).map((a) => [a.id as string, a]))

  const cfg = await loadR2Config(user.tenantId)
  const zip = new JSZip()
  const download = async (key: string) => {
    try {
      const response = await fetch(await presignDownload(cfg, key, 600), { signal: AbortSignal.timeout(60_000) })
      return response.ok ? await response.arrayBuffer() : null
    } catch { return null }
  }
  const incomplete = () => NextResponse.json({ error: '部分成品下载失败，未导出不完整素材包。请稍后重试。' }, { status: 502 })

  if (video?.output_key && !renders?.length) {
    const dir = zip.folder('海报视频')!
    for (const [key, name] of [[video.output_key, '海报视频.mp4'], [video.cover_key, '封面.jpg']]) {
      if (!key) continue
      const data = await download(key)
      if (!data) return incomplete()
      dir.file(name, data)
    }
    dir.file('发布正文.txt', composePublishCaption({ caption: item.master_caption || '', hashtags: item.master_hashtags || [],
      platform: '', language: item.source_language || 'zh-CN', includeContact: false }))
    dir.file('手动发布说明.txt', '不同平台联系方式展示不同，请优先使用建立发布任务后按平台生成的正文。Instagram 用私信或已设置的主页链接；YouTube Shorts 正文网址不能直接点击；TikTok 公开直发需应用审核。音乐署名与许可必须保留。')
  }

  // 多页 AIGC 在选发布账号之前就应该能下载；母版单独放一份，页序不会丢。
  if (pages?.length) {
    const dir = zip.folder('整套成品')!
    const files = await Promise.all(pages.map(async (p) => {
      const buf = await download(p.image_key as string)
      return buf ? { name: `${String(p.page_no).padStart(2, '0')}.png`, buf } : null
    }))
    if (files.some(f => !f)) return incomplete()
    for (const f of files) if (f) dir.file(f.name, f.buf)

    dir.file('统一文案.txt', composePublishCaption({ caption: item.master_caption || '', hashtags: item.master_hashtags || [],
      platform: '', language: item.source_language || 'zh-CN', includeContact: false }))
  }

  const usedNames = new Set<string>()
  for (const r of renders ?? []) {
    if (item.gen_mode === 'aigc' && (!r.caption?.trim() || !(item.account_ids ?? []).includes(r.account_id))) continue
    const acc = accById.get(r.account_id as string)
    const spec = specById.get((acc?.spec_id ?? r.spec_id) as string)

    // 目录按【账号】分，不能按平台 —— 两个小红书号会撞进同一个
    // 文件夹互相覆盖。同名再兜一层序号，避免账号重名时丢文件
    const base = ((acc?.name as string) ?? (spec?.label as string) ?? '未知账号')
      .replace(/[/\\?%*:|"<>]/g, '_')
    let folder = base
    for (let i = 2; usedNames.has(folder); i++) folder = `${base} (${i})`
    usedNames.add(folder)

    const dir = zip.folder(folder)
    if (!dir) continue

    // 账号正文可在建立任务前审核；图包必须配当前逐页成品，不能夹带重排前的旧图。
    const keys = item.gen_mode === 'aigc' ? (pages ?? []).map(p => p.image_key as string) : (r.image_keys ?? []) as string[]
    if (!keys.length) return incomplete()
    const files = await Promise.all(
      keys.map(async (k, i) => {
        const isVideo = r.engine === 'video'
        const buf = await download(k)
        return buf ? { name: `${String(i + 1).padStart(2, '0')}.${isVideo ? 'mp4' : 'png'}`, buf } : null
      }),
    )
    if (files.some(f => !f)) return incomplete()
    for (const f of files) if (f) dir.file(f.name, f.buf)

    if (r.engine === 'video' && r.cover_key) {
      const data = await download(r.cover_key)
      if (!data) return incomplete()
      dir.file('封面.jpg', data)
    }
    // 正文里带上账号和规格，运营手工发的时候不会贴错号
    const head = `【${acc?.name ?? ''}】${spec?.label ?? ''}\n${'-'.repeat(28)}\n`
    try {
      const caption = composePublishCaption({ caption: r.caption || '', hashtags: r.hashtags || [],
        platform: spec?.platform || '', language: ['aigc', 'video'].includes(item.gen_mode) ? r.language || item.source_language || 'zh-CN' : acc?.language || 'zh-CN',
        includeContact: r.engine !== 'video' || !!captionContactUrl(r.caption || ''),
        contactUrl: captionContactUrl(r.caption || '') || user.tenant?.brand_config?.contactLink,
        profileUrl: confirmedProfileLink(acc?.brand, acc?.handle), limit: spec?.caption_limit, hashtagLimit: spec?.hashtag_limit })
      dir.file('正文.txt', `${head}${caption}\n`)
    } catch { return NextResponse.json({ error: '正文超过平台限制，无法保留必要音乐授权，请修改后导出。' }, { status: 422 }) }
  }

  const buf = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
  const name = `${(item.title as string).replace(/[/\\?%*:|"<>]/g, '_')}.zip`

  return new NextResponse(new Uint8Array(buf), {
    headers: {
      'Content-Type': 'application/zip',
      // 中文文件名必须走 filename*，否则各浏览器表现不一
      'Content-Disposition': `attachment; filename="content.zip"; filename*=UTF-8''${encodeURIComponent(name)}`,
    },
  })
}
