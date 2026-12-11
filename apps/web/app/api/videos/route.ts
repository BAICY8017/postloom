import { attachOperationTasks } from '@/lib/operation-plan-server'
import { randomUUID } from 'node:crypto'
import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { loadR2Config, presignDownload, presignUpload } from '@/lib/r2'
import { draftVideoPlan, type VideoSegment } from '@/lib/ai/video-plan'
import { renderShortVideo } from '@/lib/render/short-video'
import { writeCaption } from '@/lib/ai/generate-copy'
import { selectedMusic, randomLibraryMusic, withMusicCredit } from '@/lib/video/music'

export const dynamic = 'force-dynamic'
export const maxDuration = 900

type Asset = { key: string; name: string; type: string; size: number; material_id?: string }

function validPlan(value: unknown, assets: Asset[], duration: number): value is VideoSegment[] {
  if (!Array.isArray(value) || !value.length || value.length > 12) return false
  const plan = value as VideoSegment[]
  return plan.every((segment) => Number.isInteger(segment.media_index)
    && segment.media_index >= 0 && segment.media_index < assets.length
    && Number.isInteger(segment.seconds) && segment.seconds >= 3 && segment.seconds <= 8
    && typeof segment.title === 'string' && segment.title.length <= 72
    && typeof segment.subtitle === 'string' && segment.subtitle.length <= 140
    && (segment.body == null || (typeof segment.body === 'string' && segment.body.length <= 180)))
    && plan.reduce((sum, segment) => sum + segment.seconds, 0) === duration
}

export async function GET(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const id = new URL(req.url).searchParams.get('id')
  const admin = createSupabaseAdmin()
  let query = admin.from('video_project').select('*').eq('tenant_id', user.tenantId).order('updated_at', { ascending: false }).limit(50)
  if (id) query = query.eq('id', id)
  const [{ data: projects, error }, { data: accounts }, { data: specs }, { data: langs }] = await Promise.all([
    query,
    admin.from('social_account').select('id, name, spec_id, language, enabled').eq('tenant_id', user.tenantId).eq('enabled', true).order('sort_order'),
    admin.from('platform_spec').select('id, platform'),
    admin.from('app_language').select('code, label').eq('enabled', true).order('sort_order'),
  ])
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  const cfg = await loadR2Config(user.tenantId).catch(() => null)
  const rows = await Promise.all((projects ?? []).map(async (project) => {
    const sourceAssets = (project.source_assets ?? []) as Asset[]
    const music = await selectedMusic(user.tenantId!, project.music_asset_id).catch(() => null)
    return {
      ...project,
      music: music ? { title: music.title, credit: music.credit, url: cfg ? await presignDownload(cfg, music.storage_key, 3600) : null } : null,
      source_assets: await Promise.all(sourceAssets.map(async (asset) => ({
        ...asset,
        url: cfg ? await presignDownload(cfg, asset.key, 3600).catch(() => null) : null,
      }))),
      cover_url: cfg && project.cover_key ? await presignDownload(cfg, project.cover_key as string, 3600).catch(() => null) : null,
      output_url: cfg && project.output_key ? await presignDownload(cfg, project.output_key as string, 3600).catch(() => null) : null,
    }
  }))
  return NextResponse.json({ projects: rows, accounts: accounts ?? [], specs: specs ?? [], languages: langs ?? [] })
}

