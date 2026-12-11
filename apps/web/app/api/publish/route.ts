import { attachOperationTasks } from '@/lib/operation-plan-server'
import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin, writeAudit } from '@/lib/supabase/server'
import { loadR2Config, presignMany } from '@/lib/r2'
import { refreshContentPublishStatus } from '@/lib/publish-status'
import { composePublishCaption, captionContactUrl, confirmedProfileLink } from '@/lib/contact-cta'
import { contentLanguage } from '@/lib/content-language'
import { publicationOperators } from '@/lib/publish-operator'
import { publicationList } from '@/lib/publication-list'
import { mergePublicationRecords, snapshotStatus, type PublicationRecord } from '@/lib/publication-records'
import { allPublicationTasks, readPublicationSnapshot } from '@/lib/publication-snapshot'
import {readNativePublicationSnapshot} from '@/lib/native-publication-snapshot'
import {withNativePublications,nativeCoverage} from '@/lib/native-publications'

import { publicationBucket } from '@/lib/publish-delivery'
import { invalidate } from '@/lib/cache'

export const dynamic = 'force-dynamic'

/**
 * 发布任务。
 * 小红书下载素材包后人工发布；其它支持的平台通过 Postiz 交付。
 * 无论自动或手工，一条内容 × 一个账号的状态都落在这里。
 */
