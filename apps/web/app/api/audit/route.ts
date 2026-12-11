import { NextResponse } from 'next/server'
import { requireAdmin, createSupabaseAdmin } from '@/lib/supabase/server'

export const dynamic = 'force-dynamic'

/** 审计日志。谁在什么时候改了什么 —— 只记字段名不记值 */
export async function GET(req: Request) {
  // 日志里有成员账号、角色调整、密码设置等操作痕迹，只给管理员看；运营人员不需要也不该看到别人的操作记录。
  const { user, deny } = await requireAdmin()
  if (deny) return NextResponse.json({ error: deny.status === 403 ? '只有管理员可以查看操作记录' : deny.error }, { status: deny.status })

  // limit=abc 会算出 NaN，原样传给数据库接口会报错；非正整数一律回落到默认 100 条。
  const asked = Number(new URL(req.url).searchParams.get('limit') ?? 100)
  const limit = Number.isInteger(asked) && asked > 0 ? Math.min(asked, 300) : 100
  const { data, error } = await createSupabaseAdmin()
    .from('audit_log')
    .select('id, action, entity_type, entity_id, after, occurred_at, actor:user_id(name, email)')
    .eq('tenant_id', user!.tenantId!)
    .order('occurred_at', { ascending: false })
    .limit(limit)
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })
  return NextResponse.json({ logs: data ?? [] })
}
