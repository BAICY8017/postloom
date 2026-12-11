import { NextResponse } from 'next/server'
import { createSupabaseAdmin, invalidateSessionCache, requireAdmin, writeAudit } from '@/lib/supabase/server'
import { passwordIssues } from '@/lib/password-policy'

export const dynamic = 'force-dynamic'

function reply(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(req: Request) {
  const { user, deny } = await requireAdmin()
  if (deny) return reply({ error: deny.error }, deny.status)
  const body = await req.json().catch(() => null)
  if (!body || typeof body.id !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(body.id)) {
    return reply({ error: '请选择需要设置密码的成员' }, 400)
  }
  if (typeof body.password !== 'string' || passwordIssues(body.password).length) {
    return reply({ error: '密码需为 12–128 位，包含大小写字母、数字和符号，且不能以常见弱密码开头' }, 400)
  }

  try {
    const admin = createSupabaseAdmin()
    // 用本租户启用成员解析认证编号，拒绝客户端指定任意认证用户。
    const { data: member, error } = await admin.from('membership')
      .select('user_id').eq('tenant_id', user!.tenantId!).eq('id', body.id).eq('status', 'active').maybeSingle()
    if (error) return reply({ error: '核对成员失败，请稍后重试' }, 503)
    if (!member) return reply({ error: '只能为本团队的启用成员设置密码' }, 403)

    // 密码是全局的：账号还在其它工作区使用时，本工作区管理员改密等于能登录进别人的工作区。
    // 这条查询故意不带 eq('tenant_id', 本租户)——要确认的就是「本租户之外有没有记录」；
    // 只取条数，不读取其它租户的任何字段。查不出来按不能改处理。
    const { count: elsewhere, error: elsewhereError } = await admin.from('membership')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', member.user_id).neq('tenant_id', user!.tenantId!)
    if (elsewhereError || typeof elsewhere !== 'number') return reply({ error: '核对成员失败，请稍后重试' }, 503)
    if (elsewhere > 0) return reply({ error: '该账号还在其它工作区使用，密码由本人保管，这里不能重设' }, 403)

    const { error: updateError } = await admin.auth.admin.updateUserById(member.user_id, { password: body.password })
    if (updateError) return reply({ error: '密码未设置成功，请检查密码是否符合要求后重试' }, 400)
    invalidateSessionCache()
    await writeAudit({ tenantId: user!.tenantId!, userId: user!.id,
      action: 'set_member_password', entityType: 'membership', entityId: body.id,
    }).catch(() => {})
    return reply({ ok: true, message: '密码已设置，成员可直接使用新密码登录，无需再次重设。' })
  } catch {
    // 认证服务异常可能包含请求内容；不要记录或透传原始错误。
    return reply({ error: '暂时无法确认设置结果，请稍后重试' }, 503)
  }
}