export async function GET(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const u = new URL(req.url)
  const admin = createSupabaseAdmin()

  let records: PublicationRecord[], synchronization, native
  try {
    const [raw, snapshot, nativeSnapshot] = await Promise.all([allPublicationTasks(user.tenantId), readPublicationSnapshot(user.tenantId),readNativePublicationSnapshot(user.tenantId)])
    records = withNativePublications(mergePublicationRecords(raw as PublicationRecord[], snapshot.posts),nativeSnapshot)
    native=nativeCoverage(nativeSnapshot)
    synchronization = snapshotStatus(snapshot)
  } catch { return NextResponse.json({ error: '发布列表读取失败，请重试' }, { status: 503 }) }
  const contentFilter = u.searchParams.get('content_id')
  const taskFilter = u.searchParams.get('task_id')
  // 先合并平台结果再缩小范围，避免把关联的旧记录重复计数。
  records = records.filter(t => (!contentFilter || t.content_id === contentFilter) && (!taskFilter || t.id === taskFilter))
  const titles = new Map<string, string>()
  if (u.searchParams.get('q')?.trim()) {
    const ids = [...new Set(records.filter(t => !t.content_title && t.content_id).map(t => t.content_id!))]
    for (let offset = 0; offset < ids.length; offset += 200) {
      const result = await admin.from('content_item').select('id,title')
        .eq('tenant_id', user.tenantId).in('id', ids.slice(offset, offset + 200))
      if (result.error) return NextResponse.json({ error: '内容标题读取失败，请重试' }, { status: 503 })
      for (const content of result.data ?? []) titles.set(content.id, content.title)
    }
  }
  const [{ data: accounts, error: accountError }, { data: specs, error: specError }] = await Promise.all([
    admin.from('social_account').select('id, name, spec_id, language, handle, brand').eq('tenant_id', user.tenantId),
    // 平台规格是共享字典，没有租户列。
    admin.from('platform_spec').select('id, platform, caption_limit, hashtag_limit'),
  ])
  if (accountError || specError) return NextResponse.json({ error: '账号读取失败，请重试' }, { status: 503 })
  const accountById = new Map((accounts || []).map(a => [a.id, a]))
  const platformBySpec = new Map((specs || []).map(s => [s.id, s.platform]))
  const listing = publicationList(records.map(t => {
    const account = accountById.get(t.account_id || '')
    return { ...t, content_title: String(t.content_title || titles.get(t.content_id || '') || '未命名内容'),
      account_name: t.account_name || account?.name || '账号已删除', platform: t.platform || platformBySpec.get(account?.spec_id || '') || '' }
  }), u.searchParams)
  const tasks = listing.tasks
  const localTasks = tasks.filter(t => !t.external_record)
  const contentIds = [...new Set(localTasks.map(t => t.content_id).filter((id): id is string => !!id))]
  const [operators, contentResults] = await Promise.all([
    publicationOperators(user.tenantId, localTasks),
    Promise.all(Array.from({ length: Math.ceil(contentIds.length / 200) }, (_, index) =>
      admin.from('content_item').select('id,title,gen_mode,source_language')
        .eq('tenant_id', user.tenantId).in('id', contentIds.slice(index * 200, (index + 1) * 200)))),
  ])
  if (contentResults.some(result => result.error)) return NextResponse.json({ error: '内容详情读取失败，请重试' }, { status: 503 })
  const contents = contentResults.flatMap(result => result.data ?? [])
  const renders: Array<Record<string, unknown>> = []
  const accountIds = [...new Set(localTasks.map(t => t.account_id).filter((id): id is string => !!id))]
  if (contentIds.length && accountIds.length) {
    for (let offset = 0; ; offset += 500) {
      const result = await admin.from('content_render')
        .select('content_id, account_id, cover_key, image_keys, caption, hashtags, status, engine, language')
        .eq('tenant_id', user.tenantId).in('content_id', contentIds).in('account_id', accountIds)
        .order('id').range(offset, offset + 499)
      if (result.error) return NextResponse.json({ error: '成品读取失败，请重试' }, { status: 503 })
      renders.push(...result.data)
      if (result.data.length < 500) break
    }
  }

  // 封面缩略图，一次签完
  const keys = (renders ?? []).map((r) => r.cover_key as string).filter(Boolean)
  let urls: Record<string, string> = {}
  if (keys.length) {
    try { urls = await presignMany(await loadR2Config(user.tenantId), [...new Set(keys)]) }
    catch { /* R2 不可用时不带缩略图，列表照常能用 */ }
  }

  const cById = new Map((contents ?? []).map((c) => [c.id as string, c]))
  const aById = new Map((accounts ?? []).map((a) => [a.id as string, a]))
  const pBySpec = new Map((specs ?? []).map((s) => [s.id as string, s]))
  const rKey = (c: string, a: string, l: string) => `${c}|${a}|${l}`
  const rMap = new Map((renders ?? []).map((r) =>
    [rKey(r.content_id as string, r.account_id as string, r.language as string), r]))

  return NextResponse.json({
    synchronization, native, total: listing.total, page: listing.page, pages: listing.pages, counts: listing.counts,
    tasks: (tasks ?? []).map((t) => {
      if (t.external_record) return { ...t, cover: null, images: 0, hashtags: [], publish_caption: t.caption || '', render_ok: true, render_engine: '' }
      const account = aById.get(t.account_id as string)
      const language = contentLanguage(cById.get(t.content_id as string) ?? {}, account?.language as string)
      const r = rMap.get(rKey(t.content_id as string, t.account_id as string, language))
      const platformSpec = pBySpec.get(account?.spec_id as string)
      const platform = (platformSpec?.platform as string) ?? ''
      const caption = (r?.caption as string) ?? ''
      const hashtags = (r?.hashtags ?? []) as string[]
      const contactUrl = captionContactUrl(caption) || user.tenant?.brand_config?.contactLink
      // 视频正文会重组音乐署名，原独立网址可能被清理；发布时仍需补上品牌咨询入口。
      const includeContact = true
      const profileUrl = confirmedProfileLink(account?.brand, account?.handle)
      let publishCaption = '', captionError = ''
      try {
        publishCaption = composePublishCaption({ caption, hashtags, platform, language, includeContact,
          contactUrl, profileUrl, limit: platformSpec?.caption_limit as number | null,
          hashtagLimit: platformSpec?.hashtag_limit as number | null })
      } catch { captionError = '正文超出平台限制，无法完整保留联系引导和音乐授权。请修改后发布。' }
      const effectiveContactUrl = contactUrl || captionContactUrl(publishCaption)
      return {
        ...t,
        ...operators.get(t.id as string),
        content_title: cById.get(t.content_id as string)?.title ?? '(已删除)',
        account_name: aById.get(t.account_id as string)?.name ?? '(已删除)',
        platform,
        account_language: language,
        cover: r?.cover_key ? urls[r.cover_key as string] ?? null : null,
        images: ((r?.image_keys ?? []) as string[]).length,
        caption,
        hashtags,
        caption_error: captionError,
        contact_setup_needed: includeContact && ['instagram', 'tiktok', 'youtube'].includes(platform) && (!profileUrl || profileUrl !== effectiveContactUrl),
        contact_url: effectiveContactUrl || '',
        contact_profile_url: profileUrl,
        publish_caption: publishCaption,
        render_ok: r?.status === 'done',
        render_engine: (r?.engine as string) ?? '',
      }
    }),
  })
}

