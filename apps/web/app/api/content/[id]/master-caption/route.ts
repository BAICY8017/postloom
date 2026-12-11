import { copyVoiceDirection } from '@/lib/ai/copy-voice'
import { SOURCE_LED_COPY } from '@/lib/ai/editorial-copy'
import { NextResponse } from 'next/server'
import sharp from 'sharp'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { complete, parseJson } from '@/lib/ai/gateway'
import { loadR2Config, presignDownload } from '@/lib/r2'
import { normalizeHashtags } from '@/lib/hashtags'
import { assertOutputLanguage, assertLocalizedFields } from '@/lib/ai/output-language'
import { brandForLanguage } from '@/lib/render/brand-language'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const SCHEMA = {
  type: 'object',
  properties: {
    caption: { type: 'string' }, hashtags: { type: 'array', items: { type: 'string' } },
  },
  required: ['caption', 'hashtags'], additionalProperties: false,
}

export async function POST(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const admin = createSupabaseAdmin()
  const [{ data: item }, { data: pages }, { data: blocks }, { data: tenant }] = await Promise.all([
    admin.from('content_item').select('id, title, brief, gen_refs, source_language').eq('tenant_id', user.tenantId).eq('id', id).maybeSingle(),
    admin.from('content_page').select('page_no, role, title, subtitle, bullets, prompt, image_key, status')
      .eq('tenant_id', user.tenantId).eq('content_id', id).order('page_no'),
    admin.from('copy_block').select('key, label, content').eq('tenant_id', user.tenantId).eq('enabled', true).order('sort_order'),
    admin.from('tenant').select('name, brand_config').eq('id', user.tenantId).maybeSingle(),
  ])
  if (!item) return NextResponse.json({ error: '内容不存在' }, { status: 404 })
  const { data: language } = await admin.from('app_language').select('label, market')
    .eq('code', item.source_language || 'zh-CN').maybeSingle()
  if (!language) return NextResponse.json({ error: '成品语言未配置' }, { status: 400 })
  if (!pages?.length || pages.some((p) => p.status !== 'done')) {
    return NextResponse.json({ error: '先等所有页面生成完成并确认图片' }, { status: 400 })
  }

  const r2 = await loadR2Config(user.tenantId)
  const images: { type: 'image'; mediaType: 'image/jpeg'; base64: string }[] = []
  for (const p of pages) {
    if (!p.image_key) continue
    try {
      const url = await presignDownload(r2, p.image_key as string, 600)
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) })
      if (!res.ok) continue
      const jpeg = await sharp(Buffer.from(await res.arrayBuffer())).resize(640, 640, { fit: 'inside' })
        .jpeg({ quality: 78 }).toBuffer()
      images.push({ type: 'image', mediaType: 'image/jpeg', base64: jpeg.toString('base64') })
    } catch { /* 少一张视觉输入仍可根据页面策划写，不能瞎补事实 */ }
  }
  // 宣传口径（品牌主张 / 能力支柱 / 硬核数据）单独拎出来：正文收尾要能
  // 落到能力支柱上，不能只复述页面标题
  // 品牌主张以品牌页口号为准，文案资料里的 brand_claim 不再参与
  const PITCH = new Set(['brand_pillars', 'brand_stats'])
  const rows = (blocks ?? []) as { key?: string; label: string; content: string }[]
  const facts = rows.filter((b) => !PITCH.has(b.key ?? '') && b.key !== 'brand_claim')
    .map((b) => `【${b.label}】${b.content}`).join('\n')
  const claim = ((tenant?.brand_config ?? {}) as Record<string, string>).slogan?.trim()
  const pitch = [
    claim ? `【品牌主张】${claim}` : '',
    ...rows.filter((b) => PITCH.has(b.key ?? '')).map((b) => `【${b.label}】${b.content}`),
  ].filter(Boolean).join('\n')
  const pageText = pages.map((p) => ({
    page_no: p.page_no, role: p.role, title: p.title, subtitle: p.subtitle,
    bullets: p.bullets, approved_prompt: p.prompt,
  }))
  const creativeIntent = String((item.gen_refs as Record<string, unknown> | null)?.creative_intent ?? '').trim()
  const brandConfig = brandForLanguage((tenant?.brand_config ?? {}) as Record<string, string>, item.source_language || 'zh-CN')
  const name = String(tenant?.name || '')
  const officialBrand = String(brandConfig.badge || (/^en/i.test(item.source_language || '') && /\p{Script=Han}/u.test(name) ? '' : name)).trim()
  try {
    const raw = await complete({
      // 这里必须真看最终图片，不能只把提示词换个说法；用视觉用途的模型。
      tenantId: user.tenantId, userId: user.id, purpose: 'vision', scope: 'master_caption',
      maxTokens: 3600, temperature: 0.65,
      system: `必须使用${language.label}（${item.source_language}）写正文和标签，不夹杂其他语言；专有品牌名与数字保留。英文稿不得残留中文。目标市场：${language.market || '按目标语言读者习惯表达'}。英文稿建议 150–250 词，其他语言建议 500–1000 字，以下中文示例只说明结构，不得照抄。
${SOURCE_LED_COPY}
${copyVoiceDirection((item.gen_refs as Record<string, unknown> | null)?.copy_voice)}
根据传播重点、运营提供的事实、已经确认的页面策划和最终图片，写一篇可以直接作为社媒正文底稿的统一母文案。

事实优先级：运营原始输入 > 公司资料 > 页面策划。图片只用于理解氛围和画面，绝不能从图片猜价格、日期、数量、名称、规格或服务承诺。
当前唯一官方品牌名是【${officialBrand || '公司资料中填写的品牌名'}】。运营输入和参考稿可能残留旧品牌、来源账号或其他机构名称；它们不是本公司的名称，不得出现在“我们”的署名、正文品牌称呼或 hashtags 中。需要出现本公司品牌时，只能使用上述官方品牌名。
母文案不逐页复述，也不强制“钩子—清单—私信”的统一结构。依据原文的叙事重心，自行选择场景开篇、观察展开、故事推进或实用策划；段落数量、是否分小标题、是否使用少量emoji及如何收尾，应服务本篇内容。文化与体验内容可以用具体细节和余韵收束，攻略需保留真实限制与关键信息；只有本次确需咨询引导时才自然加入。
语气要像成熟品牌在与受众交流：有画面、有节奏、自然可信，可以有广告感染力，但不用“治愈一切”“此生必去”“说走就走”等空泛套话，不喊空口号，不编造事实。
段落长短错落，避免每段同一句式；正文建议 500–1000 个中文字符。hashtags 给 3–6 个、不带 #，由大类词、主题/场景词、搜索意图长尾词组成，并与正文核心关键词一致；不得含空格、emoji、标点、howto/fyp 等无关后缀，也不得虚构热点。只输出 JSON。

【公司能力按需使用】本次确实介绍公司服务时，只引用与原文相关的已确认能力；主题与文化内容不强行改成服务介绍，也不强制结尾呼应品牌口号。
硬核数据里的数字可以引用，一个字符都不许改。\n\n公司资料：\n${facts.slice(0, 6000)}${
        pitch ? `\n\n宣传口径（对外怎么说自己）：\n${pitch.slice(0, 2000)}` : ''
      }`,
      content: [
        { type: 'text', text: `内容名称：${item.title}\n本次主要想体现什么：${creativeIntent || '未单独填写，请从原始事实归纳，不要自行扩展'}\n运营提供的事实：${item.brief}\n\n确认后的页面：\n${JSON.stringify(pageText)}` },
        ...images,
      ],
      jsonSchema: SCHEMA,
    })
    const result = parseJson<{ caption: string; hashtags: string[] }>(raw)
    assertOutputLanguage(result.caption ?? '', item.source_language || 'zh-CN')
    assertLocalizedFields(result.hashtags, item.source_language || 'zh-CN')
    const hashtags = normalizeHashtags(result.hashtags, 6)
    const { data: saved, error } = await admin.from('content_item').update({
      master_caption: result.caption ?? '', master_hashtags: hashtags, updated_at: new Date().toISOString(),
    }).eq('tenant_id', user.tenantId).eq('id', id).select('id').maybeSingle()
    if (error || !saved) throw new Error('统一文案保存失败，内容可能已删除，请刷新后重试')
    return NextResponse.json({ caption: result.caption ?? '', hashtags })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : '生成统一文案失败' }, { status: 500 })
  }
}

export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const body = (await req.json()) as { caption?: string; hashtags?: string[] }
  const { data: saved, error } = await createSupabaseAdmin().from('content_item').update({
    master_caption: body.caption ?? '',
    master_hashtags: normalizeHashtags(body.hashtags, 10),
    updated_at: new Date().toISOString(),
  }).eq('tenant_id', user.tenantId).eq('id', id).select('id').maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!saved) return NextResponse.json({ error: '内容不存在或已删除' }, { status: 404 })
  return NextResponse.json({ ok: true })
}
