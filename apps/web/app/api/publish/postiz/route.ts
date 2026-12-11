import { NextResponse } from 'next/server'
import { contentLanguage } from '@/lib/content-language'
import { getCurrentUser, createSupabaseAdmin, writeAudit } from '@/lib/supabase/server'
import { loadR2Config, presignDownload } from '@/lib/r2'
import {
  createPostizPost,
  listPostizIntegrations,
  listPostizPosts,
  matchPostizIntegration,
  PostizError,
  uploadPostizFromUrl,
} from '@/lib/postiz'
import { normalizeHashtags } from '@/lib/hashtags'
import { refreshContentPublishStatus } from '@/lib/publish-status'
import { composePublishCaption, captionContactUrl, confirmedProfileLink, CONTACT_LABELS } from '@/lib/contact-cta'
import { ensurePublishVideo } from '@/lib/publish-video'
import { syncPostizTasks, type SyncTask } from '@/lib/postiz-sync'
import { assertOutputLanguage, assertLocalizedFields } from '@/lib/ai/output-language'
import { clipText } from '@/lib/render/typeset'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

// 正文里这些行不是主题：网址、话题标签、联系引导（含旧前缀，见 CONTACT_LABELS）和音乐署名，不能拿来当视频标题。
const NOT_A_TITLE = new RegExp(`https?:|^#|^✉|^\\[Music|^(?:${CONTACT_LABELS})(?:\\s*[:：]|$)`, 'i')

const IMAGE_PLATFORMS = new Set(['facebook', 'instagram', 'threads', 'x'])
const VIDEO_PLATFORMS = new Set(['tiktok', 'youtube'])

function postSettings(platform: string, title: string, isAigc: boolean) {
  if (platform === 'instagram') {
    // Postiz 根据单个 MP4 自动发布 Reel；post_type 本身只接受 post / story。
    return { __type: 'instagram', post_type: 'post', is_trial_reel: false, collaborators: [] }
  }
  if (platform === 'x') {
    return {
      __type: 'x', who_can_reply_post: 'everyone', community: '',
      made_with_ai: isAigc, paid_partnership: false,
    }
  }
  if (platform === 'facebook') return { __type: 'facebook' }
  if (platform === 'threads') return { __type: 'threads' }
  if (platform === 'tiktok') {
    return {
      __type: 'tiktok', title: title.slice(0, 90), privacy_level: 'PUBLIC_TO_EVERYONE',
      duet: true, stitch: true, comment: true, brand_content_toggle: false,
      brand_organic_toggle: false, video_made_with_ai: isAigc,
      autoAddMusic: 'no',
      content_posting_method: 'UPLOAD',
    }
  }
  if (platform === 'youtube') {
    return {
      __type: 'youtube', title: title.slice(0, 100), type: 'public',
      selfDeclaredMadeForKids: 'no', thumbnail: null, tags: [],
    }
  }
  throw new PostizError('这个平台尚未配置自动发布规则', 400)
}

function publicError(error: unknown) {
  const known = error instanceof PostizError ? error : new PostizError('Postiz 发布失败，请稍后重试')
  return NextResponse.json({ error: known.message }, { status: known.status })
}

