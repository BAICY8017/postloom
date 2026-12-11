import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSupabaseAdmin } from '../supabase/server'
import { loadR2Config, presignDownload, putObject, renderKey } from '../r2'
import { downloadMedia, prepareMedia } from './media'
import { chooseVisualDirection } from '../ai/visual-direction'
import { planPoster } from './plan'
import { selectedMusic, withMusicCredit } from './music'
import { normalizePosterOptions, promotionText, type PromotionSnapshot } from './options'
import { promotionCaption } from './promotion'
import { renderPosterVideo, renderPosterCover, type VideoBrand } from './render'
import { knockoutWhite } from '../render/logo'
import { brandConfig } from '../refdata'
import { normalizeCover, coverCandidates, type CoverCandidate } from './cover'
import { validateScenes, type VideoAsset, type PosterMode, type PosterStyle, type PosterScene } from './types'
import { getDefaultTenantId } from '../settings'

const state = globalThis as unknown as { motionWorkerStarted?: boolean; motionWorkerBusy?: boolean }
export async function sweepPosterJobs() {
  if (state.motionWorkerBusy || (!process.env.LOCAL_DATABASE_URL && !process.env.SUPABASE_SERVICE_ROLE_KEY) || process.env.NEXT_PHASE === 'phase-production-build') return
  state.motionWorkerBusy = true
  let work: string | undefined
  let timer: ReturnType<typeof setInterval> | undefined
  const admin = createSupabaseAdmin()
  let job: Record<string, unknown> | undefined
  try {
    const tenant=await getDefaultTenantId()
    const { data, error } = await admin.rpc('claim_motion_poster_job',{p_tenant:tenant})
    if (error || !data?.length) return
    job = data[0]
    const current = job!
    const tenantId = String(current.tenant_id), contentId = String(current.content_id)
    const update = async (values: Record<string, unknown>) => {
      const { data: rows, error: e } = await admin.from('video_project').update({ ...values, updated_at: new Date().toISOString() })
        .eq('tenant_id', tenantId).eq('id', current.id).eq('job_token', current.job_token).select('id')
      if (e || !rows?.length) throw new Error('生成任务已失效，请重新打开内容')
    }
    timer = setInterval(() => { void update({}).catch(() => {}) }, 30_000)
    if (Number(current.job_attempts) > 3) throw new Error('任务多次中断，请点击重新生成')
    work = await mkdtemp(join(tmpdir(), 'workbench-poster-'))
    await update({ progress: '正在读取素材、检查时长和画面…' })
    const media = await prepareMedia(tenantId, current.source_assets as VideoAsset[], work)
    const music = current.job_action === 'cover' ? null : await selectedMusic(tenantId, current.music_asset_id as string | null)
    const options = normalizePosterOptions(current.poster_options)
    let posterStyle = current.poster_style as PosterStyle
    let posterMode = current.poster_mode as PosterMode
    const promotion = (current.promotion_snapshot || {}) as PromotionSnapshot
    let generatedCaption: string | undefined
    let scenes = current.plan as PosterScene[]
    let cover = normalizeCover(current.cover_options, media.map(m => m.asset))
    if (current.job_action === 'generate' && options.layout_mode === 'auto' && !options.layout_reason) {
      await update({progress:'正在根据内容与最近作品选择版式…'})
      const {data:recent,error:historyError} = await admin.from('video_project').select('poster_style').eq('tenant_id',tenantId).neq('id',current.id).eq('status','done').order('created_at',{ascending:false}).limit(5)
      if (historyError) throw new Error('最近视频版式读取失败，请稍后重试')
      const visual = await chooseVisualDirection({tenantId,userId:current.created_by as string,kind:'video',brief:String(current.brief),avoid:(recent ?? []).map(x=>x.poster_style)})
      posterStyle = visual.id as PosterStyle; posterMode = visual.mode; options.layout_reason = visual.reason
      await update({poster_style:posterStyle,poster_mode:posterMode,poster_options:options})
    }
    if (current.job_action === 'generate') {
      await update({ progress: '正在分析画面，编排大标题和五段说明…' })
      const result = await planPoster(tenantId, current.created_by as string, String(current.brief), String(current.language), posterMode, media, options.copy_voice)
      scenes = result.scenes
      generatedCaption = result.caption
      cover = { ...cover, title: result.headline, subtitle: result.scenes[0].subtitle, source_key: media[result.scenes[0].media_index].asset.key, start: result.scenes[0].start, batch: 0 }
      await admin.from('content_item').update({ title: result.headline, master_caption: withMusicCredit(result.caption, music?.credit || ''), master_hashtags: result.hashtags,
        fields: { video_plan: scenes }, source_language: current.language }).eq('tenant_id', tenantId).eq('id', contentId)
      await update({ title: result.headline, plan: scenes })
    }
    const cfg = await loadR2Config(tenantId)
    // 刊头 logo、品牌名、关键词条、字体方案都从品牌配置来，和图文海报同一套；
    // logo 取不到就退回金色圆点，不让一张图毁掉整条片子
    const bc = await brandConfig(tenantId)
    const fetchLogo = async (key?: string) => {
      if (!key) return null
      try {
        const res = await fetch(await presignDownload(cfg, key, 600), { signal: AbortSignal.timeout(20_000) })
        return res.ok ? await knockoutWhite(Buffer.from(await res.arrayBuffer())) : null
      } catch { return null }
    }
    const brand: VideoBrand = {
      logo: await fetchLogo(bc.logoLight), logoDark: await fetchLogo(bc.logoDark || bc.logoLight),
      name: bc.badge, keywords: bc.keywords, gold: bc.gold, website: bc.website,
      fontScheme: (bc.fontScheme as VideoBrand['fontScheme']) || undefined,
    }
    cover = { ...cover, title: cover.title || String(current.title || scenes[0]?.title || '').slice(0, 40), source_key: cover.source_key || media[scenes[0]?.media_index || 0].asset.key }
    if (!cover.title) throw new Error('请填写封面标题，或先自动编排')
    await update({ progress: '正在生成主题海报封面与三个取景候选…' })
    const candidates: CoverCandidate[] = []
    for (const [i, candidate] of coverCandidates(cover, media.map(m => m.asset)).entries()) {
      const key = renderKey(tenantId, contentId, `cover-choice-${current.job_token}-${i}.jpg`)
      await putObject(cfg, key, await renderPosterCover({ media, cover: candidate, style: posterStyle, language: String(current.language), work, brand }), 'image/jpeg')
      candidates.push({ key, options: candidate })
    }
    if (current.job_action === 'cover') {
      await update({ status: scenes.length ? 'planned' : 'draft', source_assets: media.map(m => m.asset), cover_options: candidates[0].options, cover_candidates: candidates, cover_key: candidates[0].key,
        output_key: null, progress: '封面预览已完成，请合成视频以同步片头', job_action: null, job_token: null, error_msg: null })
      await admin.from('content_item').update({ status: 'draft', generation_status: scenes.length ? 'planned' : 'draft' }).eq('tenant_id', tenantId).eq('id', contentId)
      return
    }
    if (current.promotion_dirty || (current.job_action === 'generate' && (promotionText(promotion) || promotion.contact_url))) {
      await update({ progress: '正在将勾选的公司资料整理到发布正文…' })
      generatedCaption = await promotionCaption(tenantId, current.created_by as string, String(current.language), String(current.brief), scenes, promotion, options.copy_voice)
    }
    if (!validateScenes(scenes, media.map((m) => m.asset))) throw new Error('海报总时长必须为 30 秒，请调整各段时长')
    for (const item of media) if (item.asset.material_id) {
      await admin.from('asset_material').update({ width: item.asset.width, height: item.asset.height, duration_ms: Math.round(item.asset.duration! * 1000) })
        .eq('tenant_id', tenantId).eq('id', item.asset.material_id)
    }
    await update({ source_assets: media.map((m) => m.asset), progress: '正在合成 30 秒海报视频，可离开页面稍后回来…' })
    let endcardPath: string | undefined
    if (options.endcard !== 'off') {
      if (!promotion.endcard_key?.startsWith(`tenant/${tenantId}/`)) throw new Error('封底未保存，请重新选择后生成')
      endcardPath = join(work, 'endcard')
      await downloadMedia(await presignDownload(cfg, promotion.endcard_key, 900), endcardPath, 30 * 1024 * 1024)
    }
    let musicPath: string | undefined
    if (current.music_asset_id) {
      const { data: audio } = await admin.from('asset_material').select('storage_key').eq('tenant_id', tenantId).eq('id', current.music_asset_id).eq('kind', 'audio').eq('usable', true).maybeSingle()
      if (!audio) throw new Error('背景音乐不可用，请重新选择')
      musicPath = join(work, 'music')
      await downloadMedia(await presignDownload(cfg, audio.storage_key, 900), musicPath, 50 * 1024 * 1024)
    }
    const output = await renderPosterVideo({ media, scenes, style: posterStyle, language: String(current.language), work, musicPath, options, endcardPath, cover, brand })
    const { data: content } = await admin.from('content_item').select('master_caption').eq('tenant_id', tenantId).eq('id', contentId).single()
    const { error: captionError } = await admin.from('content_item').update({ master_caption: withMusicCredit(generatedCaption ?? content?.master_caption ?? '', music?.credit || '') }).eq('tenant_id', tenantId).eq('id', contentId)
    if (captionError) throw new Error('保存正文失败，请重新生成')
    // 每次生成独立版本，避免已发布任务的素材被同名对象替换。
    const videoKey = renderKey(tenantId, contentId, `poster-${current.job_token}.mp4`)
    const coverKey = renderKey(tenantId, contentId, `cover-${current.job_token}.jpg`)
    await Promise.all([putObject(cfg, videoKey, output.video, 'video/mp4'), putObject(cfg, coverKey, output.cover, 'image/jpeg')])
    await update({ status: 'done', output_key: videoKey, cover_key: coverKey, cover_options: cover, cover_candidates: candidates, promotion_dirty: false, progress: '成片已完成', job_action: null, job_token: null, error_msg: null })
    await admin.from('content_item').update({ status: 'ready', generation_status: 'done', updated_at: new Date().toISOString() }).eq('tenant_id', tenantId).eq('id', contentId)
  } catch (error) {
    if (job) {
      const cause = error instanceof Error ? error.message : '生成失败，请重试'
      // 只保留本站固定阶段提示，避免网络异常笼统显示 fetch failed，也不输出地址或凭证。
      const { data: failedStage } = await admin.from('video_project').select('progress').eq('tenant_id', job.tenant_id).eq('id', job.id).eq('job_token', job.job_token).maybeSingle()
      const message = cause === 'fetch failed' ? `${failedStage?.progress || '视频处理'}网络读取失败，请稍后重试` : cause
      await admin.from('video_project').update({ status: 'failed', error_msg: message, progress: '', job_action: null, job_token: null })
        .eq('tenant_id', job.tenant_id).eq('id', job.id).eq('job_token', job.job_token)
      if (job.content_id) await admin.from('content_item').update({ status: 'draft', generation_status: 'failed' }).eq('tenant_id', job.tenant_id).eq('id', job.content_id)
    }
  } finally {
    if (timer) clearInterval(timer)
    if (work) await rm(work, { recursive: true, force: true }).catch(() => {})
    state.motionWorkerBusy = false
  }
}

export function startPosterWorker() {
  if (state.motionWorkerStarted || process.env.NEXT_PHASE === 'phase-production-build') return
  state.motionWorkerStarted = true
  setInterval(() => { void sweepPosterJobs() }, 10_000).unref()
}
