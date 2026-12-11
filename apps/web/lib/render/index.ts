// ============================================================
// 渲染编排
//
// 一条内容 → 遍历启用的平台规格 → 各自重排出整套图 → 传 R2 → 记账
//
// 几个决定：
//  · 渲染在应用进程内同步做。实测 185ms/张，全平台一轮约 3.6 秒，
//    这个量级不值得先上队列。素材量上来再拆 worker。
//  · 成品写私有桶。草稿阶段的图不该公网可取，发布时再复制到公开桶。
//  · 素材图按规格宽度压一次就跨规格复用，避免同一张图解码四遍。
// ============================================================
import satori from 'satori'
import { Resvg } from '@resvg/resvg-js'
import sharp from 'sharp'
import { randomUUID } from 'node:crypto'
import { knockoutWhite } from './logo'
import { getFonts, type Lang, type FontScheme } from './fonts'
import { styleForContent } from './styles'
import { buildPage, PHOTO_PAGES, type PageDef, type LayoutMode, type RenderCtx } from './pages'
import { DEFAULT_BRAND, type Brand } from './primitives'
import { createSupabaseAdmin } from '../supabase/server'
import { loadR2Config, presignDownload, putObject, renderKey, type R2Config } from '../r2'
import { fieldsFor } from '../ai/translate'
import { brandForLanguage } from './brand-language'

export interface AccountRow {
  id: string
  name: string
  spec_id: string
  brand: Record<string, unknown>
  positioning: string
  tone: string
  fixed_cover_id: string | null
  fixed_back_id: string | null
  language: string
}

export interface SpecRow {
  id: string
  platform: string
  form: string
  label: string
  width: number
  height: number
  layout_mode: LayoutMode
  max_images: number | null
}

export interface RenderOutcome {
  specId: string
  accountId: string
  label: string
  status: 'done' | 'failed'
  images: number
  ms: number
  error?: string
}

/** 默认页序：模板没写 spec.pages 时兜底，保证任何模板都渲得出东西 */
const FALLBACK_PAGES: Record<LayoutMode, PageDef[]> = {
  vertical: [
    { type: 'cover' },
    { type: 'split', from: 'intro', vs: false },
    { type: 'split', from: 'compares.0' },
    { type: 'stat' },
    { type: 'split', from: 'compares.1' },
    { type: 'split', from: 'compares.2' },
    { type: 'cta' },
  ],
  square: [
    { type: 'cover' },
    { type: 'split', from: 'compares.0' },
    { type: 'stat' },
    { type: 'split', from: 'compares.1' },
    { type: 'cta' },
  ],
  horizontal: [{ type: 'cover' }, { type: 'stat' }, { type: 'cta' }],
  fullscreen: [{ type: 'cover' }, { type: 'cta' }],
}

function pagesFor(spec: SpecRow, tplSpec: Record<string, unknown>): PageDef[] {
  const byMode = (tplSpec?.pages ?? {}) as Record<string, PageDef[]>
  const defs = byMode[spec.layout_mode] ?? FALLBACK_PAGES[spec.layout_mode] ?? FALLBACK_PAGES.vertical
  // 平台对张数有上限（IG 轮播 10 张、Story 1 张），超了平台会直接截断
  return spec.max_images && spec.max_images > 0 ? defs.slice(0, spec.max_images) : defs
}

/**
 * 素材图取回并压到目标尺寸，转 data URI。
 * Satori 也能吃远程 URL，但那样每渲一张都要重新拉一次网络，
 * 预签名 URL 还可能中途过期 —— 一次取回复用更稳。
 */
interface PhotoSrc { key: string; focus: { x: number; y: number } | null }

/**
 * 按锚点裁切到目标画布。
 *
 * 之前用 sharp 的 attention 策略 —— 它靠饱和度和边缘猜主体在哪，
 * 猜错就把人脸或地标裁掉了。现在打标时已经记下了必须保住的点，
 * 直接按它算裁切框，不用猜。
 */
