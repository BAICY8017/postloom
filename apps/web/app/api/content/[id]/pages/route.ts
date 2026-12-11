import { chooseVisualDirection } from '@/lib/ai/visual-direction'
import { STYLE_PACKS, styleForContent } from '@/lib/render/styles'
import { normalizeCopyVoice } from '@/lib/ai/copy-voice'
import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { composeStoryPrompt, draftStoryPlan, type StoryPromptSections } from '@/lib/ai/story-plan'
import { suggestRefs } from '@/lib/materials/suggest-refs'
import { cleanStoryEditor, storyBaseId } from '@/lib/story-editor'
import { supportsContentLanguage } from '@/lib/content-language'
import { readStoryWorkspace } from '@/lib/story-workspace'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

async function ownedContent(tenantId: string, id: string) {
  return createSupabaseAdmin().from('content_item').select('id, gen_refs, inspiration_profile')
    .eq('tenant_id', tenantId).eq('id', id).maybeSingle()
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const { data: item } = await ownedContent(user.tenantId, id)
  if (!item) return NextResponse.json({ error: '内容不存在' }, { status: 404 })

  const admin = createSupabaseAdmin()
  // 轮询只读轻量状态，避免重新签整套 URL 触发所有图片重载。
  if (new URL(req.url).searchParams.get('status_only') === '1') {
    const { data: pages, error } = await admin.from('content_page').select('id, status, progress, error_msg, queued_at, started_at, finished_at')
      .eq('tenant_id', user.tenantId).eq('content_id', id).order('page_no')
    return NextResponse.json(error ? { error: '进度读取失败' } : { pages }, { status: error ? 500 : 200 })
  }
  try { return NextResponse.json(await readStoryWorkspace(user.tenantId,id)) }
  catch { return NextResponse.json({error:'页面读取失败，请重试'},{status:503}) }
}

