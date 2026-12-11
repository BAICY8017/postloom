import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { loadImageConfig, generateImage, type ImageConfig } from '@/lib/ai/image'
import { compositeBrand, PLATE_RATIO } from '@/lib/render/brandplate'
import { renderPoster } from '@/lib/render/poster'
import type { PosterData } from '@/lib/ai/gen-plan'
import { loadR2Config, putObject, renderKey, materialKey, presignDownload } from '@/lib/r2'
import sharp from 'sharp'
import { createHash, randomUUID } from 'node:crypto'
import { knockoutWhite } from '@/lib/render/logo'

export const dynamic = 'force-dynamic'
// 一张 30-70 秒，几个尺寸就是几分钟
export const maxDuration = 800

interface Body { account_ids?: string[]; n?: number; plate?: boolean }

/**
 * 品牌标志取回来当参考图。
 * 抠掉白底再传 —— 带白框的方图会被模型当成「画面里的一块白牌子」
 */
/** 二维码原样取回：绝不抠白底，白边是二维码的一部分 */
async function loadQr(
  r2: Awaited<ReturnType<typeof loadR2Config>>, key: string | undefined,
): Promise<Buffer | null> {
  if (!key) return null
  try {
    const url = await presignDownload(r2, key, 600)
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000) })
    if (!res.ok) return null
    return await sharp(Buffer.from(await res.arrayBuffer())).png().toBuffer()
  } catch {
    return null
  }
}

async function loadLogoRef(
  r2: Awaited<ReturnType<typeof loadR2Config>>, key: string | undefined,
): Promise<Buffer | null> {
  if (!key) return null
  try {
    const url = await presignDownload(r2, key, 600)
    const res = await fetch(url, { signal: AbortSignal.timeout(20_000) })
    if (!res.ok) return null
    const clean = await knockoutWhite(Buffer.from(await res.arrayBuffer()))
    // 参考图给到 1024 见方足够，太大白白拖慢上传
    return await sharp(clean).resize(1024, 1024, { fit: 'inside', withoutEnlargement: true })
      .png().toBuffer()
  } catch {
    // 取不到就退回纯文生图，不该因为一个标志毁掉整批
    return null
  }
}