async function loadPhotos(
  cfg: R2Config, srcs: PhotoSrc[], width: number, height: number,
): Promise<string[]> {
  const out = await Promise.all(
    srcs.map(async (src) => {
      try {
        const url = await presignDownload(cfg, src.key, 600)
        const res = await fetch(url, { signal: AbortSignal.timeout(30_000) })
        if (!res.ok) return null
        const img = sharp(Buffer.from(await res.arrayBuffer()))
        const meta = await img.metadata()
        const sw = meta.width ?? 0
        const sh = meta.height ?? 0

        let pipeline = img
        if (sw && sh && src.focus) {
          // 目标比例的最大内接矩形，围绕锚点取，越界就贴边
          const target = width / height
          let cw = sw
          let ch = Math.round(sw / target)
          if (ch > sh) { ch = sh; cw = Math.round(sh * target) }
          const cx = Math.round((src.focus.x / 100) * sw - cw / 2)
          const cy = Math.round((src.focus.y / 100) * sh - ch / 2)
          pipeline = img.extract({
            left: Math.min(Math.max(cx, 0), sw - cw),
            top: Math.min(Math.max(cy, 0), sh - ch),
            width: cw, height: ch,
          })
        }

        const buf = await pipeline
          .resize(width, height, { fit: 'cover', position: 'attention' })
          // 轻微压暗降饱和：素材来源五花八门、各拍各的色调，
          // 统一收一档整套图才有系列感，白字压上去也更稳
          .modulate({ brightness: 0.95, saturation: 0.88 })
          .jpeg({ quality: 82 })
          .toBuffer()
        return `data:image/jpeg;base64,${buf.toString('base64')}`
      } catch {
        // 单张取不到不该毁掉整次渲染，退回渐变底
        return null
      }
    }),
  )
  return out.filter((x): x is string => Boolean(x))
}