export async function POST(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const tenantId = user.tenantId
  const body = (await req.json()) as { task_id?: string }
  if (!body.task_id) return NextResponse.json({ error: '缺少发布任务' }, { status: 400 })

  const admin = createSupabaseAdmin()
  const { data: task } = await admin.from('publish_task')
    .select('id, content_id, account_id, status, closed_at, scheduled_at, created_at, postiz_post_id, postiz_status')
    .eq('tenant_id', tenantId).eq('id', body.task_id).maybeSingle()
  if (!task) return NextResponse.json({ error: '发布任务不存在' }, { status: 404 })
  if (task.closed_at) return NextResponse.json({ error: '这条任务已经结案，不再发送；请保留历史记录' }, { status: 409 })
  if (task.status === 'published') return NextResponse.json({ error: '这条任务已经发布，不能重复发送' }, { status: 409 })
  if (task.postiz_post_id) {
    if (task.postiz_status !== 'failed') {
      return NextResponse.json({ error: '这条任务已经交给 Postiz，请刷新发布结果，不要重复发送' }, { status: 409 })
    }
    // Postiz 里可以人工重试旧任务；本地 failed 不代表外部永远失败，释放前必须重新核对。
    try {
      const center = new Date(task.scheduled_at ?? task.created_at).getTime()
      const oldPosts = await listPostizPosts(tenantId, new Date(center - 7 * 86400_000).toISOString(), new Date(Math.max(Date.now(), center) + 7 * 86400_000).toISOString())
      const oldPost = oldPosts.find(p => p.id === task.postiz_post_id)
      if (!oldPost || oldPost.state !== 'ERROR' || oldPost.releaseURL) {
        return NextResponse.json({ error: '原任务状态已变化或尚未核实，请先点「重新核对结果」，不会重复提交。' }, { status: 409 })
      }
    } catch { return NextResponse.json({ error: '暂时无法确认原任务状态，未重新发送，请稍后核对。' }, { status: 503 }) }
    const { data: released } = await admin.from('publish_task').update({
      postiz_post_id: null, postiz_status: null, postiz_synced_at: null, error: null,
      updated_at: new Date().toISOString(),
    }).eq('tenant_id', tenantId).eq('id', task.id)
      .is('closed_at', null).eq('postiz_status', 'failed').eq('postiz_post_id', task.postiz_post_id)
      .select('id').maybeSingle()
    if (!released) return NextResponse.json({ error: '任务状态已变化，请刷新后再试' }, { status: 409 })
  }

  const [{ data: account }, { data: content }] = await Promise.all([
    admin.from('social_account').select('id, name, handle, spec_id, language, brand')
      .eq('tenant_id', tenantId).eq('id', task.account_id).maybeSingle(),
    admin.from('content_item').select('id, title, gen_mode, source_language')
      .eq('tenant_id', tenantId).eq('id', task.content_id).maybeSingle(),
  ])
  if (!account || !content) return NextResponse.json({ error: '内容或账号已不存在' }, { status: 404 })
  const language = contentLanguage(content, account.language)
  const { data: initialRender } = await admin.from('content_render').select('image_keys, cover_key, caption, hashtags, status, engine')
    .eq('tenant_id', tenantId).eq('content_id', task.content_id).eq('account_id', task.account_id).eq('language', language).maybeSingle()

  // platform_spec 是全租户共享规格，本身没有 tenant_id。
  const { data: spec } = await admin.from('platform_spec')
    .select('platform, hashtag_limit, caption_limit, width, height').eq('id', account.spec_id).maybeSingle()
  const platform = spec?.platform as string | undefined
  const hashtagLimit = spec?.hashtag_limit
  if (!platform) return NextResponse.json({ error: '账号没有有效的平台规格' }, { status: 400 })
  if (!IMAGE_PLATFORMS.has(platform) && !VIDEO_PLATFORMS.has(platform)) {
    return NextResponse.json({ error: '这个平台暂不支持通过 Postiz 自动发布' }, { status: 400 })
  }

  if (initialRender?.status !== 'done' || !initialRender.image_keys?.length) {
    return NextResponse.json({ error: '这条内容还没有可发布的成品' }, { status: 400 })
  }

  // 先在本地抢占提交权，避免两个浏览器同时点击造成真实平台重复发帖。
  const reservedAt = new Date().toISOString()
  const { data: reserved } = await admin.from('publish_task').update({
    postiz_status: 'submitting', postiz_synced_at: reservedAt, updated_at: reservedAt,
    submitted_by: user.id, submitted_username: user.email?.split('@')[0] || null, submitted_at: reservedAt,
  }).eq('tenant_id', tenantId).eq('id', task.id)
    .is('closed_at', null).is('postiz_post_id', null).is('postiz_status', null)
    .select('id').maybeSingle()
  if (!reserved) {
    return NextResponse.json({ error: '这条任务已有 Postiz 提交在进行，请勿重复点击' }, { status: 409 })
  }

  let createStarted = false

  try {
    // 抢占后重新读取成品；之前的预检和抢占之间，运营仍可能保存过正文。
    const { data: render, error: renderError } = await admin.from('content_render')
      .select('image_keys, cover_key, caption, hashtags, status, engine, language')
      .eq('tenant_id', tenantId).eq('content_id', task.content_id).eq('account_id', task.account_id).eq('language', language).maybeSingle()
    if (renderError || render?.status !== 'done' || !render.image_keys?.length || render.language !== language) {
      throw new PostizError('成品读取失败或语言与账号不一致，请刷新核对', 409)
    }
    try {
      assertOutputLanguage(String(render.caption ?? ''), language)
      assertLocalizedFields(render.hashtags, language)
    } catch { throw new PostizError('正文为空或英文稿仍含中文，请修正后再发布', 422) }
    const imageKeys = render.image_keys as string[]
    const integrations = await listPostizIntegrations(tenantId)
    const integration = matchPostizIntegration(integrations, platform, account.handle)
    if (!integration) {
      throw new PostizError('没有找到唯一匹配的 Postiz 频道，请在「账号」中填写准确的平台用户名', 409)
    }

    const r2 = await loadR2Config(tenantId)
    const isVideo = render.engine === 'video'
    const tagLimit = Math.max(0, Number(hashtagLimit ?? 5))
    const hashtags = normalizeHashtags(render.hashtags, tagLimit)
    let caption: string
    try {
      caption = composePublishCaption({
        caption: String(render.caption ?? ''), hashtags, platform,
        language, limit: spec?.caption_limit,
        includeContact: true,
        contactUrl: captionContactUrl(String(render.caption ?? '')) || user.tenant?.brand_config?.contactLink,
        profileUrl: confirmedProfileLink(account.brand, account.handle), hashtagLimit: tagLimit,
      })
    } catch { throw new PostizError('正文超过平台字数限制，无法保留联系引导和音乐授权。请修改后发布。', 422) }
    const sourceUrls = VIDEO_PLATFORMS.has(platform) && !isVideo
      ? [await ensurePublishVideo({
          tenantId, contentId: task.content_id, accountId: task.account_id, imageKeys,
          width: Number(spec?.width) || 1080, height: Number(spec?.height) || 1920,
        })]
      : await Promise.all(imageKeys.map((key) => presignDownload(r2, key, 900)))
    const media = await Promise.all(sourceUrls.map((url) => uploadPostizFromUrl(tenantId, url)))
    // Shorts 使用视频首帧；无独立缩略图权限时，视频已公开后再传封面会被误判整条失败。
    // 内部名称不承诺与成品同语种；英文及繁中版本的公开视频标题都从审核正文取。
    const english = /^en(?:-|$)/i.test(language)
    const title = english || (['aigc', 'video'].includes(content.gen_mode) && language === 'zh-TW')
      ? String(render.caption).split('\n').map((s) => s.trim()).find((s) => s && (!english || /[A-Za-z]/.test(s)) && !NOT_A_TITLE.test(s)) || (english ? 'New post' : '新内容')
      : String(content.title ?? '')
    const settings = postSettings(platform, clipText(title, 90), render.engine === 'aigc')
    const now = new Date()
    const scheduled = task.scheduled_at ? new Date(task.scheduled_at) : null
    const isFuture = Boolean(scheduled && scheduled.getTime() > now.getTime() + 30_000)
    const type = isFuture ? 'schedule' : 'now'
    createStarted = true
    const result = await createPostizPost(tenantId, {
      type,
      date: (isFuture ? scheduled! : now).toISOString(),
      shortLink: false,
      tags: [],
      posts: [{
        integration: { id: integration.id },
        // 当前 Postiz 公共 MediaDto 没开放取帧字段；Instagram provider 默认 thumb_offset=0。
        value: [{ content: caption, image: media.map(({ id, path }) => ({ id, path })) }],
        settings,
      }],
    })
    const created = result.find((row) => row.integration === integration.id) ?? result[0]
    if (!created?.postId) throw new PostizError('Postiz 没有返回任务编号，系统未记录为已提交', 502)

    const syncedAt = new Date().toISOString()
    const { data: saved, error: updateError } = await admin.from('publish_task').update({
      postiz_post_id: created.postId,
      postiz_status: isFuture ? 'scheduled' : 'queued',
      postiz_synced_at: syncedAt,
      error: null,
      // 本站成功口径为 Postiz 确认接收；公开状态仍由 postiz_status 单独记录。
      status: 'published',
      updated_at: syncedAt,
    }).eq('tenant_id', tenantId).eq('id', task.id)
      .is('postiz_post_id', null).eq('postiz_status', 'submitting')
      .select('id').maybeSingle()
    if (updateError || !saved) {
      await writeAudit({
        tenantId, userId: user.id, action: 'postiz_state_sync_failed',
        entityType: 'publish_task', entityId: task.id,
        after: { platform },
      }).catch(() => {})
      return NextResponse.json({
        ok: true,
        warning: '任务已交给 Postiz，但本地编号保存失败；发布前请先在 Postiz 日历核对，避免重复发送',
      })
    }
    await refreshContentPublishStatus(tenantId, task.content_id)
    await writeAudit({
      tenantId, userId: user.id,
      action: isFuture ? 'schedule_postiz' : 'publish_postiz',
      entityType: 'publish_task', entityId: task.id,
      after: { platform, mode: type, images: media.length },
    }).catch(() => {})
    return NextResponse.json({ ok: true, mode: type, postiz_post_id: created.postId })
  } catch (error) {
    const failedAt = new Date().toISOString()
    // Postiz 的 4xx 是创建前的确定性拒绝，可以安全重试；网络中断和 5xx 才需要人工核对。
    const rejected = error instanceof PostizError && error.status >= 400 && error.status < 500
    await admin.from('publish_task').update({
      postiz_status: createStarted && !rejected ? 'submission_unknown' : null,
      postiz_synced_at: failedAt,
      updated_at: failedAt,
    }).eq('tenant_id', tenantId).eq('id', task.id).eq('postiz_status', 'submitting')
    return publicError(error)
  }
}

