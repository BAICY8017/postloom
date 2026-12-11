import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { draftFields, writeCaption } from '@/lib/ai/generate-copy'
import { autoPick } from '@/lib/materials/auto-pick'
import { translateFields } from '@/lib/ai/translate'
import { renderContent } from '@/lib/render'
import { AINotConfiguredError } from '@/lib/ai/gateway'

export const dynamic = 'force-dynamic'
export const maxDuration = 800

interface Step { name: string; ok: boolean; detail?: string; ms: number }

/**
 * 一键出稿：写一句选题 → 文案 → 选图 → 出图 → 各平台正文。
 *
 * 分步返回每一步的结果而不是一个成败 —— 中间哪一步不如意，
 * 运营改那一步再单独重跑即可，不用整条重来。
 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params
  const tenantId = user.tenantId

  const body = (await req.json().catch(() => ({}))) as {
    brief?: string
    skipDraft?: boolean
  }

  const admin = createSupabaseAdmin()
  const { data: item } = await admin.from('content_item')
    .select('template_id, spec_ids, account_ids, source_language')
    .eq('id', id).eq('tenant_id', tenantId).maybeSingle()
  if (!item) return NextResponse.json({ error: '内容不存在' }, { status: 404 })

  const steps: Step[] = []
  const run = async (name: string, fn: () => Promise<string>) => {
    const t = Date.now()
    try {
      const detail = await fn()
      steps.push({ name, ok: true, detail, ms: Date.now() - t })
      return true
    } catch (e) {
      if (e instanceof AINotConfiguredError) throw e
      steps.push({
        name, ok: false, ms: Date.now() - t,
        detail: e instanceof Error ? e.message : '失败',
      })
      return false
    }
  }

  try {
    // ① 文案。已有内容想保留就传 skipDraft
    if (!body.skipDraft) {
      if (!body.brief?.trim()) {
        return NextResponse.json({ error: '请先写一句选题' }, { status: 400 })
      }
      const ok = await run('起草文案', async () => {
        const fields = await draftFields(tenantId, item.template_id as string, body.brief!.trim(), user.id, item.source_language || 'zh-CN')
        const { error } = await admin.from('content_item')
          .update({ fields, translations: {}, brief: body.brief!.trim(), updated_at: new Date().toISOString() })
          .eq('id', id).eq('tenant_id', tenantId)
        if (error) throw new Error('文案保存失败')
        const n = Array.isArray((fields as Record<string, unknown>).compares)
          ? ((fields as Record<string, unknown>).compares as unknown[]).length : 0
        return `${n} 个条目`
      })
      // 文案是后面所有步骤的输入，这一步失败就没必要往下走
      if (!ok) return NextResponse.json({ steps }, { status: 200 })
    }

    // ② 转译：目标账号里有别的语言就补上，没有就跳过
    const translated = await run('转译', async () => {
      const wanted = (item.account_ids ?? []) as string[]
      let q = admin.from('social_account').select('language')
        .eq('tenant_id', tenantId).eq('enabled', true)
      if (wanted.length) q = q.in('id', wanted)
      const { data: accs } = await q
      const langs = [...new Set((accs ?? []).map((a) => a.language as string))]
        .filter((l) => l !== (item.source_language ?? 'zh-CN'))
      if (!langs.length) return '目标账号都是同一种语言，跳过'
      const done: string[] = []
      for (const l of langs) {
        await translateFields(tenantId, id, l, user.id)
        done.push(l)
      }
      return done.join('、')
    })
    if (!translated) return NextResponse.json({ steps }, { status: 502 })

    // ③ 选图
    await run('自动选图', async () => {
      const r = await autoPick(tenantId, id)
      if (!r.ids.length) return '图库里没有合适素材，将使用渐变底'
      const ctx = [r.region, r.season].filter(Boolean).join(' · ')
      // 放宽过条件就必须说出来，否则人不看图就发出去了
      const warn = r.compromises.length ? ` ⚠ ${r.compromises.join('；')}` : ''
      return `${r.ids.length} 张${ctx ? `（${ctx}）` : ''}${warn}`
    })

    // ④ 出图
    await run('生成图片', async () => {
      const r = await renderContent(tenantId, id)
      const bad = r.outcomes.filter((o) => o.status === 'failed')
      if (bad.length) throw new Error(`${bad.length} 个规格失败：${bad[0].error}`)
      return `${r.total} 张 / ${r.outcomes.length} 个平台`
    })

    // ⑤ 各账号正文
    await run('撰写正文', async () => {
      const wanted = (item.account_ids ?? []) as string[]
      let q = admin.from('social_account').select('id, spec_id, name, language')
        .eq('tenant_id', tenantId).eq('enabled', true).order('sort_order')
      if (wanted.length) q = q.in('id', wanted)
      const { data: accs } = await q

      let n = 0
      for (const a of accs ?? []) {
        const r = await writeCaption(tenantId, id, a.id as string, user.id)
        const { error } = await admin.from('content_render').upsert(
          {
            tenant_id: tenantId, content_id: id,
            account_id: a.id, spec_id: a.spec_id,
            language: (a.language as string) ?? 'zh-CN',
            caption: r.caption, hashtags: r.hashtags,
          },
          { onConflict: 'content_id,account_id,language' },
        )
        if (error) throw new Error('账号正文保存失败')
        n++
      }
      return `${n} 个账号`
    })

    return NextResponse.json({ steps })
  } catch (e) {
    if (e instanceof AINotConfiguredError) {
      return NextResponse.json({ error: e.message, steps }, { status: 400 })
    }
    return NextResponse.json(
      { error: e instanceof Error ? e.message : '出稿失败', steps },
      { status: 500 },
    )
  }
}
