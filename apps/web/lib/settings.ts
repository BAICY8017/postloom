// ============================================================
// 配置读写服务
//
// 所有配置从数据库读，密钥字段自动解密。
// 带进程内缓存：应用和数据库跨机房时一次往返要几十毫秒，
// 配置几乎不变，每次读库是纯浪费。
// ============================================================
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { encryptSecret, decryptSecret } from './crypto'
import { usesLocalDatabase } from './local-database'
import { createSupabaseAdmin } from './supabase/server'

export type SettingCategory =
  | 'storage' | 'ai' | 'platform' | 'render' | 'notify' | 'general'

export interface SettingRow {
  id: string
  category: SettingCategory
  key: string
  label: string
  description: string | null
  value_type: 'string' | 'number' | 'boolean' | 'select' | 'textarea'
  options: string[] | null
  value: string | null
  value_enc: string | null
  is_secret: boolean
  required: boolean
  needs_restart: boolean
  sort_order: number
  updated_at: string
}

/** 给前端的安全形态：密钥只回传「是否已配置」，不回传值 */
export interface SettingView extends Omit<SettingRow, 'value_enc'> {
  has_value: boolean
}

let _admin: SupabaseClient | null = null
function admin(): SupabaseClient {
  if (_admin) return _admin
  if(usesLocalDatabase())return _admin=createSupabaseAdmin()
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!url || !key) throw new Error('缺少 SUPABASE_SERVICE_ROLE_KEY，无法读取配置')
  _admin = createClient(url, key, { auth: { persistSession: false } })
  return _admin
}

// ---------- 缓存 ----------
const TTL_MS = 60_000
let cache: { at: number; tenantId: string; map: Map<string, string> } | null = null

export function invalidateSettingsCache() {
  cache = null
}

async function loadAll(tenantId: string): Promise<Map<string, string>> {
  if (cache && cache.tenantId === tenantId && Date.now() - cache.at < TTL_MS) {
    return cache.map
  }
  const { data, error } = await admin()
    .from('app_setting')
    .select('key,value,value_enc,is_secret')
    .eq('tenant_id', tenantId)
  if (error) throw new Error(`读取配置失败：${error.message}`)

  const map = new Map<string, string>()
  for (const r of data ?? []) {
    if (r.is_secret) {
      if (r.value_enc) {
        try {
          map.set(r.key, decryptSecret(r.value_enc))
        } catch {
          // 解密失败通常意味着 CREDENTIAL_ENCRYPTION_KEY 被换过。
          // 不抛出，避免单个坏值导致整个应用起不来，改为跳过并留待告警。
          console.error(`[settings] 解密失败，已跳过：${r.key}`)
        }
      }
    } else if (r.value !== null) {
      map.set(r.key, r.value)
    }
  }
  cache = { at: Date.now(), tenantId, map }
  return map
}

/** 取单项配置（含密钥，已解密）。仅可在服务端调用。 */
export async function getSetting(
  tenantId: string, key: string, fallback?: string,
): Promise<string | undefined> {
  const map = await loadAll(tenantId)
  return map.get(key) ?? fallback
}

export async function getSettings(
  tenantId: string, keys: string[],
): Promise<Record<string, string | undefined>> {
  const map = await loadAll(tenantId)
  return Object.fromEntries(keys.map((k) => [k, map.get(k)]))
}

/** 后台管理页用：列出全部配置项，密钥不回传值 */
export async function listSettings(tenantId: string): Promise<SettingView[]> {
  const { data, error } = await admin()
    .from('app_setting')
    .select('*')
    .eq('tenant_id', tenantId)
    .order('category')
    .order('sort_order')
  if (error) throw new Error(`读取配置失败：${error.message}`)

  return (data as SettingRow[]).filter(row => !row.key.startsWith('video_preference:')).map(({ value_enc, ...rest }) => ({
    ...rest,
    // 密钥只告诉前端「配没配」，永不回传密文或明文
    value: rest.is_secret ? null : rest.value,
    has_value: rest.is_secret ? Boolean(value_enc) : Boolean(rest.value),
  }))
}

/** 写入配置。密钥自动加密；传空字符串表示清空。 */
export async function updateSettings(
  tenantId: string,
  userId: string | null,
  updates: Record<string, string>,
): Promise<{ updated: string[]; needsRestart: string[] }> {
  const { data: defs, error: e1 } = await admin()
    .from('app_setting')
    .select('key,is_secret,needs_restart,value_type,options')
    .eq('tenant_id', tenantId)
    .in('key', Object.keys(updates))
  if (e1) throw new Error(`读取配置定义失败：${e1.message}`)

  const updated: string[] = []
  const needsRestart: string[] = []

  for (const def of defs ?? []) {
    if (def.value_type === 'select' && updates[def.key] && !def.options?.includes(updates[def.key])) {
      throw new Error('请选择列表中的配置项')
    }
  }

  for (const def of defs ?? []) {
    if (def.key.startsWith('video_preference:')) continue
    const raw = updates[def.key]
    if (raw === undefined) continue

    // 密钥字段留空 = 不改动（前端本来就拿不到原值，空值不应覆盖）
    if (def.is_secret && raw === '') continue

    if (def.value_type === 'number' && raw !== '' && Number.isNaN(Number(raw))) {
      throw new Error(`${def.key} 需要数字，收到「${raw}」`)
    }

    const patch = def.is_secret
      ? { value_enc: raw ? encryptSecret(raw) : null, value: null }
      : { value: raw === '' ? null : raw, value_enc: null }

    const { error } = await admin()
      .from('app_setting')
      .update({ ...patch, updated_by: userId })
      .eq('tenant_id', tenantId)
      .eq('key', def.key)
    if (error) throw new Error(`写入 ${def.key} 失败：${error.message}`)

    updated.push(def.key)
    if (def.needs_restart) needsRestart.push(def.key)
  }

  invalidateSettingsCache()
  return { updated, needsRestart }
}

/** 当前唯一租户。多租户启用后改为从会话读取。 */
export async function getDefaultTenantId(): Promise<string> {
  let query=admin().from('tenant').select('id').eq('slug',process.env.DEFAULT_TENANT_SLUG||'workspace')
  if(usesLocalDatabase()){
    const tenant=process.env.LOCAL_TENANT_ID
    if(!tenant)throw new Error('本地品牌配置缺失')
    query=query.eq('id',tenant)
  }
  const { data, error } = await query.single()
  if (error) throw new Error(`读取租户失败：${error.message}`)
  return data.id as string
}
