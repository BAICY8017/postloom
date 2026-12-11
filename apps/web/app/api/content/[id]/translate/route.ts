import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { translateFields } from '@/lib/ai/translate'
import { AINotConfiguredError } from '@/lib/ai/gateway'

export const dynamic = 'force-dynamic'
export const maxDuration = 600

/**
 * 转译成目标语言。不传 languages 就补齐所有目标账号需要、
 * 但还没有译文的语言 —— 一键把缺的都补上。
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const { languages, force } = (await req.json().catch(() => ({}))) as {
    languages?: string[]; force?: boolean
  }

  const admin = createSupabaseAdmin()
  const { data: item } = await admin.from('content_item')
    .select('source_language, translations, account_ids')
    .eq('id', id).eq('tenant_id', user.tenantId).maybeSingle()
  if (!item) return NextResponse.json({ error: '内容不存在' }, { status: 404 })

  let targets = languages
  if (!targets?.length) {
    const wanted = (item.account_ids ?? []) as string[]
    let q = admin.from('social_account').select('language')
      .eq('tenant_id', user.tenantId).eq('enabled', true)
    if (wanted.length) q = q.in('id', wanted)
    const { data: accs } = await q
    const have = Object.keys((item.translations ?? {}) as Record<string, unknown>)
    targets = [...new Set((accs ?? []).map((a) => a.language as string))]
      .filter((l) => l !== item.source_language)
      .filter((l) => force || !have.includes(l))
  }
  if (!targets.length) {
    return NextResponse.json({ results: [], note: '没有需要补的语言' })
  }

  const results: { language: string; ok: boolean; error?: string }[] = []
  for (const lang of targets) {
    try {
      await translateFields(user.tenantId, id, lang, user.id)
      results.push({ language: lang, ok: true })
    } catch (e) {
      if (e instanceof AINotConfiguredError) {
        return NextResponse.json({ error: e.message, results }, { status: 400 })
      }
      results.push({ language: lang, ok: false, error: e instanceof Error ? e.message : '失败' })
    }
  }
  return NextResponse.json({ results }, { status: results.some((r) => !r.ok) ? 502 : 200 })
}