/** 把一条内容的目标账号铺成发布任务 */
export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const { content_id, scheduled_at } = (await req.json()) as {
    content_id?: string; scheduled_at?: string | null
  }
  if (!content_id) return NextResponse.json({ error: '缺少内容' }, { status: 400 })

  const admin = createSupabaseAdmin()
  const { data: item } = await admin.from('content_item')
    .select('account_ids, gen_mode, aigc_spec_id, source_language, master_caption, master_hashtags')
    .eq('id', content_id).eq('tenant_id', user.tenantId).maybeSingle()
  if (!item) return NextResponse.json({ error: '内容不存在' }, { status: 404 })
  if (item.gen_mode === 'video') return NextResponse.json({ error: '请在海报视频编辑器中确认成片并建立发布任务' }, { status: 409 })

  const wanted = (item.account_ids ?? []) as string[]
  let q = admin.from('social_account').select('id, spec_id, language')
    .eq('tenant_id', user.tenantId).eq('enabled', true).order('sort_order')
  if (wanted.length) q = q.in('id', wanted)
  const { data: accs } = await q
  if (!accs?.length) return NextResponse.json({ error: '这条内容没有目标账号' }, { status: 400 })

  /* 成品冻结与任务去重统一在数据库事务完成。 */
  const { data: created, error: prepareError } = await admin.rpc('prepare_image_publication', {
    p_tenant: user.tenantId, p_content: content_id, p_user: user.id, p_scheduled: scheduled_at ?? null,
  })
  if (prepareError) return NextResponse.json({ error: prepareError.message }, { status: 409 })
  try { await attachOperationTasks(user.tenantId, content_id) }
  catch (error) { return NextResponse.json({error:error instanceof Error?error.message:'每日计划关联失败，请核对原任务'},{status:409}) }
  await refreshContentPublishStatus(user.tenantId, content_id)
  return NextResponse.json({ ok: true, created: Number(created) || 0 })
}