export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const body = (await req.json()) as Record<string, unknown>
  const action = String(body.action ?? 'create')
  const admin = createSupabaseAdmin()

  if (action === 'create') {
    const { data, error } = await admin.from('video_project').insert({
      tenant_id: user.tenantId, title: String(body.title ?? '').trim() || '未命名短视频',
      brief: String(body.brief ?? '').trim(), language: String(body.language ?? 'en'),
      duration_seconds: Math.min(Math.max(Math.round(Number(body.duration) || 30), 15), 60),
      output_format: body.format === 'landscape' ? 'landscape' : 'vertical', created_by: user.id,
    }).select('id').single()
    return error ? NextResponse.json({ error: error.message }, { status: 500 }) : NextResponse.json({ id: data.id })
  }

  const id = String(body.id ?? '')
  const { data: project } = await admin.from('video_project').select('*').eq('tenant_id', user.tenantId).eq('id', id).maybeSingle()
  if (!project) return NextResponse.json({ error: '视频项目不存在' }, { status: 404 })
  if (project.content_id) return NextResponse.json({ error: '请在内容编辑器中打开这条视频', content_id: project.content_id }, { status: 409 })

  if (project.status === 'rendering') return NextResponse.json({ error: '正在生成，请完成后再编辑' }, { status: 409 })
  const update = async (values: Record<string, unknown>) => {
    const { data, error } = await admin.from('video_project').update({ ...values, updated_at: new Date().toISOString() })
      .eq('tenant_id', user.tenantId!).eq('id', id).eq('updated_at', project.updated_at).is('content_id', null).neq('status', 'rendering').select('id')
    if (error || !data?.length) throw new Error('内容已更新，请刷新后再试')
  }
  if (action === 'shuffle_music') {
    try {
      const music = await randomLibraryMusic(user.tenantId, project.music_asset_id)
      if (!music) throw new Error(project.music_asset_id ? '音乐库里没有其他可用音乐，请先添加音乐' : '音乐库暂无可用音乐，请先添加音乐')
      await update({ music_asset_id: music.id, status: project.plan.length ? 'planned' : 'draft', output_key: null, cover_key: null })
      return NextResponse.json({ ok: true })
    } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : '换曲失败' }, { status: 409 }) }
  }

  if (action === 'prepare_upload') {
    const files = (body.files ?? []) as { name: string; type: string; size: number }[]
    if (!files.length || files.length > 12) return NextResponse.json({ error: '请选择 1–12 个素材' }, { status: 400 })
    if (files.reduce((sum, file) => sum + Number(file.size || 0), 0) > 1536 * 1024 * 1024) {
      return NextResponse.json({ error: '本次素材合计不能超过 1.5GB' }, { status: 400 })
    }
    const allowed = ['image/jpeg', 'image/png', 'image/webp', 'video/mp4', 'video/quicktime']
    try {
      const cfg = await loadR2Config(user.tenantId)
      const uploads = await Promise.all(files.map(async (file) => {
        if (!allowed.includes(file.type)) throw new Error(`${file.name}：仅支持 JPG、PNG、WebP、MP4、MOV`)
        if (file.size <= 0 || file.size > 500 * 1024 * 1024) throw new Error(`${file.name}：文件为空或超过 500MB`)
        const ext = file.name.match(/\.[a-z0-9]+$/i)?.[0]?.toLowerCase() ?? (file.type.startsWith('video/') ? '.mp4' : '.jpg')
        const key = `tenant/${user.tenantId}/video/${id}/source/${randomUUID()}${ext}`
        return { key, name: file.name, type: file.type, size: file.size, uploadUrl: await presignUpload(cfg, key, file.type, 1800) }
      }))
      return NextResponse.json({ uploads })
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : '准备上传失败' }, { status: 400 })
    }
  }

  if (action === 'attach') {
    const assets = (body.assets ?? []) as Asset[]
    const prefix = `tenant/${user.tenantId}/video/${id}/source/`
    if (!assets.length || assets.some((asset) => !asset.key.startsWith(prefix))) return NextResponse.json({ error: '素材路径无效' }, { status: 400 })
    try {
      await update({ source_assets: assets, status: 'draft', plan: [], output_key: null, cover_key: null })
      return NextResponse.json({ ok: true })
    } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : '保存素材失败' }, { status: 409 }) }
  }

  if (action === 'attach_library') {
    const materialIds = [...new Set((Array.isArray(body.material_ids) ? body.material_ids : [])
      .filter((value): value is string => typeof value === 'string' && Boolean(value)))]
    if (!materialIds.length || materialIds.length > 12) return NextResponse.json({ error: '请选择 1–12 个素材' }, { status: 400 })
    const { data: materials } = await admin.from('asset_material')
      .select('id, storage_key, title, mime_type, size_bytes, kind')
      .eq('tenant_id', user.tenantId).eq('usable', true).in('id', materialIds)
    if (!materials || materials.length !== materialIds.length || materials.some((item) => !['image', 'video'].includes(item.kind as string))) {
      return NextResponse.json({ error: '有素材不存在、未登记来源或不可用于发布' }, { status: 400 })
    }
    const byId = new Map(materials.map((item) => [item.id as string, item]))
    const assets: Asset[] = materialIds.map((materialId) => {
      const item = byId.get(materialId)!
      return { material_id: materialId, key: item.storage_key as string, name: item.title as string,
        type: (item.mime_type as string) || (item.kind === 'video' ? 'video/mp4' : 'image/jpeg'), size: Number(item.size_bytes ?? 0) }
    })
    try {
      await update({ source_assets: assets, status: 'draft', plan: [], output_key: null, cover_key: null })
      return NextResponse.json({ ok: true })
    } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : '保存素材失败' }, { status: 409 }) }
  }

  if (action === 'plan') {
    const brief = String(body.brief ?? project.brief ?? '').trim()
    const language = String(body.language ?? project.language ?? 'en')
    const duration = Math.min(Math.max(Math.round(Number(body.duration) || Number(project.duration_seconds) || 30), 15), 60)
    const assets = (project.source_assets ?? []) as Asset[]
    if (!brief || !assets.length) return NextResponse.json({ error: '请先填写宣传要求并上传素材' }, { status: 400 })
    try {
      const result = await draftVideoPlan({ tenantId: user.tenantId, userId: user.id, brief, language, duration, assets })
      const music = project.music_asset_id ? await selectedMusic(user.tenantId, project.music_asset_id) : await randomLibraryMusic(user.tenantId)
      await update({ music_asset_id: music?.id ?? null, title: String(body.title ?? project.title).trim(), brief, language, duration_seconds: duration,
        output_format: body.format === 'landscape' ? 'landscape' : 'vertical', plan: result.segments,
        music_mood: result.musicMood, music_reason: result.musicReason, status: 'planned', output_key: null, cover_key: null, error_msg: null })
      return NextResponse.json({ ok: true, plan: result.segments })
    } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : '生成分镜失败' }, { status: 500 }) }
  }

  if (action === 'save_plan') {
    const plan = (body.plan ?? []) as VideoSegment[]
    const assets = (project.source_assets ?? []) as Asset[]
    if (!validPlan(plan, assets, Number(project.duration_seconds))) {
      return NextResponse.json({ error: `每段需为 3–8 秒，全部镜头总计必须是 ${project.duration_seconds} 秒` }, { status: 400 })
    }
    const format = body.format === 'landscape' ? 'landscape' : 'vertical'
    const coverSegment = Math.min(Math.max(Math.round(Number(body.cover_segment) || 0), 0), plan.length - 1)
    const musicMood = String(body.music_mood ?? project.music_mood ?? 'cinematic calm').trim().slice(0, 80)
    try {
      await update({ plan, output_format: format, cover_segment: coverSegment,
        music_mood: musicMood, status: 'planned', output_key: null, cover_key: null })
      return NextResponse.json({ ok: true })
    } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : '保存分镜失败' }, { status: 409 }) }
  }

  if (action === 'render') {
    const assets = (project.source_assets ?? []) as Asset[]
    const plan = (project.plan ?? []) as VideoSegment[]
    if (!validPlan(plan, assets, Number(project.duration_seconds))) return NextResponse.json({ error: '请先保存有效分镜，镜头总时长必须等于成片时长' }, { status: 400 })
    let music: Awaited<ReturnType<typeof selectedMusic>>
    try {
      music = project.music_asset_id ? await selectedMusic(user.tenantId, project.music_asset_id) : await randomLibraryMusic(user.tenantId)
      // 先抢占并固定曲目，再开始耗时编码；失败重试也沿用这首。
      await update({ music_asset_id: music?.id ?? null, status: 'rendering', output_key: null, cover_key: null, error_msg: null })
    } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : '准备配乐失败' }, { status: 409 }) }
    try {
      const result = await renderShortVideo({ tenantId: user.tenantId, projectId: id, assets, plan,
        language: project.language as string, format: project.output_format === 'landscape' ? 'landscape' : 'vertical', coverSegment: Number(project.cover_segment ?? 0), musicKey: music?.storage_key })
      await admin.from('video_project').update({ output_key: result.outputKey, cover_key: result.coverKey, status: 'done', updated_at: new Date().toISOString() }).eq('tenant_id', user.tenantId).eq('id', id)
      return NextResponse.json({ ok: true })
    } catch (error) {
      const message = error instanceof Error ? error.message : '视频渲染失败'
      await admin.from('video_project').update({ status: 'failed', error_msg: message, updated_at: new Date().toISOString() }).eq('tenant_id', user.tenantId).eq('id', id)
      return NextResponse.json({ error: message }, { status: 500 })
    }
  }

  if (action === 'create_tasks') {
    if (project.status !== 'done' || !project.output_key) return NextResponse.json({ error: '请先完成并审核视频' }, { status: 400 })
    if (project.content_id) return NextResponse.json({ error: '这个成片已经建立过发布任务', content_id: project.content_id }, { status: 409 })
    const accountIds = [...new Set((Array.isArray(body.account_ids) ? body.account_ids : []).filter((value): value is string => typeof value === 'string' && Boolean(value)))]
    if (!accountIds.length) return NextResponse.json({ error: '请至少选择一个发布账号' }, { status: 400 })
    const { data: accounts } = await admin.from('social_account').select('id, spec_id, language').eq('tenant_id', user.tenantId).eq('enabled', true).in('id', accountIds)
    if (!accounts?.length || accounts.length !== accountIds.length || accounts.some((account) => account.language !== project.language)) return NextResponse.json({ error: '请选择与成片语言一致的有效账号' }, { status: 400 })
    const { data: accountSpecs } = await admin.from('platform_spec').select('id, platform').in('id', accounts.map((account) => account.spec_id))
    if (accountSpecs?.length !== new Set(accounts.map((account) => account.spec_id)).size) {
      return NextResponse.json({ error: '有账号没有有效的平台规格' }, { status: 400 })
    }
    const platforms = new Set((accountSpecs ?? []).map((spec) => spec.platform))
    if ([...platforms].some((platform) => !['instagram', 'tiktok', 'youtube'].includes(platform as string))) {
      return NextResponse.json({ error: '短视频第一版只支持 Instagram、TikTok 和 YouTube' }, { status: 400 })
    }
    if (project.output_format === 'landscape' && [...platforms].some((platform) => platform !== 'youtube')) {
      return NextResponse.json({ error: 'YouTube 横版成片只能选择 YouTube 账号' }, { status: 400 })
    }
    let music: Awaited<ReturnType<typeof selectedMusic>>
    try { music = await selectedMusic(user.tenantId, project.music_asset_id) }
    catch { return NextResponse.json({ error: '背景音乐不可用，请重新选择并合成' }, { status: 400 }) }
    const caption = withMusicCredit(project.brief, music?.credit || '')
    const { data: content, error: contentError } = await admin.from('content_item').insert({
      tenant_id: user.tenantId, template_id: null, topic_type: 'video', gen_mode: 'video', title: project.title,
      brief: project.brief, source_language: project.language, account_ids: accounts.map((account) => account.id),
      fields: { video_plan: project.plan, video_format: project.output_format, music_mood: project.music_mood }, master_caption: caption, master_hashtags: [], created_by: user.id,
    }).select('id').single()
    if (contentError) return NextResponse.json({ error: contentError.message }, { status: 500 })
    const now = new Date().toISOString()
    // 抢占项目，防止两个浏览器同时点按钮建立出两套发布任务。
    const { data: claimed } = await admin.from('video_project').update({ content_id: content.id, updated_at: now })
      .eq('tenant_id', user.tenantId).eq('id', id).eq('updated_at', project.updated_at).eq('status', 'done').is('content_id', null).select('id').maybeSingle()
    if (!claimed) {
      await admin.from('content_item').delete().eq('tenant_id', user.tenantId).eq('id', content.id)
      return NextResponse.json({ error: '内容已更新或已建立发布任务，请刷新后再试' }, { status: 409 })
    }
    const { error: renderError } = await admin.from('content_render').upsert(accounts.map((account) => ({
      tenant_id: user.tenantId, content_id: content.id, account_id: account.id, spec_id: account.spec_id,
      language: account.language, engine: 'video', status: 'done', image_keys: [project.output_key], cover_key: project.cover_key,
      caption, hashtags: [], rendered_at: now,
    })), { onConflict: 'content_id,account_id,language' })
    if (renderError) {
      await admin.from('content_item').delete().eq('tenant_id', user.tenantId).eq('id', content.id)
      await admin.from('video_project').update({ content_id: null, updated_at: new Date().toISOString() }).eq('tenant_id', user.tenantId).eq('id', id).eq('content_id', content.id)
      return NextResponse.json({ error: renderError.message }, { status: 500 })
    }
    const { error: taskError } = await admin.from('publish_task').upsert(accounts.map((account) => ({ tenant_id: user.tenantId, content_id: content.id, account_id: account.id, created_by: user.id })), { onConflict: 'content_id,account_id' })
    if (taskError) {
      await admin.from('content_item').delete().eq('tenant_id', user.tenantId).eq('id', content.id)
      await admin.from('video_project').update({ content_id: null, updated_at: new Date().toISOString() }).eq('tenant_id', user.tenantId).eq('id', id).eq('content_id', content.id)
      return NextResponse.json({ error: taskError.message }, { status: 500 })
    }
    await attachOperationTasks(user.tenantId, content.id)
    await Promise.all(accounts.map(async (account) => {
      const copy = await writeCaption(user.tenantId!, content.id, account.id as string, user.id).catch(() => null)
      if (!copy) return
      await admin.from('content_render').update({ caption: withMusicCredit(copy.caption, music?.credit || ''), hashtags: copy.hashtags })
        .eq('tenant_id', user.tenantId!).eq('content_id', content.id).eq('account_id', account.id)
    }))
    return NextResponse.json({ ok: true, content_id: content.id, created: accounts.length })
  }
  return NextResponse.json({ error: '未知操作' }, { status: 400 })
}