/** 大白话主题 → 页面故事线 → 每页参考图 → 每页独立提示词 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const body = (await req.json()) as {
    brief?: string; creative_intent?: string; spec_id?: string; page_count?: number
    source_language?: string
    gen_refs?: { logo?: boolean; qr?: string[]; website?: boolean; inspiration_focus?: string[]; creative_intent?: string; copy_voice?: string; layout_mode?: string; layout_style?: string }
  }
  const creativeIntent = (body.creative_intent ?? body.gen_refs?.creative_intent ?? '').trim().slice(0, 160)
  if (!creativeIntent) return NextResponse.json({ error: '先写清楚本次主要想体现什么' }, { status: 400 })
  if (!body.brief?.trim()) return NextResponse.json({ error: '请补充内容要点与可用事实' }, { status: 400 })
  if (!body.spec_id) return NextResponse.json({ error: '先选择要生成的版面' }, { status: 400 })
  if (!body.source_language) return NextResponse.json({ error: '先选择成品语言' }, { status: 400 })
  let count = Math.min(Math.max(Number(body.page_count) || 5, 1), 12)
  const admin = createSupabaseAdmin()
  const [{ data: item }, { data: spec }, { data: existing }, { data: account }, { data: language }] = await Promise.all([
    ownedContent(user.tenantId, id).then((r) => r),
    // platform_spec 是所有租户共用的规格表，本身没有 tenant_id
    admin.from('platform_spec').select('id, label, platform, width, height, max_images')
      .eq('id', body.spec_id).eq('enabled', true).maybeSingle(),
    admin.from('content_page').select('id').eq('tenant_id', user.tenantId)
      .eq('content_id', id).in('status', ['done', 'queued', 'running', 'compositing']).limit(1),
    // 只允许生成当前租户确实启用、且使用这个版面的账号语言。
    admin.from('social_account').select('id, language').eq('tenant_id', user.tenantId)
      .eq('enabled', true).eq('spec_id', body.spec_id),
    // app_language 是全局语言字典，本身没有 tenant_id。
    admin.from('app_language').select('code, label, market')
      .eq('enabled', true).eq('code', body.source_language).maybeSingle(),
  ])
  if (!item) return NextResponse.json({ error: '内容不存在' }, { status: 404 })
  if (!spec) return NextResponse.json({ error: '版面不存在' }, { status: 404 })
  if (!language || !account?.some(a => supportsContentLanguage(spec.platform, body.source_language!, a.language))) {
    return NextResponse.json({ error: '这个版面没有支持所选语言的启用账号' }, { status: 400 })
  }
  count = Math.min(count, Number(spec.max_images) || 12)
  if (existing?.length) {
    return NextResponse.json({ error: '已有完成或正在生成的页面，请在完成后到审核页单独重做，不要覆盖整套成品。' }, { status: 409 })
  }
  const flags = {
    logo: body.gen_refs?.logo !== false,
    qr: (body.gen_refs?.qr ?? []).filter((x) => ['wecom', 'line', 'whatsapp'].includes(x)),
    website: Boolean(body.gen_refs?.website),
  }
  const inspirationFocus = (body.gen_refs?.inspiration_focus ?? ['composition', 'color', 'light', 'style'])
    .filter((x) => ['composition', 'color', 'light', 'style'].includes(x))
  try {
    const automatic = body.gen_refs?.layout_mode !== 'manual'
    let recentStyles: string[] = []
    if (automatic) {
      const { data: recent, error: historyError } = await admin.from('content_item').select('id, style_id')
        .eq('tenant_id', user.tenantId).eq('gen_mode', 'aigc').eq('generation_status', 'done').neq('id', id).order('created_at', {ascending:false}).limit(10)
      if (historyError) throw new Error('最近版式读取失败，请稍后重试')
      recentStyles = (recent ?? []).map(x=>styleForContent(x.style_id, x.id).id)
    }
    const visualTask = automatic ? chooseVisualDirection({tenantId:user.tenantId,userId:user.id,kind:'image',brief:body.brief.trim(),avoid:recentStyles})
      : Promise.resolve({id:STYLE_PACKS.find(s=>s.id===body.gen_refs?.layout_style)?.id ?? 'classic',reason:'手动选择，整套沿用',density:'structured'})
    // 大纲与版式选择互不依赖，画面提示词才需要选好的版式。
    const [visual, plan] = await Promise.all([visualTask, draftStoryPlan({
      tenantId: user.tenantId, userId: user.id, brief: body.brief.trim(),
      visualDirection: visualTask,
      creativeIntent, copyVoice: normalizeCopyVoice(body.gen_refs?.copy_voice),
      pageCount: count, spec, flags,
      language,
      inspirationProfile: (item.inspiration_profile ?? {}) as Record<string, unknown>,
      inspirationFocus,
    })])
    const { error } = await admin.from('content_page').upsert(plan.map((p) => ({
      tenant_id: user.tenantId, content_id: id, page_no: p.page_no,
      role: p.role, title: p.title, subtitle: p.subtitle, bullets: p.bullets,
      visual_brief: p.visual_brief,
      background_material_id: p.background_material_id,
      background_mode: p.background_mode,
      reference_material_id: p.reference_material_id,
      prompt: p.prompt, prompt_sections: p.prompt_sections,
      prompt_note: p.prompt_note, brand_layout: p.brand_layout,
      status: 'draft', progress: 0, error_msg: null, updated_at: new Date().toISOString(),
    })), { onConflict: 'content_id,page_no' })
    if (error) throw new Error(error.message)
    await admin.from('content_page').delete().eq('tenant_id', user.tenantId)
      .eq('content_id', id).gt('page_no', count).neq('status', 'done')
    await admin.from('content_item').update({
      style_id: visual.id, brief: body.brief.trim(), aigc_spec_id: spec.id, aigc_page_count: count,
      source_language: language.code,
      gen_refs: { ...flags, inspiration_focus: inspirationFocus, creative_intent: creativeIntent, copy_voice: normalizeCopyVoice(body.gen_refs?.copy_voice), layout_mode: automatic ? 'auto' : 'manual', layout_style: visual.id, layout_reason: visual.reason },
      generation_status: 'planned', status: 'draft', updated_at: new Date().toISOString(),
    }).eq('tenant_id', user.tenantId).eq('id', id)
    return NextResponse.json({ ok: true, count: plan.length })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : '生成页面策划失败' }, { status: 500 })
  }
}

/** 提示词和参考图都按页保存；只允许改当前租户自己的页面 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const body = (await req.json()) as {
    page_id?: string
    role?: string
    title?: string
    subtitle?: string
    bullets?: string[]
    visual_brief?: string
    prompt?: string
    prompt_sections?: Partial<StoryPromptSections>
    brand_layout?: Record<string, unknown>
    background_material_id?: string | null
    background_mode?: 'library' | 'generate'
    reference_material_id?: string | null
    reroll_background?: boolean
    reroll_ref?: boolean
  }
  if (!body.page_id) return NextResponse.json({ error: '缺少页面' }, { status: 400 })
  const admin = createSupabaseAdmin()
  const { data: currentPage } = await admin.from('content_page').select('*')
    .eq('tenant_id', user.tenantId).eq('content_id', id).eq('id', body.page_id).maybeSingle()
  if (!currentPage) return NextResponse.json({ error: '页面不存在' }, { status: 404 })
  if (!['draft', 'failed', 'done'].includes(currentPage.status)) {
    return NextResponse.json({ error: '页面正在生成，请完成后再修改' }, { status: 409 })
  }
  if (body.reroll_background || body.reroll_ref) {
    const [{ data: page }, { data: others }] = await Promise.all([
      admin.from('content_page').select('id, visual_brief, role').eq('tenant_id', user.tenantId)
        .eq('content_id', id).eq('id', body.page_id).maybeSingle(),
      admin.from('content_page').select('background_material_id, reference_material_id').eq('tenant_id', user.tenantId).eq('content_id', id),
    ])
    if (!page) return NextResponse.json({ error: '页面不存在' }, { status: 404 })
    const refs = await suggestRefs(user.tenantId, `${page.visual_brief}\n本页作用：${page.role}`, {
      n: 1, exclude: (others ?? []).map((x) => (x.background_material_id || x.reference_material_id) as string).filter(Boolean), userId: user.id,
    })
    if (!refs[0]) return NextResponse.json({ error: '图库里没有更多合适的背景图' }, { status: 404 })
    const { data: changed, error } = await admin.from('content_page').update({
      background_material_id: refs[0].id, reference_material_id: refs[0].id,
      background_mode: 'library', status: 'draft', progress: 0,
      error_msg: null, updated_at: new Date().toISOString(),
    }).eq('tenant_id', user.tenantId).eq('content_id', id).eq('id', body.page_id)
      .in('status', ['draft', 'failed', 'done']).select('id').maybeSingle()
    if (error) return NextResponse.json({ error: error.message }, { status: 500 })
    if (!changed) return NextResponse.json({ error: '页面正在生成或不存在，请刷新后再修改' }, { status: 409 })
    await admin.from('content_item').update({ generation_status: 'planned', status: 'draft', updated_at: new Date().toISOString() })
      .eq('tenant_id', user.tenantId).eq('id', id)
    return NextResponse.json({ ok: true, background: refs[0] })
  }
  const patch: Record<string, unknown> = { updated_at: new Date().toISOString() }
  if (typeof body.role === 'string') patch.role = body.role.trim().slice(0, 18)
  if (typeof body.title === 'string') patch.title = body.title.trim().slice(0, 42)
  if (typeof body.subtitle === 'string') patch.subtitle = body.subtitle.trim().slice(0, 68)
  if (Array.isArray(body.bullets)) patch.bullets = body.bullets.map((x) => String(x).trim().slice(0, 48)).filter(Boolean).slice(0, 3)
  if (typeof body.visual_brief === 'string') patch.visual_brief = body.visual_brief.trim().slice(0, 500)
  if (typeof body.prompt === 'string') patch.prompt = body.prompt
  if (body.prompt_sections && typeof body.prompt_sections === 'object') {
    const clean = Object.fromEntries(['theme', 'content', 'style', 'control', 'brand'].map((key) =>
      [key, typeof body.prompt_sections?.[key as keyof StoryPromptSections] === 'string'
        ? body.prompt_sections[key as keyof StoryPromptSections]!.trim().slice(0, 1600) : ''])) as unknown as StoryPromptSections
    patch.prompt_sections = clean
    patch.prompt = composeStoryPrompt(clean)
  }
  if (body.brand_layout && typeof body.brand_layout === 'object') {
    const layout = { ...currentPage.brand_layout, ...body.brand_layout }
    const positions = ['auto', 'top-left', 'top-right', 'bottom-left', 'bottom-right']
    const styles = ['auto', 'light', 'dark', 'glass']
    patch.brand_layout = {
      position: positions.includes(String(layout.position)) ? layout.position : 'auto',
      style: styles.includes(String(layout.style)) ? layout.style : 'auto',
      show_logo: Boolean(layout.show_logo),
      show_qr: Boolean(layout.show_qr),
      show_website: Boolean(layout.show_website),
      editor: cleanStoryEditor(layout.editor),
    }
  }
  if ('background_material_id' in body) {
    patch.background_material_id = body.background_material_id
    patch.reference_material_id = body.background_material_id
  } else if ('reference_material_id' in body) {
    patch.background_material_id = body.reference_material_id
    patch.reference_material_id = body.reference_material_id
  }
  if (body.background_mode === 'library' || body.background_mode === 'generate') patch.background_mode = body.background_mode
  const editor = cleanStoryEditor((patch.brand_layout as Record<string, unknown> | undefined)?.editor)
  const materialIds = [...new Set([
    ...(editor.referenceIds ?? []),
    ...('background_material_id' in patch && patch.background_material_id ? [String(patch.background_material_id)] : []),
  ])]
  if (materialIds.length) {
    const { data: materials, error } = await admin.from('asset_material').select('id, usable, source')
      .eq('tenant_id', user.tenantId).eq('kind', 'image').in('id', materialIds)
    if (error) return NextResponse.json({ error: '素材读取失败' }, { status: 500 })
    if (materials?.length !== materialIds.length || materials.some((m) => !m.usable
      || (m.id === patch.background_material_id && m.source === 'external'))) {
      return NextResponse.json({ error: '请选择本品牌的可用图片；灵感参考不能直接作为发布背景' }, { status: 400 })
    }
  }
  if (editor.renderMode === 'compose' && !storyBaseId({ ...currentPage, ...patch })) {
    return NextResponse.json({ error: '还没有无字底图，请先生成背景或从素材库选图' }, { status: 400 })
  }
  const changesOutput = ['role', 'title', 'subtitle', 'bullets', 'visual_brief', 'prompt', 'prompt_sections', 'brand_layout', 'background_material_id', 'background_mode', 'reference_material_id']
    .some((key) => key in body)
  if (changesOutput) Object.assign(patch, { status: 'draft', progress: 0, error_msg: null })
  const { data: changed, error } = await admin.from('content_page').update(patch)
    .eq('tenant_id', user.tenantId).eq('content_id', id).eq('id', body.page_id)
    .in('status', ['draft', 'failed', 'done']).select('id').maybeSingle()
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  if (!changed) return NextResponse.json({ error: '页面正在生成或不存在，请刷新后再修改' }, { status: 409 })
  if (changesOutput) {
    await admin.from('content_item').update({ generation_status: 'planned', status: 'draft', updated_at: new Date().toISOString() })
      .eq('tenant_id', user.tenantId).eq('id', id)
  }
  return NextResponse.json({ ok: true })
}