export async function PATCH(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })

  const b = (await req.json()) as {
    id?: string; status?: string; scheduled_at?: string | null
    published_url?: string; note?: string; close_reason?: string
  }
  if (!b.id) return NextResponse.json({ error: '缺少 id' }, { status: 400 })
  if (b.close_reason !== undefined) {
    if (typeof b.close_reason !== 'string' || b.close_reason.trim().length < 8 || b.close_reason.length > 500) return NextResponse.json({error:'请填写8至500字的核对结论与结案原因'},{status:400})
    const admin = createSupabaseAdmin()
    const {data: task, error} = await admin.from('publish_task').select('*').eq('tenant_id',user.tenantId).eq('id',b.id).maybeSingle()
    if (error) return NextResponse.json({error:'读取任务失败，请重试'},{status:503})
    if (!task) return NextResponse.json({error:'任务不存在'},{status:404})
    if (['submitting','submission_unknown','queued','scheduled'].includes(task.postiz_status || '')) return NextResponse.json({error:'任务仍在提交或处理中，先核对平台，不能直接结案'},{status:409})
    if (task.closed_at) return NextResponse.json({error:'任务已经结案，请刷新查看'},{status:409})
    let records: PublicationRecord[]
    try {
      const [snapshot,native] = await Promise.all([readPublicationSnapshot(user.tenantId),readNativePublicationSnapshot(user.tenantId)])
      records = withNativePublications(mergePublicationRecords([task as PublicationRecord],snapshot.posts,false),native,false)
    } catch { return NextResponse.json({error:'暂时无法核对任务，请稍后重试'},{status:503}) }
    if (records.length !== 1 || publicationBucket(records[0]) !== 'attention') return NextResponse.json({error:'只能对已核实的异常任务结案；正常公开、收件箱和处理中任务不能在此关闭'},{status:409})
    const now = new Date().toISOString()
    // 只补结案记录，保留原编号、交付结果和素材锁；后续平台回查不得抹掉运营决定。
    let update = admin.from('publish_task').update({closed_at:now,closed_reason:b.close_reason.trim(),closed_username:user.email?.split('@')[0] || '运营人员',updated_at:now})
      .eq('tenant_id',user.tenantId).eq('id',b.id).is('closed_at',null)
    update = task.postiz_post_id ? update.eq('postiz_post_id',task.postiz_post_id) : update.is('postiz_post_id',null)
    update = task.postiz_status ? update.eq('postiz_status',task.postiz_status) : update.is('postiz_status',null)
    update = task.postiz_checked_at ? update.eq('postiz_checked_at',task.postiz_checked_at) : update.is('postiz_checked_at',null)
    const saved = await update.select('id').maybeSingle()
    if (saved.error) return NextResponse.json({error:'结案保存失败，请重试'},{status:503})
    if (!saved.data) return NextResponse.json({error:'任务刚刚变化，请刷新后重新核对'},{status:409})
    invalidate(`dashboard:${user.tenantId}:`)
    await writeAudit({tenantId:user.tenantId,userId:user.id,action:'close_publish_task',entityType:'publish_task',entityId:b.id,after:{reason:b.close_reason.trim(),postiz_post_id:task.postiz_post_id}}).catch(()=>{})
    return NextResponse.json({ok:true,message:'已结案，保留历史记录，不再列为待处理；未删除原帖、取消平台任务或重新发送。'})
  }
  if (b.status !== undefined && !['pending','ready','published','skipped','failed'].includes(b.status)) return NextResponse.json({error:'请选择有效的任务状态'},{status:400})
  if (b.status === 'published' || b.published_url) {
    try {
      const url=new URL(b.published_url || '')
      if(url.protocol!=='https:'||url.username||url.password||url.toString().length>2048)throw new Error()
    }catch{return NextResponse.json({error:'人工标记已发前，请填写有效的 HTTPS 公开帖子链接'},{status:400})}
  }

  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  for (const k of ['status', 'scheduled_at', 'published_url', 'note'] as const) {
    if (k in b) patch[k] = b[k]
  }
  // 标记已发布时自动记时间，人不用再填一次
  if (b.status === 'published') {
    const now = new Date().toISOString()
    patch.published_at = now
    patch.submitted_by = user.id
    patch.submitted_username = user.email?.split('@')[0] || null
    patch.submitted_at = now
  }
  if (b.status === 'pending' || b.status === 'ready') patch.published_at = null

  const admin = createSupabaseAdmin()
  let update = admin.from('publish_task').update(patch).eq('id', b.id).eq('tenant_id', user.tenantId)
  // 平台已经接手的状态不能靠本地切换抹掉，否则删除保护和防重复提交都会失效。
  if (['status', 'scheduled_at', 'published_url'].some((key) => key in b)) {
    update = update.is('closed_at', null).is('postiz_post_id', null).is('postiz_status', null).neq('status', 'published').is('published_at', null)
  }
  const { data: task, error } = await update.select('content_id').maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!task) return NextResponse.json({ error: '任务已提交平台或已发布，不能直接更改状态；请先核对 Postiz' }, { status: 409 })
  if (task?.content_id) await refreshContentPublishStatus(user.tenantId, task.content_id)
  return NextResponse.json({ ok: true })
}

export async function DELETE(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const id = new URL(req.url).searchParams.get('id')
  if (!id) return NextResponse.json({ error: '缺少 id' }, { status: 400 })

  const admin = createSupabaseAdmin()
  const { data: task, error } = await admin.from('publish_task')
    .delete().eq('id', id).eq('tenant_id', user.tenantId)
    .is('postiz_post_id', null).is('postiz_status', null).neq('status', 'published').is('published_at', null).is('published_url', null)
    .select('content_id').maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!task) return NextResponse.json({ error: '任务已提交平台或已发布，不能直接删除；请先核对 Postiz' }, { status: 409 })
  if (task?.content_id) await refreshContentPublishStatus(user.tenantId, task.content_id)
  return NextResponse.json({ ok: true })
}
