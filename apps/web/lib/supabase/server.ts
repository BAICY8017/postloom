// ============================================================
// 服务端 Supabase 客户端
// ============================================================
import { createServerClient } from '@supabase/ssr'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { cookies } from 'next/headers'
import { PostgrestClient } from '@supabase/postgrest-js'
import { usesLocalDatabase } from '../local-database'
import { LOCAL_SESSION_COOKIE, readLocalSession, localAuthAdmin } from '../local-auth'

/** 带用户会话的客户端，RLS 生效 */
export async function createSupabaseServer() {
  const store = await cookies()
  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => store.getAll(),
        setAll: (list) => {
          try {
            list.forEach(({ name, value, options }) => store.set(name, value, options))
          } catch {
            // Server Component 中无法写 cookie，由 middleware 负责刷新
          }
        },
      },
    },
  )
}

/**
 * 管理客户端：绕过 RLS。
 * 只能用于后台任务，或已在应用层完成权限校验的代理接口。
 */
let _admin: SupabaseClient | null = null
export function createSupabaseAdmin(): SupabaseClient {
  if (_admin) return _admin
  if (usesLocalDatabase()) {
    const url=process.env.LOCAL_DATABASE_REST_URL,token=process.env.LOCAL_DATABASE_REST_TOKEN,tenant=process.env.LOCAL_TENANT_ID
    if(!url||!token||!tenant)throw new Error('本地数据库接口配置不完整')
    const client=new PostgrestClient(url,{headers:{Authorization:`Bearer ${token}`}})
    // 兼容现有查询调用形态，传输只访问本机 PostgREST；认证交给本地实现。
    _admin=Object.assign(client,{auth:{admin:localAuthAdmin(tenant)}}) as unknown as SupabaseClient
    return _admin
  }
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) throw new Error('缺少 SUPABASE_SERVICE_ROLE_KEY')
  _admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
    auth: { persistSession: false },
  })
  return _admin
}

export interface CurrentUser {
  id: string
  email: string
  tenantId: string | null
  role: string | null
  tenant: { id: string; name: string; slug: string; brand_config: Record<string, string> } | null
}

/**
 * 会话缓存。
 *
 * 数据库和应用通常不在同一机房，一次往返就是几十毫秒，而原来每个请求都要付两次：
 * auth.getUser 验会话 + membership 连表，实测占一个空接口基线耗时的四成。
 * 这两次的结果在几十秒内不会变，缓存掉就是纯赚。
 *
 * 用 access token 本身作键：换人登录、重新登录都会换 token，
 * 自然失效；token 本身也就一小时有效期，60 秒的窗口足够安全。
 * 角色变更最多晚 60 秒生效 —— 这个延迟对小团队完全可接受，
 * 换来的是每个页面快三分之一。
 */
// 5 分钟。登录态很少变，改角色和改品牌时会显式失效（invalidateSessionCache），
// 不靠过期兜底。60 秒那版等于每分钟给每个用户多一次跨区往返
const SESSION_TTL = 5 * 60_000
const sessionCache = new Map<string, { at: number; user: CurrentUser | null }>()

/** 改角色、停用成员后调用，避免等 60 秒 */
export function invalidateSessionCache() {
  sessionCache.clear()
}

/** 取当前登录用户；未登录返回 null */
export async function getCurrentUser(): Promise<CurrentUser | null> {
  if(usesLocalDatabase()){
    const user=await readLocalSession((await cookies()).get(LOCAL_SESSION_COOKIE)?.value)
    return user?{id:user.id,email:user.email,tenantId:user.tenant_id,role:user.role,tenant:user.tenant}:null
  }
  const sb = await createSupabaseServer()

  // 先看 cookie 里的 token，命中缓存就一次网络都不用发
  const { data: { session } } = await sb.auth.getSession()
  const token = session?.access_token
  if (token) {
    const hit = sessionCache.get(token)
    if (hit && Date.now() - hit.at < SESSION_TTL) return hit.user
  }

  // getSession 只解 cookie 不验签，必须再让服务端验一次才能信
  const { data: { user } } = await sb.auth.getUser()
  if (!user) {
    if (token) sessionCache.set(token, { at: Date.now(), user: null })
    return null
  }

  const { data } = await createSupabaseAdmin()
    .from('membership')
    .select('tenant_id, role, tenant:tenant_id(id, name, slug, brand_config)')
    .eq('user_id', user.id)
    .eq('status', 'active')
    .limit(1)
    .maybeSingle()

  const out: CurrentUser = {
    id: user.id,
    email: user.email ?? '',
    tenantId: (data?.tenant_id as string) ?? null,
    role: (data?.role as string) ?? null,
    tenant: (data?.tenant as unknown) as CurrentUser['tenant'],
  }
  if (token) {
    sessionCache.set(token, { at: Date.now(), user: out })
    // 别让缓存无限长 —— 单进程、两三个用户，这个上限绰绰有余
    if (sessionCache.size > 64) {
      for (const [k, v] of sessionCache) {
        if (Date.now() - v.at > SESSION_TTL) sessionCache.delete(k)
      }
    }
  }
  return out
}

/**
 * 管理员校验。
 *
 * 系统配置里存的是 R2、AI、以及后续各平台发布用的密钥 ——
 * 拿到就等于拿到全部对外身份。中间件只挡未登录，
 * 这一层挡的是「登录了但不该看」。
 *
 * 返回 null 表示通过；否则返回该直接下发的响应。
 */
export async function requireAdmin() {
  const user = await getCurrentUser()
  if (!user?.tenantId) {
    return { user: null, deny: { error: '未登录', status: 401 } as const }
  }
  if (user.role !== 'admin') {
    return {
      user,
      deny: { error: '只有管理员可以管理这项关键配置', status: 403 } as const,
    }
  }
  return { user, deny: null }
}

/** 记一笔审计。密钥类改动只记「改了哪个字段」，绝不记值 */
export async function writeAudit(a: {
  tenantId: string
  userId: string | null
  action: string
  entityType: string
  entityId?: string | null
  after?: Record<string, unknown>
}) {
  await createSupabaseAdmin().from('audit_log').insert({
    tenant_id: a.tenantId, user_id: a.userId,
    action: a.action, entity_type: a.entityType,
    entity_id: a.entityId ?? null, after: a.after ?? null,
  })
}

