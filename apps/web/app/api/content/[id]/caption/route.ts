import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { writeCaption } from '@/lib/ai/generate-copy'
import { AINotConfiguredError } from '@/lib/ai/gateway'
import { normalizeHashtags } from '@/lib/hashtags'
import { assertOutputLanguage, assertLocalizedFields } from '@/lib/ai/output-language'
import { contentLanguage, supportsContentLanguage } from '@/lib/content-language'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

/** 人工改过的正文回存。AI 只是起草，最终以人改完的为准 */
export async function PATCH(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params

  const { account_id, caption, hashtags } = (await req.json()) as {
    account_id?: string; caption?: string; hashtags?: string[]
  }
  if (!account_id) return NextResponse.json({ error: '缺少账号' }, { status: 400 })

  // 行的语言必须跟账号走：出图那行是 ja，文案写到 zh-CN 行上
  // 等于写丢了 —— 图和文案永远对不上（踩过一次）
  const admin = createSupabaseAdmin()
  const [{ data: acc }, { data: item }] = await Promise.all([
    admin.from('social_account').select('language, spec_id').eq('id', account_id)
      .eq('tenant_id', user.tenantId).eq('enabled', true).maybeSingle(),
    admin.from('content_item').select('gen_mode, aigc_spec_id, source_language')
      .eq('tenant_id', user.tenantId).eq('id', id).maybeSingle(),
  ])
  if (!item) return NextResponse.json({ error: '内容不存在' }, { status: 404 })
  if (!acc) return NextResponse.json({ error: '账号不存在' }, { status: 404 })
  const language = contentLanguage(item, acc.language)
  const { data: spec } = await admin.from('platform_spec').select('platform').eq('id', acc.spec_id).maybeSingle()
  if (item.gen_mode === 'aigc' && (acc.spec_id !== item.aigc_spec_id || !spec || !supportsContentLanguage(spec.platform, language, acc.language))) {
    return NextResponse.json({ error: '账号的版面或语言与成品不一致' }, { status: 400 })
  }
  try { assertOutputLanguage(caption ?? '', language); assertLocalizedFields(hashtags, language) }
  catch (e) { return NextResponse.json({ error: e instanceof Error ? e.message : '正文语言不正确' }, { status: 422 }) }

  const { error } = await admin.from('content_render').upsert(
    {
      tenant_id: user.tenantId, content_id: id, account_id,
      spec_id: acc.spec_id,
      language,
      caption: caption ?? '',
      hashtags: normalizeHashtags(hashtags, 20),
    },
    { onConflict: 'content_id,account_id,language' },
  )
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ ok: true })
}

/** 为各账号分别写正文。不传 account_id 就是这条内容的全部目标账号 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const { account_id } = (await req.json().catch(() => ({}))) as { account_id?: string }

  const admin = createSupabaseAdmin()
  const { data: item, error: itemError } = await admin.from('content_item').select('account_ids, gen_mode, aigc_spec_id, source_language')
    .eq('id', id).eq('tenant_id', user.tenantId).maybeSingle()
  if (itemError) return NextResponse.json({ error: '读取内容失败，请重试' }, { status: 500 })
  if (!item) return NextResponse.json({ error: '内容不存在' }, { status: 404 })
  let accountIds: string[]
  if (account_id) {
    accountIds = [account_id]
  } else {
    const wanted = (item.account_ids ?? []) as string[]
    let q = admin.from('social_account').select('id')
      .eq('tenant_id', user.tenantId).eq('enabled', true).order('sort_order')
    if (wanted.length) q = q.in('id', wanted)
    const { data } = await q
    accountIds = (data ?? []).map((s) => s.id as string)
  }
  if (!accountIds.length) return NextResponse.json({ error: '没有可用账号' }, { status: 400 })

  const { data: accs, error: accountError } = await admin.from('social_account')
    .select('id, spec_id, language').eq('tenant_id', user.tenantId).eq('enabled', true).in('id', accountIds)
  if (accountError) return NextResponse.json({ error: '读取账号失败，请重试' }, { status: 500 })
  if (!accs || accs.length !== accountIds.length) return NextResponse.json({ error: '目标账号不存在或已停用' }, { status: 400 })
  const { data: spec } = await admin.from('platform_spec').select('platform').eq('id', item.aigc_spec_id).maybeSingle()
  if (item.gen_mode === 'aigc' && accs.some((a) => a.spec_id !== item.aigc_spec_id || !spec
    || !supportsContentLanguage(spec.platform, contentLanguage(item, a.language), a.language))) {
    return NextResponse.json({ error: '目标账号的版面或语言与成品不一致' }, { status: 400 })
  }
  const specOf = new Map((accs ?? []).map((a) => [a.id as string, a.spec_id as string]))
  const langOf = new Map((accs ?? []).map((a) => [a.id as string, contentLanguage(item, a.language)]))
  const { data: tasks, error: taskError } = await admin.from('publish_task').select('account_id')
    .eq('tenant_id', user.tenantId).eq('content_id', id)
  if (taskError) return NextResponse.json({ error: '读取发布任务失败，请重试' }, { status: 500 })
  const frozen = new Set((tasks ?? []).map((t) => t.account_id as string))

  const results: { account_id: string; ok: boolean; caption?: string; error?: string }[] = []
  for (const aid of accountIds) {
    if (frozen.has(aid)) { results.push({ account_id: aid, ok: true }); continue }
    try {
      const r = await writeCaption(user.tenantId, id, aid, user.id)
      // 渲染行可能还不存在（先写文案后出图），用 upsert 兜住
      const { error } = await admin.from('content_render').upsert(
        {
          tenant_id: user.tenantId, content_id: id,
          account_id: aid, spec_id: specOf.get(aid),
          language: langOf.get(aid) ?? 'zh-CN',
          caption: r.caption, hashtags: r.hashtags,
        },
        { onConflict: 'content_id,account_id,language' },
      )
      if (error) throw new Error('正文保存失败，请重试')
      results.push({ account_id: aid, ok: true, caption: r.caption })
    } catch (e) {
      if (e instanceof AINotConfiguredError) {
        return NextResponse.json({ error: e.message }, { status: 400 })
      }
      results.push({ account_id: aid, ok: false, error: e instanceof Error ? e.message : '生成失败' })
    }
  }
  const failed = results.some((r) => !r.ok)
  return NextResponse.json({ results, ...(failed ? { error: '部分账号正文生成或保存失败，请修正后再建立任务' } : {}) }, { status: failed ? 502 : 200 })
}