export async function renderContent(
  tenantId: string, contentId: string,
): Promise<{ outcomes: RenderOutcome[]; total: number }> {
  const admin = createSupabaseAdmin()

  const { data: item } = await admin
    .from('content_item')
    .select('id, title, topic_type, style_id, fields, translations, source_language, material_ids, template_id, spec_ids, account_ids, max_pages')
    .eq('id', contentId).eq('tenant_id', tenantId).maybeSingle()
  if (!item) throw new Error('内容不存在')
  // 闭包里 item 的判空收窄会丢，先取成常量（这个坑踩过）
  const topicType = item.topic_type as string
  // 风格包在这里定一次，整套图共用 —— 若每页各取一次，
  // 同一条内容的七页会长成七个样子，那是乱不是风格。
  // 没选风格时按内容 id 散列：条与条之间不同，同一条重出图不变
  const style = styleForContent(item.style_id as string | null, contentId)

  const [{ data: tpl }, { data: specs }, { data: tenant }, { data: accounts }] = await Promise.all([
    // 版式只认公共的或本工作区自建的：内容上的 template_id 万一指向别的工作区，也不能把对方的版式读出来。
    admin.from('layout_template').select('spec, color_scheme, version').eq('id', item.template_id)
      .or(`tenant_id.is.null,tenant_id.eq.${tenantId}`).maybeSingle(),
    admin.from('platform_spec').select('*').eq('enabled', true).order('sort_order'),
    admin.from('tenant').select('brand_config').eq('id', tenantId).maybeSingle(),
    admin.from('social_account')
      .select('id, name, spec_id, brand, positioning, tone, fixed_cover_id, fixed_back_id, language')
      .eq('tenant_id', tenantId).eq('enabled', true).order('sort_order'),
  ])
  if (!specs?.length) throw new Error('没有启用的平台规格')
  if (!accounts?.length) throw new Error('还没有配置账号，请先到「账号」页添加')

  const specById = new Map((specs as SpecRow[]).map((s) => [s.id, s]))

  // 出到哪些号：没指定就是全部启用的号。
  // 单位从「平台」换成「账号」—— 同一平台上的多个号各自出一份，
  // 内容才不会在三个小红书号上一模一样
  const wantedAcc = (item.account_ids ?? []) as string[]
  const wantedSpec = (item.spec_ids ?? []) as string[]
  const targets = (accounts as AccountRow[]).filter((a) => {
    if (wantedAcc.length) return wantedAcc.includes(a.id)
    // 兼容只选了平台的老内容
    if (wantedSpec.length) return wantedSpec.includes(a.spec_id)
    return true
  })
  if (!targets.length) throw new Error('选中的账号都不可用')
  // 缺译文先整批阻断，避免部分账号已开始出图后才发现英文仍是中文。
  for (const account of targets) fieldsFor({ fields: item.fields, translations: item.translations,
    source_language: item.source_language || 'zh-CN' }, account.language || 'zh-CN')

  const baseBrand: Brand = {
    ...DEFAULT_BRAND,
    ...((tenant?.brand_config as Partial<Brand>) ?? {}),
    ...((tpl?.color_scheme as Partial<Brand>) ?? {}),
  }

  const cfg = await loadR2Config(tenantId)

  /**
   * logo 取回并转 data URI。Satori 不认远程 URL 的鉴权，
   * 而且同一次渲染里每页都要画一次，取一次复用最省。
   */
  const logoCache = new Map<string, string | null>()
  async function loadLogo(key: string | null | undefined): Promise<string | null> {
    if (!key) return null
    if (logoCache.has(key)) return logoCache.get(key)!
    let out: string | null = null
    try {
      const url = await presignDownload(cfg, key, 600)
      const res = await fetch(url, { signal: AbortSignal.timeout(20_000) })
      if (res.ok) {
        const buf = Buffer.from(await res.arrayBuffer())
        // 白底 logo 压在照片上就是块白贴纸 —— 先把白背景抠掉。
        // 老数据是在加抠底之前传上来的，所以渲染这一侧也得兜一道
        const clean = await knockoutWhite(buf)
        const png = await sharp(clean).resize(400, 200, { fit: 'inside', withoutEnlargement: true })
          .png().toBuffer()
        out = `data:image/png;base64,${png.toString('base64')}`
      }
    } catch {
      // logo 取不到不该毁掉整次渲染，退回金色圆点
    }
    logoCache.set(key, out)
    return out
  }
  const materialIds = (item.material_ids ?? []) as string[]

  // 素材的存储路径与裁切锚点，保持内容里指定的顺序。
  // 账号固定的封面封底也要一起取出来
  const pinned = [
    ...targets.map((a) => a.fixed_cover_id),
    ...targets.map((a) => a.fixed_back_id),
  ].filter((x): x is string => Boolean(x))

  const allIds = [...new Set([...materialIds, ...pinned])]
  const srcById = new Map<string, PhotoSrc>()
  if (allIds.length) {
    const { data: mats } = await admin
      .from('asset_material')
      .select('id, storage_key, ai_crop_focus')
      .eq('tenant_id', tenantId).in('id', allIds)
    for (const m of mats ?? []) {
      srcById.set(m.id as string, {
        key: m.storage_key as string,
        focus: (m.ai_crop_focus as { x: number; y: number } | null) ?? null,
      })
    }
  }
  const keys: PhotoSrc[] = materialIds
    .map((id) => srcById.get(id)).filter((x): x is PhotoSrc => Boolean(x))

  await admin.from('content_item').update({ status: 'rendering' })
    .eq('id', contentId).eq('tenant_id', tenantId)

  const outcomes: RenderOutcome[] = []
  let total = 0
  // 提到闭包外：闭包里 item 的非空收窄会丢失
  const maxPages = (item.max_pages as number | null) ?? null
  const srcLang = (item.source_language as string) ?? 'zh-CN'
  const srcFields = item.fields
  const srcTranslations = item.translations
  const tplSpec = (tpl?.spec ?? {}) as Record<string, unknown>
  const tplVersion = (tpl?.version as number) ?? 1

  /**
   * 账号之间并发，账号内部逐页串行。
   *
   * 并发数压到 2：Satori 单页峰值约 384MB，1000m 的容器里
   * 放开跑会 OOM。两路已经把 5 个账号的墙钟时间砍掉一半以上，
   * 再多收益递减、风险上升。
   */
  const RENDER_CONCURRENCY = 2
  let queueAt = 0

  async function renderOne(account: AccountRow) {
    const spec = specById.get(account.spec_id)
    if (!spec) return
    // 账号可以覆盖角标和配色，三个号才不会长得一模一样
    const merged = brandForLanguage({ ...baseBrand, ...(account.brand as Partial<Brand>) }, account.language || 'zh-CN')
    const [logoLight, logoDark] = await Promise.all([
      loadLogo(merged.logoLight), loadLogo(merged.logoDark),
    ])
    const brand: Brand = { ...merged, logoLight, logoDark }
    // 语言决定两件事：用哪套字体、取哪份版面文字。
    // 日文用简中字体渲出来，日本人一眼看得出字形不对
    const lang = (account.language ?? 'zh-CN') as Lang
    // 字体风格：账号可以覆盖公司统一设置
    // 优先级：风格包 > 账号覆盖 > 公司统一。风格包自带字体，
    // 选了「硬朗黑体」却渲成宋体就不叫风格了
    const scheme = (style.fontScheme
      ?? (account.brand as Record<string, string>)?.fontScheme
      ?? (tenant?.brand_config as Record<string, string>)?.fontScheme
      ?? 'sans') as FontScheme
    const fonts = await getFonts(lang, scheme)
    const fields = fieldsFor(
      { fields: srcFields, translations: srcTranslations, source_language: srcLang },
      lang,
    )
    const t0 = Date.now()
    const { error: startError } = await admin.from('content_render').upsert(
      {
        tenant_id: tenantId, content_id: contentId,
        spec_id: spec.id, account_id: account.id,
        language: lang, status: 'rendering', error_msg: null,
        template_version: tplVersion,
      },
      { onConflict: 'content_id,account_id,language' },
    )
    if (startError) throw new Error('成品已锁定或状态保存失败，未覆盖图片')

    try {
      let defs = pagesFor(spec, tplSpec)
      // 内容级页数上限，覆盖版式默认值
      if (maxPages) defs = defs.slice(0, maxPages)
      // 账号设了固定封底就追加一页；它不占内容页数上限，
      // 但仍受平台张数上限约束（下面 max_images 已经切过了）
      if (account.fixed_back_id && srcById.has(account.fixed_back_id)) {
        const cap = spec.max_images ?? 0
        if (!cap || defs.length < cap) defs = [...defs, { type: 'endcard' }]
      }
      const need = defs.filter((d) => PHOTO_PAGES.has(d.type)).length
      const photos = keys.length ? await loadPhotos(cfg, keys.slice(0, need), spec.width, spec.height) : []

      // 固定封面封底单独取，不参与自动选图的轮转
      const fixed = async (id: string | null) => {
        const src = id ? srcById.get(id) : null
        if (!src) return null
        const [one] = await loadPhotos(cfg, [src], spec.width, spec.height)
        return one ?? null
      }
      const [coverImg, backImg] = await Promise.all([
        fixed(account.fixed_cover_id), fixed(account.fixed_back_id),
      ])

      let cursor = 0
      const ctx: RenderCtx = {
        u: spec.width / 100,
        hU: (spec.height * 100) / spec.width,
        lang,
        topicType,
        style,
        mode: spec.layout_mode,
        brand,
        data: fields,
        fixedCover: coverImg,
        // 素材不够就循环复用，再不够返回 null 退回渐变
        nextPhoto: () => (photos.length ? photos[cursor++ % photos.length] : null),
      }

      const imageKeys: string[] = []
      for (let i = 0; i < defs.length; i++) {
        const def = defs[i]
        // 封底和默认封面用固定图时，临时把取图函数换掉
        const saved = ctx.nextPhoto
        if (def.type === 'endcard' && backImg) ctx.nextPhoto = () => backImg
        else if (def.type === 'cover' && coverImg) ctx.nextPhoto = () => coverImg
        const el = buildPage(ctx, def, i + 1, defs.length)
        ctx.nextPhoto = saved
        const svg = await satori(el as never, {
          width: spec.width, height: spec.height, fonts, embedFont: true,
        })
        const png = new Resvg(svg, { fitTo: { mode: 'width', value: spec.width } }).render().asPng()
        const name = `${account.id}-${randomUUID()}-${String(i + 1).padStart(2, '0')}.png`
        const key = renderKey(tenantId, contentId, name)
        await putObject(cfg, key, Buffer.from(png), 'image/png')
        imageKeys.push(key)
      }

      const { error: finishError } = await admin.from('content_render').update({
        image_keys: imageKeys, cover_key: imageKeys[0] ?? null,
        status: 'done', error_msg: null, rendered_at: new Date().toISOString(),
      }).eq('tenant_id', tenantId).eq('content_id', contentId).eq('account_id', account.id).eq('language', lang)
      if (finishError) throw new Error('成品保存失败，请重试')

      total += imageKeys.length
      outcomes.push({
        specId: spec.id, accountId: account.id,
        label: `${account.name} · ${spec.label}`, status: 'done',
        images: imageKeys.length, ms: Date.now() - t0,
      })
    } catch (e) {
      const msg = e instanceof Error ? e.message : '渲染失败'
      await admin.from('content_render').update({ status: 'failed', error_msg: msg.slice(0, 500) })
        .eq('tenant_id', tenantId).eq('content_id', contentId).eq('account_id', account.id).eq('language', lang)
      outcomes.push({
        specId: spec.id, accountId: account.id,
        label: `${account.name} · ${spec.label}`, status: 'failed',
        images: 0, ms: Date.now() - t0, error: msg,
      })
    }
  }

  await Promise.all(
    Array.from({ length: Math.min(RENDER_CONCURRENCY, targets.length) }, async () => {
      for (;;) {
        const i = queueAt++
        if (i >= targets.length) return
        await renderOne(targets[i])
      }
    }),
  )

  const ok = outcomes.some((o) => o.status === 'done')
  await admin.from('content_item')
    .update({ status: ok ? 'ready' : 'draft', updated_at: new Date().toISOString() })
    .eq('id', contentId).eq('tenant_id', tenantId)

  // 回写使用计数：选材的「近期用过降权」靠它，不写就永远选同几张
  if (ok && keys.length) {
    // 计数失败不该阻断主流程，包一层 Promise 才能 catch（rpc 返回的是 thenable 不是 Promise）
    await Promise.resolve(admin.rpc('bump_used', { p_ids: materialIds })).catch(() => {})
  }

  await admin.from('usage_record').insert({
    tenant_id: tenantId, metric: 'render_count', scope: 'layout_render', quantity: total,
    meta: { content_id: contentId, specs: outcomes.length },
  })

  return { outcomes, total }
}
