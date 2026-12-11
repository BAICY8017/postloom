import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { requireAdmin, createSupabaseAdmin, writeAudit, invalidateSessionCache } from '@/lib/supabase/server'
import { passwordInviteUrl } from '@/lib/password-invite'
import { passwordIssues } from '@/lib/password-policy'
import { usesLocalDatabase } from '@/lib/local-database'

export const dynamic = 'force-dynamic'


/** 认证管理客户端。只有本文件用得到，不放进通用模块 */
function authAdmin() {
  if(usesLocalDatabase())return createSupabaseAdmin()
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('缺少 SUPABASE_SERVICE_ROLE_KEY')
  return createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } })
}

type Db = ReturnType<typeof createSupabaseAdmin>

/**
 * 该账号是否还属于其它工作区。认证账号和密码是全局的：只要它在别的工作区也有成员记录，
 * 本工作区管理员拿到设密链接或直接改密，就等于能以对方身份登录进别人的工作区。
 *
 * 这里故意不带 eq('tenant_id', 本租户)：要回答的正是「本租户之外有没有记录」，
 * 是为保护其它租户做的存在性检查。只取条数（head + count），不读取其它租户的任何字段；
 * 停用的记录也算，因为对方管理员随时可以重新启用。
 * 查不出来返回 null，调用方一律按「不能发链接/不能改密」处理，不放行。
 */
async function usedByOtherWorkspace(admin: Db, userId: string, tenantId: string): Promise<boolean | null> {
  const { count, error } = await admin.from('membership')
    .select('id', { count: 'exact', head: true })
    .eq('user_id', userId).neq('tenant_id', tenantId)
  if (error || typeof count !== 'number') return null
  return count > 0
}

/** 按认证服务里的邮箱找账号。读取全部分页，避免账号超过两百个后误判为不存在；查询失败返回 null */
async function findAuthUserByEmail(auth: Db, email: string) {
  for (let page = 1; ; page++) {
    const { data: list, error } = await auth.auth.admin.listUsers({ page, perPage: 200 })
    if (error || !list?.users) return null
    const found = list.users.find((u) => u.email?.toLowerCase() === email)
    if (found) return { user: found }
    if (list.users.length < 200) return { user: undefined }
  }
}

export async function GET() {
  const { user, deny } = await requireAdmin()
  if (deny) return NextResponse.json({ error: deny.error }, { status: deny.status })

  const admin = createSupabaseAdmin()
  const { data, error } = await admin
    .from('membership')
    .select('id, role, status, created_at, user:user_id(id, email, name, status)')
    .eq('tenant_id', user!.tenantId!)
    .order('created_at')
  if (error) return NextResponse.json({ error: error.message }, { status: 500 })

  return NextResponse.json({ members: data ?? [], me: user!.id })
}