/** 本站按成功交付结单，平台处理结果另记，不因后续平台错误抹掉交付事实。 */
export async function PATCH(req: Request) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const tenantId = user.tenantId
  const body = (await req.json()) as { task_id?: string }
  if (!body.task_id) return NextResponse.json({ error: '缺少发布任务' }, { status: 400 })

  const admin = createSupabaseAdmin()
  const { data: task } = await admin.from('publish_task')
    .select('id, content_id, scheduled_at, created_at, postiz_post_id, postiz_checked_at, published_at, published_url')
    .eq('tenant_id', tenantId).eq('id', body.task_id).maybeSingle()
  if (!task) return NextResponse.json({ error: '发布任务不存在' }, { status: 404 })
  if (!task.postiz_post_id) return NextResponse.json({ error: '这条任务还没有交给 Postiz' }, { status: 400 })

  try {
    const [result] = await syncPostizTasks(tenantId, [task as SyncTask])
    if (!result.ok) return NextResponse.json({ error: result.postiz_sync_error || '核对未完成，请稍后重试' }, { status: 409 })
    const state = result.postiz_status
    return NextResponse.json({ ok: true, delivered: true, success: state === 'published' || state === 'inbox', published: state === 'published', inbox: state === 'inbox',
      platform_warning: state === 'failed', published_url: result.published_url ?? null,
      message: state === 'published' ? '平台已公开发布，链接已写回'
        : state === 'inbox' ? '发布成功，已确认送达 TikTok 收件箱；本次任务已完成。'
        : state === 'failed' ? result.error : state === 'draft' ? '发布服务中的任务为草稿，尚未发布。' : '已交付，平台仍在排队或等待计划时间。' })
  } catch (error) {
    if (error instanceof PostizError && error.status >= 500) {
      return NextResponse.json({ error: 'Postiz 回查暂时不可用，任务仍保留在队列中，页面稍后会自动重试。' }, { status: 503 })
    }
    return publicError(error)
  }
}
