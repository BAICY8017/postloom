import { createHash, randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { compare } from 'bcryptjs'
import { localDatabase } from './local-database'
import { passwordIssues } from './password-policy'

const derive = promisify(scrypt)
export const LOCAL_SESSION_COOKIE = 'workbench_session'
export const digestToken = (token: string) => createHash('sha256').update(token).digest('hex')
const freshToken = () => randomBytes(32).toString('base64url')

export async function hashLocalPassword(password: string) {
  if (passwordIssues(password).length) throw new Error('密码不符合要求')
  const salt = randomBytes(16).toString('hex')
  const key = await derive(password, salt, 64) as Buffer
  return `scrypt:${salt}:${key.toString('hex')}`
}
export async function verifyLocalPassword(password: string, hash: string) {
  if (typeof password !== 'string' || password.length > 128) return false
  if (/^\$2[aby]\$/.test(hash)) return compare(password, hash)
  const parts = hash.split(':')
  if (parts.length !== 3 || parts[0] !== 'scrypt' || !/^[a-f0-9]{32}$/.test(parts[1]) || !/^[a-f0-9]{128}$/.test(parts[2])) return false
  const key = await derive(password, parts[1], 64) as Buffer
  return timingSafeEqual(key, Buffer.from(parts[2], 'hex'))
}

export async function readLocalSession(token: string | undefined) {
  if (!token || !/^[\w-]{43}$/.test(token)) return null
  const result = await localDatabase().query(`SELECT u.id,u.email,m.tenant_id,m.role,
    json_build_object('id',t.id,'name',t.name,'slug',t.slug,'brand_config',t.brand_config) AS tenant
    FROM local_auth.session s JOIN auth.users u ON u.id=s.user_id
    JOIN public.membership m ON m.user_id=s.user_id AND m.tenant_id=s.tenant_id
    JOIN public.app_user a ON a.id=u.id JOIN public.tenant t ON t.id=s.tenant_id
    WHERE s.token_hash=$1 AND s.expires_at>now() AND m.status='active' AND a.status='active' AND t.status='active'
    AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<now()) AND NOT u.is_sso_user
    AND NOT EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=u.id AND f.status='verified')`, [digestToken(token)])
  return result.rows[0] ?? null
}

export async function consumeLocalRate(rateKey:string,budget:number) {
  const db = localDatabase()
  const limit = await db.query(`INSERT INTO local_auth.login_attempt(key_hash,attempts,expires_at)
    VALUES($1,1,now()+interval '15 minutes') ON CONFLICT(key_hash) DO UPDATE SET
    attempts=CASE WHEN local_auth.login_attempt.expires_at<now() THEN 1 ELSE local_auth.login_attempt.attempts+1 END,
    expires_at=CASE WHEN local_auth.login_attempt.expires_at<now() THEN now()+interval '15 minutes' ELSE local_auth.login_attempt.expires_at END RETURNING attempts`, [digestToken(rateKey)])
  if (limit.rows[0].attempts > budget) throw new Error('请求过于频繁，请稍后重试')
}
/**
 * 登录限速分两层：
 * - 「邮箱+来源」15 分钟 10 次：挡单一来源猜密码。只按邮箱计数的话，任何知道邮箱的人
 *   每 15 分钟发 10 次错误请求就能一直锁住账号，本人也登不进去；带上来源后，别处的失败不影响本人。
 * - 纯邮箱 15 分钟 50 次：来源可以换（多台机器、代理池），留一个更宽的总量上限防分布式爆破。
 * 登录成功后清掉「邮箱+来源」这一层：本人输错几次再输对，不该继续被自己之前的失败拖着；
 * 总量那层不清，否则攻击者的分布式尝试会被本人的每次登录重置。
 */
const LOGIN_SOURCE_BUDGET = 10
const LOGIN_ACCOUNT_BUDGET = 50
export async function loginLocal(email: string, password: string, source: string) {
  const db = localDatabase()
  const account = email.trim().toLowerCase()
  const sourceKey = `login:${account}|${source}`
  await consumeLocalRate(sourceKey, LOGIN_SOURCE_BUDGET)
  await consumeLocalRate(`login-account:${account}`, LOGIN_ACCOUNT_BUDGET)
  // 登录前没有租户会话，只按部署的品牌入口解析成员，不接受客户端指定租户。
  const client = await db.connect()
  try {
  await client.query('BEGIN')
  const result = await client.query(`SELECT u.id,u.encrypted_password,m.tenant_id FROM auth.users u
    JOIN public.app_user a ON a.id=u.id JOIN public.membership m ON m.user_id=u.id
    JOIN public.tenant t ON t.id=m.tenant_id
    WHERE lower(u.email)=$1 AND a.status='active' AND m.status='active' AND t.status='active' AND t.slug=$2
    AND u.deleted_at IS NULL AND (u.banned_until IS NULL OR u.banned_until<now()) AND NOT u.is_sso_user
    AND NOT EXISTS(SELECT 1 FROM auth.mfa_factors f WHERE f.user_id=u.id AND f.status='verified') FOR UPDATE OF u,m`,
    [account, process.env.DEFAULT_TENANT_SLUG||'workspace'])
  const user = result.rows.length === 1 ? result.rows[0] : null
  // 未找到账号也执行密码派生，不直接跳过认证计算。
  const hash = user?.encrypted_password || `scrypt:${'0'.repeat(32)}:${'0'.repeat(128)}`
  const valid = await verifyLocalPassword(password, hash)
  if (!valid || !user) throw new Error('账号或密码不正确')
  const token = freshToken()
  await client.query(`INSERT INTO local_auth.session(token_hash,user_id,tenant_id,expires_at)
    VALUES($1,$2,$3,now()+interval '7 days')`, [digestToken(token), user.id, user.tenant_id])
  await client.query('COMMIT')
  // 清计数失败不影响这次登录，最多是窗口到期前少几次重试机会。
  await db.query('DELETE FROM local_auth.login_attempt WHERE key_hash=$1', [digestToken(sourceKey)]).catch(() => {})
  return token
  } catch (error) { await client.query('ROLLBACK'); throw error }
  finally { client.release() }
}

export async function logoutLocal(token: string | undefined) {
  if (token) await localDatabase().query('DELETE FROM local_auth.session WHERE token_hash=$1', [digestToken(token)])
}

export async function setLocalPassword(userId: string, tenantId: string, password: string) {
  const hash = await hashLocalPassword(password)
  const client = await localDatabase().connect()
  try {
    await client.query('BEGIN')
    const member = await client.query(`SELECT user_id FROM public.membership WHERE tenant_id=$1 AND user_id=$2 AND status='active' FOR UPDATE`, [tenantId, userId])
    if (!member.rowCount) throw new Error('成员不可用')
    await client.query('UPDATE auth.users SET encrypted_password=$1,updated_at=now() WHERE id=$2', [hash,userId])
    await client.query('DELETE FROM local_auth.session WHERE user_id=$1', [userId])
    await client.query('DELETE FROM local_auth.recovery WHERE user_id=$1', [userId])
    await client.query('COMMIT')
  } catch { await client.query('ROLLBACK'); throw new Error('密码设置未完成') }
  finally { client.release() }
}

export function localAuthAdmin(tenantId: string) {
  return {
    async listUsers({ page = 1, perPage = 200 }: { page?: number; perPage?: number }) {
      const result = await localDatabase().query('SELECT id,email FROM auth.users ORDER BY id LIMIT $1 OFFSET $2', [Math.min(perPage,200),(Math.max(1,page)-1)*Math.min(perPage,200)])
      return { data: { users: result.rows as Array<{id:string;email:string}> }, error: null }
    },
    async createUser(input: {email:string;password?:string;user_metadata?:{name?:string};email_confirm?:boolean}) {
      const hash = input.password ? await hashLocalPassword(input.password) : ''
      const result = await localDatabase().query(`INSERT INTO auth.users(id,email,encrypted_password,raw_user_meta_data,email_confirmed_at,created_at,updated_at,aud,role)
        VALUES(gen_random_uuid(),$1,$2,$3,now(),now(),now(),'authenticated','authenticated') RETURNING id,email`, [input.email.toLowerCase(),hash,JSON.stringify(input.user_metadata || {})])
      return { data: { user: result.rows[0] as {id:string;email:string} }, error: null }
    },
    async getUserById(id:string) {
      const result = await localDatabase().query('SELECT id,email FROM auth.users WHERE id=$1 AND deleted_at IS NULL', [id])
      return { data: { user: (result.rows[0] ?? null) as {id:string;email:string}|null }, error: null }
    },
    async updateUserById(id:string,input:{password:string}) {
      // 管理员代设密码：账号还在其它工作区有成员记录时拒绝。密码是全局的，改了就能登录进别人的工作区。
      // 路由层已经查过一遍，这里再守一道，免得以后有新入口绕过。本人改密走 setLocalPassword，不受此限。
      const other = await localDatabase().query('SELECT 1 FROM public.membership WHERE user_id=$1 AND tenant_id<>$2 LIMIT 1', [id,tenantId])
      if (other.rowCount) throw new Error('账号还在其它工作区使用')
      await setLocalPassword(id,tenantId,input.password)
      return { data: {}, error: null }
    },
    // 和云端路由同一条规则：账号还属于其它工作区（NOT EXISTS 那一行）就不发设密链接。
    async generateLink(input:{type:string;email:string}) {
      if(input.type!=='recovery')throw new Error('不支持的设密操作')
      const db=localDatabase(),token=freshToken()
      const client=await db.connect()
      try {
        await client.query('BEGIN')
        const result=await client.query(`SELECT u.id FROM auth.users u JOIN public.membership m ON m.user_id=u.id
          WHERE lower(u.email)=$1 AND m.tenant_id=$2 AND m.status='active'
          AND NOT EXISTS(SELECT 1 FROM public.membership o WHERE o.user_id=u.id AND o.tenant_id<>$2) FOR UPDATE OF u,m`,[input.email.toLowerCase(),tenantId])
        if(result.rows.length!==1)throw new Error('成员不可用')
        await client.query('DELETE FROM local_auth.recovery WHERE tenant_id=$1 AND user_id=$2',[tenantId,result.rows[0].id])
        await client.query(`INSERT INTO local_auth.recovery(token_hash,user_id,tenant_id,purpose,expires_at) VALUES($1,$2,$3,'link',now()+interval '1 hour')`,[digestToken(token),result.rows[0].id,tenantId])
        await client.query('COMMIT')
        return {data:{properties:{hashed_token:token}},error:null}
      } catch {await client.query('ROLLBACK');throw new Error('生成设密链接失败')}
      finally {client.release()}
    },
  }
}

export async function exchangeLocalRecovery(token:string) {
  if(!/^[\w-]{43}$/.test(token))throw new Error('链接无效')
  const client=await localDatabase().connect()
  try {
    await client.query('BEGIN')
    const result=await client.query(`DELETE FROM local_auth.recovery WHERE token_hash=$1 AND purpose='link' AND expires_at>now() RETURNING user_id,tenant_id`,[digestToken(token)])
    if(result.rows.length!==1)throw new Error('链接无效')
    const row=result.rows[0]
    const user=await client.query(`SELECT u.email FROM auth.users u JOIN public.membership m ON m.user_id=u.id WHERE u.id=$1 AND m.tenant_id=$2 AND m.status='active'`,[row.user_id,row.tenant_id])
    if(user.rows.length!==1)throw new Error('成员不可用')
    const proof=freshToken()
    await client.query(`INSERT INTO local_auth.recovery(token_hash,user_id,tenant_id,purpose,expires_at) VALUES($1,$2,$3,'proof',now()+interval '15 minutes')`,[digestToken(proof),row.user_id,row.tenant_id])
    await client.query('COMMIT')
    return {proof,user:{id:row.user_id,email:user.rows[0].email}}
  } catch {await client.query('ROLLBACK');throw new Error('链接无效或已使用')}
  finally {client.release()}
}

export async function finishLocalRecovery(proof:string,password:string) {
  if(!/^[\w-]{43}$/.test(proof))throw new Error('设密凭据无效')
  const client=await localDatabase().connect()
  try {
    await client.query('BEGIN')
    const result=await client.query(`SELECT r.user_id,r.tenant_id FROM local_auth.recovery r JOIN public.membership m ON m.user_id=r.user_id AND m.tenant_id=r.tenant_id
      WHERE r.token_hash=$1 AND r.purpose='proof' AND r.expires_at>now() AND m.status='active' FOR UPDATE OF r,m`,[digestToken(proof)])
    if(result.rows.length!==1)throw new Error('设密凭据无效')
    const row=result.rows[0]
    const hash=await hashLocalPassword(password)
    await client.query('UPDATE auth.users SET encrypted_password=$1,updated_at=now() WHERE id=$2',[hash,row.user_id])
    await client.query('DELETE FROM local_auth.session WHERE user_id=$1',[row.user_id])
    await client.query('DELETE FROM local_auth.recovery WHERE user_id=$1',[row.user_id])
    await client.query('COMMIT')
  } catch {await client.query('ROLLBACK');throw new Error('设置密码失败，请重新生成链接')}
  finally {client.release()}
}