/** 密码只交给认证服务；业务表、响应和操作记录均不保存密码。 */
export async function POST(req: Request) {
  const { user, deny } = await requireAdmin()
  if (deny) return NextResponse.json({ error: deny.error }, { status: deny.status })

  const body = await req.json().catch(() => null)
  if (!body || typeof body !== 'object') return NextResponse.json({ error: '请填写成员资料' }, { status: 400 })
  const { account, name, role, password } = body
  if (typeof account !== 'string' || !account.trim()) return NextResponse.json({ error: '请填写账号' }, { status: 400 })
  if (name !== undefined && typeof name !== 'string') return NextResponse.json({ error: '姓名格式不正确' }, { status: 400 })
  if (role !== undefined && !['admin', 'member'].includes(role)) return NextResponse.json({ error: '请选择管理员或运营人员' }, { status: 400 })
  const directPassword = password !== undefined
  if (directPassword && (typeof password !== 'string' || passwordIssues(password).length)) {
    return NextResponse.json({ error: '密码需为 12–128 位，包含大小写字母、数字和符号，且不能以常见弱密码开头' }, { status: 400 })
  }
  const email = account.trim().toLowerCase()
  if (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return NextResponse.json({ error: '账号格式不正确' }, { status: 400 })
  const wantRole = role === 'admin' ? 'admin' : 'member'

  try {
    const auth = authAdmin()
    const admin = createSupabaseAdmin()

    // 认证用户是全局账号，不能用“新增成员”覆盖已存在账号的密码。
    const lookup = await findAuthUserByEmail(auth, email)
    if (!lookup) return NextResponse.json({ error: '核对账号失败，请稍后重试' }, { status: 503 })
    let authUser: { id: string; email?: string } | undefined = lookup.user
    // 本次请求之前就存在的账号才可能属于其它工作区；刚创建的不用查。
    const alreadyRegistered = Boolean(authUser)
    if (authUser && directPassword) {
      return NextResponse.json({ error: '账号已存在。已在团队中的成员请使用下方「设置密码」；添加已有账号请改选「本人通过链接设置」。' }, { status: 409 })
    }

    if (!authUser) {
      const { data, error } = await auth.auth.admin.createUser({
        email, email_confirm: true, user_metadata: { name: name ?? '' },
        ...(directPassword ? { password } : {}),
      })
      if (error) return NextResponse.json({ error: '创建账号失败，请检查账号是否已存在及密码是否符合要求' }, { status: 400 })
      authUser = data.user ?? undefined
    }
    if (!authUser) return NextResponse.json({ error: '创建用户失败' }, { status: 500 })

    // 添加入口不能覆盖既有成员的角色，否则会绕过调整角色时的保护。
    const { data: existing, error: existingError } = await admin.from('membership').select('id')
      .eq('tenant_id', user!.tenantId!).eq('user_id', authUser.id).maybeSingle()
    if (existingError) return NextResponse.json({ error: '核对成员失败，请稍后重试' }, { status: 503 })
    if (existing) return NextResponse.json({ error: '该账号已在团队中，请在成员列表调整角色或启用状态' }, { status: 409 })

    // 已在其它工作区使用的账号可以加入，但密码归本人：不生成、不返回任何设密链接，
    // 否则本工作区管理员凭链接就能登录成对方、进入别人的工作区。先查再写，查不出来就什么都不动。
    let sharedAccount = false
    if (alreadyRegistered) {
      const elsewhere = await usedByOtherWorkspace(admin, authUser.id, user!.tenantId!)
      if (elsewhere === null) return NextResponse.json({ error: '核对账号失败，请稍后重试' }, { status: 503 })
      sharedAccount = elsewhere
    }

    // 新账号由认证触发器建档；加入已有账号不覆盖其全局姓名。
    const { error: mErr } = await admin.from('membership').insert(
      { user_id: authUser.id, tenant_id: user!.tenantId!, role: wantRole, status: 'active' },
    )
    if (mErr) return NextResponse.json({ error: '账号已存在，但加入团队失败，请刷新列表；仍未加入时可改用链接方式重新添加' }, { status: 500 })
    invalidateSessionCache()

    await writeAudit({
      tenantId: user!.tenantId!, userId: user!.id,
      action: 'create', entityType: 'membership', entityId: authUser.id,
      after: { email, role: wantRole, password_method: sharedAccount ? '沿用本人原密码' : directPassword ? '管理员设置' : '本人设置' },
    }).catch(() => {})

    if (directPassword) return NextResponse.json({
      id: authUser.id, email, passwordSet: true, hint: '成员已添加，密码已设置，可直接登录，无需再次重设。',
    }, { headers: { 'Cache-Control': 'no-store' } })

    if (sharedAccount) return NextResponse.json({
      id: authUser.id, email, shared: true,
      hint: '该账号已在其它工作区使用，已加入本工作区；密码由本人保管，这里不能重设。',
    }, { headers: { 'Cache-Control': 'no-store' } })

    const { data: link, error: linkError } = await auth.auth.admin.generateLink({ type: 'recovery', email })
    const inviteLink = link?.properties?.hashed_token
      ? passwordInviteUrl(process.env.APP_BASE_URL || new URL(req.url).origin, link.properties.hashed_token)
      : null
    return NextResponse.json({
      id: authUser.id, email, inviteLink,
      hint: linkError || !inviteLink
        ? '成员已添加，但设置密码链接生成失败，请点击该成员的「生成设密链接」重试。'
        : '把这个一次性链接私下发给本人，无需先登录即可设置密码。过期后请重新生成。',
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    return NextResponse.json({ error: '添加未能完成，请先刷新成员列表核对结果，再重试' }, { status: 503 })
  }
}

export async function PATCH(req: Request) {
  const { user, deny } = await requireAdmin()
  if (deny) return NextResponse.json({ error: deny.error }, { status: deny.status })

  const { id, role, status } = (await req.json()) as {
    id?: string; role?: string; status?: string
  }
  if (!id) return NextResponse.json({ error: '缺少 id' }, { status: 400 })
  if (role !== undefined && !['admin', 'member'].includes(role)) return NextResponse.json({ error: '请选择管理员或运营人员' }, { status: 400 })
  if (status !== undefined && !['active', 'disabled'].includes(status)) return NextResponse.json({ error: '请选择启用或停用' }, { status: 400 })
  if (role === undefined && status === undefined) return NextResponse.json({ error: '没有需要修改的内容' }, { status: 400 })

  const admin = createSupabaseAdmin()
  const { data: m } = await admin.from('membership')
    .select('user_id, role').eq('id', id).eq('tenant_id', user!.tenantId!).maybeSingle()
  if (!m) return NextResponse.json({ error: '成员不存在' }, { status: 404 })

  // 不许把自己降级或停用 —— 那样系统里就没有管理员了
  if (m.user_id === user!.id && (role === 'member' || status === 'disabled')) {
    return NextResponse.json(
      { error: '不能降级或停用自己，请先让另一个人成为管理员' }, { status: 400 },
    )
  }
  if (m.role === 'admin' && (role === 'member' || status === 'disabled')) {
    const { count } = await admin.from('membership')
      .select('id', { count: 'exact', head: true })
      .eq('tenant_id', user!.tenantId!).eq('role', 'admin').eq('status', 'active')
    if ((count ?? 0) <= 1) {
      return NextResponse.json({ error: '至少要保留一个管理员' }, { status: 400 })
    }
  }

  const patch: Record<string, unknown> = {}
  if (role) patch.role = role
  if (status) patch.status = status
  const { error } = await admin.rpc('change_team_member', {
    p_tenant: user!.tenantId!, p_actor: user!.id, p_member: id,
    p_role: role ?? null, p_status: status ?? null,
  })
  if (error) return NextResponse.json({ error: '成员调整未完成，请刷新后重试；不能停用自己或移除最后一位管理员' }, { status: 409 })

  // 角色和状态是权限判断的依据，改完立刻让会话缓存失效，
  // 不能等 60 秒 —— 停用一个人却还能用一分钟，说不过去
  invalidateSessionCache()

  await writeAudit({
    tenantId: user!.tenantId!, userId: user!.id,
    action: 'update', entityType: 'membership', entityId: id, after: patch,
  }).catch(() => {})
  return NextResponse.json({ ok: true })
}

/**
 * 重新生成设密码链接，用于忘记密码。
 * 请求里传成员记录的 id（推荐）或账号邮箱；两种都先落到认证账号的 user_id 再判断，
 * 不看 app_user.email —— 那一列用户自己能改，改成别人的邮箱就能骗到别人账号的恢复链接。
 */
export async function PUT(req: Request) {
  const { user, deny } = await requireAdmin()
  if (deny) return NextResponse.json({ error: deny.error }, { status: deny.status })

  const body = await req.json().catch(() => null) as { id?: unknown; email?: unknown } | null
  const memberId = typeof body?.id === 'string' ? body.id.trim() : ''
  const wanted = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : ''
  if (!memberId && !wanted) return NextResponse.json({ error: '缺少账号' }, { status: 400 })

  try {
    const admin = createSupabaseAdmin()
    const auth = authAdmin()
    const tenantId = user!.tenantId!
    const outsider = () => NextResponse.json({ error: '只能为本团队的启用成员重设密码' }, { status: 403 })

    // 第一步：确定认证账号。邮箱只和认证服务里的邮箱比对。
    let userId = ''
    let authEmail = ''
    if (memberId) {
      const { data: row, error } = await admin.from('membership').select('user_id')
        .eq('tenant_id', tenantId).eq('id', memberId).eq('status', 'active').maybeSingle()
      if (error) return NextResponse.json({ error: '核对成员失败，请稍后重试' }, { status: 500 })
      if (!row) return outsider()
      userId = row.user_id
    } else {
      const lookup = await findAuthUserByEmail(auth, wanted)
      if (!lookup) return NextResponse.json({ error: '核对成员失败，请稍后重试' }, { status: 500 })
      if (!lookup.user) return outsider()
      userId = lookup.user.id
      authEmail = lookup.user.email ?? ''
      // 第二步：按 user_id 确认是本工作区的启用成员。
      const { data: row, error } = await admin.from('membership').select('id')
        .eq('tenant_id', tenantId).eq('user_id', userId).eq('status', 'active').maybeSingle()
      if (error) return NextResponse.json({ error: '核对成员失败，请稍后重试' }, { status: 500 })
      if (!row) return outsider()
    }

    // 第三步：账号还在其它工作区使用时，恢复链接等于别人工作区的钥匙，不能发。
    const elsewhere = await usedByOtherWorkspace(admin, userId, tenantId)
    if (elsewhere === null) return NextResponse.json({ error: '核对成员失败，请稍后重试' }, { status: 500 })
    if (elsewhere) return NextResponse.json({ error: '该账号还在其它工作区使用，密码由本人保管，这里不能重设' }, { status: 403 })

    if (!authEmail) {
      const { data: found, error } = await auth.auth.admin.getUserById(userId)
      authEmail = found?.user?.email ?? ''
      if (error || !authEmail) return NextResponse.json({ error: '生成链接失败，请稍后重试' }, { status: 400 })
    }
    const { data, error } = await auth.auth.admin.generateLink({ type: 'recovery', email: authEmail })
    if (error || !data?.properties?.hashed_token) {
      return NextResponse.json({ error: '生成链接失败，请稍后重试' }, { status: 400 })
    }
    return NextResponse.json({
      inviteLink: passwordInviteUrl(process.env.APP_BASE_URL || new URL(req.url).origin, data.properties.hashed_token),
    }, { headers: { 'Cache-Control': 'no-store' } })
  } catch {
    // 本机数据库模式的认证实现用抛错表示拒绝；不透传原始错误。
    return NextResponse.json({ error: '生成链接失败，请稍后重试' }, { status: 400 })
  }
}
