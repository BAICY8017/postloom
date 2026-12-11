import { NextResponse } from 'next/server'
import { getCurrentUser, createSupabaseAdmin } from '@/lib/supabase/server'
import { draftFields } from '@/lib/ai/generate-copy'
import { AINotConfiguredError } from '@/lib/ai/gateway'

export const dynamic = 'force-dynamic'
export const maxDuration = 300

/** 给一句选题，AI 铺出整套版面文案 */
export async function POST(req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await getCurrentUser()
  if (!user?.tenantId) return NextResponse.json({ error: '未登录' }, { status: 401 })
  const { id } = await ctx.params

  const { brief, save } = (await req.json()) as { brief?: string; save?: boolean }
  if (!brief?.trim()) return NextResponse.json({ error: '请先写一句选题' }, { status: 400 })

  const admin = createSupabaseAdmin()
  const { data: item } = await admin.from('content_item')
    .select('template_id, source_language').eq('id', id).eq('tenant_id', user.tenantId).maybeSingle()
  if (!item) return NextResponse.json({ error: '内容不存在' }, { status: 404 })

  try {
    const fields = await draftFields(user.tenantId, item.template_id as string, brief.trim(), user.id, item.source_language || 'zh-CN')
    // save=false 时只回传给前端预览，由人决定要不要覆盖已有内容
    if (save !== false) {
      // brief 一并存下 —— 生成各账号正文时还要用它，
      // 之前用完即弃，写正文的模型根本不知道当初的选题是什么
      const { error } = await admin.from('content_item')
        .update({ fields, translations: {}, brief: brief.trim(), updated_at: new Date().toISOString() })
        .eq('id', id).eq('tenant_id', user.tenantId)
      if (error) throw new Error('文案保存失败，请重试')
    }
    return NextResponse.json({ fields })
  } catch (e) {
    const status = e instanceof AINotConfiguredError ? 400 : 500
    return NextResponse.json({ error: e instanceof Error ? e.message : '生成失败' }, { status })
  }
}