/**
 * 按确认过的方案生图。
 *
 * 产出照样写进 content_render（engine=aigc）—— 下游的正文生成、
 * 发布清单、导出打包完全复用，一行都不用改。
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const tenantId = user.tenantId
  const userId = user.id

  const b = (await req.json()) as Body
  const accountIds = (b.account_ids ?? []).filter(Boolean)
  if (!accountIds.length) {
    return NextResponse.json({ error: '请先选要发给哪些账号' }, { status: 400 })
  }
  // 一次最多 4 张 —— 再多就是几分钟的等待和几倍的钱
  const n = Math.min(Math.max(b.n ?? 1, 1), 4)

  const admin = createSupabaseAdmin()
  const { data: item } = await admin.from('content_item')
    .select('id, gen_plan, gen_mode, ref_material_ids, gen_refs').eq('id', id).eq('tenant_id', tenantId).maybeSingle()
  if (!item) return NextResponse.json({ error: '内容不存在' }, { status: 404 })

  const plan = (item.gen_plan ?? {}) as {
    prompt?: string; mode?: 'draw' | 'plate'; slogan?: string
    poster?: PosterData
  }
  if (!plan.prompt?.trim()) {
    return NextResponse.json({ error: '还没有提示词，先让 AI 生成一版并确认' }, { status: 400 })
  }

  // 成品是按【账号】出的，不是按尺寸 —— 唯一键就是
  // (content_id, account_id, language)。尺寸由账号挂的平台规格决定。
  // 之前照着旧注释按 spec 写，onConflict 指了个不存在的约束，
  // 整批写库静默失败：接口 200、图也生成了，库里一条没有
  const { data: accountRows } = await admin.from('social_account')
    .select('id, name, language, spec_id')
    .eq('tenant_id', tenantId).in('id', accountIds)
  if (!accountRows?.length) return NextResponse.json({ error: '账号不存在' }, { status: 400 })

  const { data: specRows } = await admin.from('platform_spec')
    .select('id, label, width, height')
    .in('id', [...new Set(accountRows.map((a) => a.spec_id as string))])
  const specOf = new Map((specRows ?? []).map((s2) => [s2.id as string, s2]))

  // 叠什么由运营在第一步勾选决定：logo / 二维码（分渠道）/ 网站。
  // 没勾任何一项就不排品牌区，画面保持干净
  const flags = (item.gen_refs ?? {}) as {
    photos?: string[]; logo?: boolean; qr?: string[]; website?: boolean
  }
  const wantLogo = flags.logo !== false && b.plate !== false
  const wantQr = (flags.qr ?? []).filter((x) => ['wecom', 'line', 'whatsapp'].includes(x))
  const wantSite = Boolean(flags.website)
  const wantBrand = (wantLogo || wantQr.length || wantSite) && b.plate !== false
  const { data: tenant } = await admin.from('tenant')
    .select('brand_config').eq('id', tenantId).maybeSingle()
  const bc = (tenant?.brand_config ?? {}) as Record<string, string>

  let cfg: ImageConfig
  try { cfg = await loadImageConfig(tenantId) } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : '生图未配置' }, { status: 400 })
  }
  const r2 = await loadR2Config(tenantId)
  // 二维码按渠道取；企业微信兼容老的 qrCode 槽位
  const QR_KEY: Record<string, string | undefined> = {
    wecom: bc.qrWecom || bc.qrCode, line: bc.qrLine, whatsapp: bc.qrWhatsapp,
  }
  const QR_LABEL: Record<string, string> = { wecom: '企业微信', line: 'LINE', whatsapp: 'WhatsApp' }
  const brandRef = wantBrand
    ? {
        logo: wantLogo ? await loadLogoRef(r2, bc.logoLight) : null,
        // 二维码不抠白底 —— 白边是二维码的一部分，抠了扫不出来
        qrs: (await Promise.all(wantQr.map(async (ch) => {
          const buf = await loadQr(r2, QR_KEY[ch])
          return buf ? { buf, label: QR_LABEL[ch] } : null
        }))).filter(Boolean) as { buf: Buffer; label: string }[],
        website: wantSite ? bc.website : undefined,
      }
    : null

  // 参考图：网关支持 edits 时原样发给模型；不支持时它们的气质已经
  // 在策划阶段写进提示词了，这里发不发都能出符合参考的图
  const refIds = ((flags.photos?.length ? flags.photos : (item.ref_material_ids ?? [])) as string[]).slice(0, 3)
  const refs: Buffer[] = []
  if (refIds.length) {
    const { data: mats } = await admin.from('asset_material')
      .select('id, storage_key').eq('tenant_id', tenantId).in('id', refIds)
    for (const m of mats ?? []) {
      try {
        const url = await presignDownload(r2, m.storage_key as string, 600)
        const res = await fetch(url, { signal: AbortSignal.timeout(30_000) })
        if (!res.ok) continue
        refs.push(await sharp(Buffer.from(await res.arrayBuffer()))
          .resize(1024, 1024, { fit: 'inside' }).png().toBuffer())
      } catch { /* 一张取不到不拦整批 */ }
    }
  }

  const results: { target: string; ok: number; failed: number; error?: string }[] = []
  const genMaterialIds: string[] = []

  /**
   * 生成图回流进素材库：存模型原始输出（不带垫边、不带品牌区），
   * ai_status=pending 交给打标队列 —— 留白、明暗、观感评分、相似检测
   * 全和实拍图一样。以后能当参考图再用，难看的一样进不了候选池
   */
  async function keepInLibrary(raw: Buffer, accountName: string, actualPrompt: string) {
    try {
      const hash = createHash('sha256').update(raw).digest('hex')
      const meta = await sharp(raw).metadata()
      const mid = randomUUID()
      const key = materialKey(tenantId, mid, '.png')
      await putObject(r2, key, raw, 'image/png')
      const { error } = await admin.from('asset_material').insert({
        id: mid, tenant_id: tenantId, kind: 'image', storage_key: key,
        file_hash: hash, mime_type: 'image/png',
        width: meta.width, height: meta.height, size_bytes: raw.length,
        title: `${(plan.poster?.title ?? '').slice(0, 14) || 'AI 生图'} · ${accountName}`.slice(0, 80),
        tags: ['AI生成'], source: 'generated',
        gen_meta: { content_id: id, ref_ids: refIds, prompt: actualPrompt.slice(0, 1200), model: cfg.model },
        uploaded_by: userId, ai_status: 'pending',
      })
      // 同一张图（hash 相同）已在库里就跳过，不算失败
      if (!error) genMaterialIds.push(mid)
    } catch {
      // 回流失败不影响出图
    }
  }

  for (const account of accountRows) {
    const spec = specOf.get(account.spec_id as string)
    if (!spec) {
      results.push({ target: account.name as string, ok: 0, failed: n, error: '这个号没有挂平台规格' })
      continue
    }
    const lang = (account.language as string) ?? 'zh-CN'
    const label = `${account.name} · ${spec.label}`

    // 先占位成 rendering，前端能看到在跑；失败也有行可写错误
    await admin.from('content_render').upsert({
      tenant_id: tenantId, content_id: id,
      spec_id: spec.id, account_id: account.id, language: lang,
      engine: 'aigc', status: 'rendering', error_msg: null,
    }, { onConflict: 'content_id,account_id,language' })

    const keys: string[] = []
    let error: string | undefined
    // 网关 n 参数不支持（实测 n=2 直接 404），多张靠并行多次调用。
    // 并发 2：再高会把这个 4G 的机器和网关的限速一起顶爆
    const one = async (i: number) => {
      try {
        const out = await generateImage(cfg, {
          prompt: plan.prompt!, refs,
          width: spec.width as number, height: spec.height as number,
          tenantId, userId: user.id,
        })
        await keepInLibrary(out.raw, account.name as string, out.prompt)

        // 底图压字模式：模型只出底图，所有文字由排版层精确压上去 ——
        // 文字 100% 准确，不会再出现「编号 A072 被画成 A073」这种事故
        const withText = plan.mode === 'plate' && plan.poster?.title
          ? await renderPoster(out.png, plan.poster, {
              width: spec.width as number, height: spec.height as number,
              plateRatio: PLATE_RATIO, gold: bc.gold,
              fontScheme: (bc.fontScheme as never) ?? undefined,
            })
          : out.png

        // 品牌信息精确排进底部 —— logo/品牌名/口号/网站/二维码
        // 全部用真资产，不靠模型画
        const finalPng = brandRef
          ? await compositeBrand(withText, {
              logo: brandRef.logo, qrs: brandRef.qrs,
              badge: bc.badge, website: brandRef.website,
              slogan: plan.slogan?.trim() || bc.slogan,
            }, { area: out.area, fontScheme: (bc.fontScheme as never) ?? undefined })
          : withText
        const key = renderKey(tenantId, id, `aigc-${account.id}-${Date.now()}-${i}.png`)
        await putObject(r2, key, finalPng, 'image/png')
        keys.push(key)
      } catch (e) {
        error = e instanceof Error ? e.message : '生图失败'
        // 一张失败不拖垮整批，继续下一张
      }
    }
    for (let i = 0; i < n; i += 2) {
      await Promise.all([one(i), ...(i + 1 < n ? [one(i + 1)] : [])])
    }

    const { error: dbErr } = await admin.from('content_render').update({
      image_keys: keys, cover_key: keys[0] ?? null,
      status: keys.length ? 'done' : 'failed',
      error_msg: keys.length ? null : (error ?? '未产出图片').slice(0, 500),
      rendered_at: new Date().toISOString(),
    }).eq('content_id', id).eq('account_id', account.id).eq('language', lang)
      .eq('tenant_id', tenantId)

    results.push({
      target: label, ok: keys.length, failed: n - keys.length,
      error: dbErr ? `图已生成但写库失败：${dbErr.message}` : error,
    })
  }

  const total = results.reduce((sum, r) => sum + r.ok, 0)
  const { data: cur } = await admin.from('content_item').select('gen_material_ids')
    .eq('id', id).eq('tenant_id', tenantId).maybeSingle()
  await admin.from('content_item')
    .update({
      status: total ? 'ready' : 'draft', updated_at: new Date().toISOString(),
      gen_material_ids: [...new Set([...(((cur?.gen_material_ids ?? []) as string[])), ...genMaterialIds])],
    })
    .eq('id', id).eq('tenant_id', tenantId)

  // 一张都没成就别回 200 —— 上一版写库失败也返回 200，
  // 界面显示「出了 N 张」但一张都看不到，人只能干瞪眼
  if (!total) {
    return NextResponse.json({
      results, total,
      error: results.map((r) => `${r.target}：${r.error ?? '未产出图片'}`).join('；'),
    }, { status: 500 })
  }
  return NextResponse.json({ results, total })
}
