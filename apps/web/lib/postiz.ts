import { getSettings } from './settings'
import { cached } from './cache'

export interface PostizIntegration {
  id: string
  name: string
  identifier: string
  picture?: string
  disabled: boolean
  profile?: string
}

export interface PostizMedia {
  id: string
  path: string
  name?: string
}

export interface PostizPostResult {
  postId: string
  integration: string
}

export interface PostizListedPost {
  id: string
  state?: string
  content?: string
  publishDate?: string
  releaseURL?: string
  error?: unknown
  integration?: {
    id?: string
    providerIdentifier?: string
    name?: string
  }
}

export interface PostizNotification { content?: string; link?: string | null; createdAt?: string }

export async function listPostizNotifications(tenantId: string): Promise<PostizNotification[]> {
  // 仅使用同租户 API Key 对应的通知；不打开另一套数据库凭证或扩大 Postiz 暴露面。
  return cached(`postiz-notifications:${tenantId}`, async () => {
    const result = await request<{ notifications?: PostizNotification[] }>(tenantId, 'notifications?page=0', {}, 10_000)
    return Array.isArray(result.notifications) ? result.notifications : []
  }, 10_000)
}

export class PostizError extends Error {
  constructor(message: string, public status = 502) {
    super(message)
  }
}

function safeMessage(value: unknown): string {
  if (!value || typeof value !== 'object') return ''
  const body = value as Record<string, unknown>
  const message = body.message ?? body.error ?? body.detail ?? body.msg
  if (typeof message === 'string') return message.slice(0, 300)
  if (Array.isArray(message)) {
    return message.filter((part): part is string => typeof part === 'string').join('；').slice(0, 300)
  }
  return ''
}

async function config(tenantId: string) {
  const values = await getSettings(tenantId, ['postiz_api_url', 'postiz_api_key'])
  const apiKey = values.postiz_api_key?.trim()
  if (!apiKey) throw new PostizError('Postiz API Key 尚未配置，请到「系统配置 → Postiz」填写', 503)

  // Postiz 的 5000 端口是前端入口；Public API 由同一入口的 /api 转发到后端。
  // 少这一层会被 307 到登录页，最终表现成“没有匹配频道”。
  const rawUrl = values.postiz_api_url?.trim()
  if (!rawUrl) throw new PostizError('Postiz API 地址尚未配置，请到「系统配置 → Postiz」填写', 503)
  let base: URL
  try { base = new URL(rawUrl.endsWith('/') ? rawUrl : `${rawUrl}/`) }
  catch { throw new PostizError('Postiz API 地址格式不正确', 503) }
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new PostizError('请填写 HTTP 或 HTTPS 的 Postiz Public API 地址', 503)
  }
  return { base, apiKey }
}

async function request<T>(
  tenantId: string,
  path: string,
  init: RequestInit = {},
  timeoutMs = 60_000,
): Promise<T> {
  const { base, apiKey } = await config(tenantId)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(new URL(path.replace(/^\//, ''), base), {
      ...init,
      headers: {
        Authorization: apiKey,
        ...(init.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
        ...init.headers,
      },
      redirect: 'error',
      cache: 'no-store',
      signal: controller.signal,
    })
    const body = await response.json().catch(() => null) as unknown
    if (!response.ok) {
      const message = safeMessage(body).split(apiKey).join('[已隐藏]')
      throw new PostizError(message || `Postiz 返回 ${response.status}`, response.status)
    }
    return body as T
  } catch (error) {
    if (error instanceof PostizError) throw error
    if (controller.signal.aborted) throw new PostizError('Postiz 请求超时，请稍后重试', 504)
    throw new PostizError('Postiz 暂时无法连接，请检查服务状态', 503)
  } finally {
    clearTimeout(timer)
  }
}

export async function listPostizIntegrations(tenantId: string, includeDisabled = false): Promise<PostizIntegration[]> {
  const rows = await request<PostizIntegration[]>(tenantId, 'integrations')
  if (!Array.isArray(rows)) throw new PostizError('Postiz 返回的频道列表格式不正确，请核对 Public API 地址', 502)
  return rows.filter((row) => includeDisabled || !row.disabled)
}

export async function uploadPostizFromUrl(tenantId: string, url: string): Promise<PostizMedia> {
  return request<PostizMedia>(tenantId, 'upload-from-url', {
    method: 'POST',
    body: JSON.stringify({ url }),
  }, 120_000)
}

export async function createPostizPost(
  tenantId: string,
  body: Record<string, unknown>,
): Promise<PostizPostResult[]> {
  const result = await request<PostizPostResult[]>(tenantId, 'posts', {
    method: 'POST', body: JSON.stringify(body),
  }, 120_000)
  return Array.isArray(result) ? result : []
}

export async function listPostizPosts(
  tenantId: string,
  startDate: string,
  endDate: string,
): Promise<PostizListedPost[]> {
  const query = new URLSearchParams({ startDate, endDate })
  const result = await request<{ posts?: PostizListedPost[] } | PostizListedPost[]>(tenantId, `posts?${query}`)
  if (Array.isArray(result)) return result
  if (result && Array.isArray(result.posts)) return result.posts
  throw new PostizError('发布服务返回的列表格式异常，保留上次记录', 502)
}

/** 统计接口只读；账号编号和帖子编号必须先在业务层按租户解析。 */
export async function readPostizAnalytics(tenantId: string, id: string, days: number, scope: 'account' | 'post'): Promise<unknown[]> {
  const result = await request<unknown>(tenantId,
    `analytics/${scope === 'post' ? 'post/' : ''}${encodeURIComponent(id)}?date=${days}`, {}, 25_000)
  if (!Array.isArray(result)) throw new PostizError('平台返回的数据格式暂不支持', 502)
  return result
}

export function normalizePostizHandle(value: string | null | undefined): string {
  return (value ?? '').trim().replace(/^@/, '').toLocaleLowerCase()
}

export function matchPostizIntegration(
  integrations: PostizIntegration[],
  platform: string,
  handle: string | null | undefined,
): PostizIntegration | null {
  const candidates = integrations.filter((row) => row.identifier === platform && !row.disabled)
  const wanted = normalizePostizHandle(handle)
  if (wanted) {
    const exact = candidates.find((row) => normalizePostizHandle(row.profile) === wanted)
    if (exact) return exact
  }
  return candidates.length === 1 ? candidates[0] : null
}
