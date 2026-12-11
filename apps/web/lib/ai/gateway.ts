// ============================================================
// AI 调用层 —— OpenAI 兼容接口
//
// 走通用的 /chat/completions 协议，地址、密钥、模型名全部在
// 后台「系统配置 → AI 模型」里填，换供应商不用改代码：
//   通义百炼  https://dashscope.aliyuncs.com/compatible-mode/v1
//   OpenRouter https://openrouter.ai/api/v1
//   自建中转   https://你的域名/v1
//
// 两个兼容性上的坑，这里都做了处理：
//
//  ① 结构化输出各家支持程度不一。按 json_schema → json_object
//     → 纯提示词 三级降级，探到哪级就把结果记下来，
//     同一个端点不会每次都白试一遍。
//  ② 有些供应商要额外的私有参数（比如通义关思考链要
//     enable_thinking:false）。留了 ai_extra_body 这个配置项，
//     填一段 JSON 就会原样并进请求体，不用改代码。
// ============================================================
import OpenAI from 'openai'
import { getSettings } from '../settings'
import { decryptSecret } from '../crypto'
import { createSupabaseAdmin } from '../supabase/server'

export type Purpose = 'vision' | 'copy_draft' | 'copy_caption' | 'translate' | 'topic_suggest'

export interface ImagePart {
  type: 'image'
  mediaType: 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif'
  base64: string
}
export interface TextPart {
  type: 'text'
  text: string
}
export type ContentPart = TextPart | ImagePart

export interface CallOptions {
  tenantId: string
  purpose: Purpose
  system: string
  content: ContentPart[]
  /** 记账用：image_tag / copy_generate / ... */
  scope: string
  maxTokens?: number
  /** 传入则要求结构化输出；端点不支持时自动降级 */
  jsonSchema?: Record<string, unknown>
  temperature?: number
  userId?: string | null
}

export class AINotConfiguredError extends Error {
  constructor(what = 'API 地址和密钥') {
    super(`尚未配置 ${what}。请到「系统配置 → AI 模型」填写。`)
    this.name = 'AINotConfiguredError'
  }
}

type JsonMode = 'json_schema' | 'json_object' | 'prompt'
const LADDER: JsonMode[] = ['json_schema', 'json_object', 'prompt']

// 端点实际支持到哪一级，探到就记住，避免每次调用都从头试
const supported = new Map<string, JsonMode>()

/**
 * 解析这次调用该用哪个模型。
 *
 * 按用途分开配：打标要能读图、起草要长文能力、正文要语感、
 * 转译要跨语言 —— 对模型的要求和成本都不同。
 * profile 里三项都可留空，留空就回落到全局那套，
 * 所以现阶段一把 key 走天下也成立。
 */
async function resolve(tenantId: string, purpose: Purpose) {
  const [s, { data: profile }] = await Promise.all([
    getSettings(tenantId, [
      'ai_base_url', 'ai_api_key', 'ai_json_mode', 'ai_extra_body',
      'model_vision', 'model_copy',
    ]),
    createSupabaseAdmin().from('ai_profile')
      .select('base_url, api_key_enc, model, temperature, max_tokens, enabled')
      .eq('tenant_id', tenantId).eq('purpose', purpose).maybeSingle(),
  ])

  const usable = profile?.enabled !== false ? profile : null
  const baseURL = (usable?.base_url as string)?.trim() || s.ai_base_url?.trim()
  const apiKey = (usable?.api_key_enc
    ? decryptSecret(usable.api_key_enc as string)
    : s.ai_api_key)?.trim()
  if (!baseURL) throw new AINotConfiguredError('API 地址')
  if (!apiKey) throw new AINotConfiguredError('API 密钥')

  // 用途没配模型就回落到全局：视觉类用 model_vision，其余用 model_copy
  const model = (usable?.model as string)?.trim()
    || (purpose === 'vision' ? s.model_vision : s.model_copy)?.trim()
  if (!model) throw new AINotConfiguredError(purpose === 'vision' ? '视觉模型名' : '文案模型名')

  let extra: Record<string, unknown> = {}
  if (s.ai_extra_body?.trim()) {
    try {
      extra = JSON.parse(s.ai_extra_body) as Record<string, unknown>
    } catch {
      throw new Error('「附加请求参数」不是合法 JSON，请检查后台配置')
    }
  }

  return {
    client: new OpenAI({ baseURL, apiKey, maxRetries: 2, timeout: 180_000 }),
    model,
    baseURL,
    extra,
    profileTemp: usable?.temperature != null ? Number(usable.temperature) : undefined,
    profileMaxTokens: usable?.max_tokens ? Number(usable.max_tokens) : undefined,
    // 后台可以强制指定一级，留空或 auto 就自动探测
    forced: (s.ai_json_mode?.trim() || 'auto') as JsonMode | 'auto',
  }
}

/**
 * 把 JSON Schema 改造成 OpenAI strict 模式能接受的形式。
 * strict 要求：每个 object 都要 additionalProperties:false，
 * 且所有属性都必须列在 required 里 —— 于是把原本可选的字段
 * 改成「可为 null」的联合类型，语义不变但满足校验。
 *
 * 必须连数组的 items 一起递归：漏掉嵌套在数组里的对象，
 * 服务端会以 400 拒掉整个请求（踩过一次）。
 */
function strictify(schema: unknown): unknown {
  if (schema === null || typeof schema !== 'object' || Array.isArray(schema)) return schema
  const s = { ...(schema as Record<string, unknown>) }

  if (s.type === 'array' && s.items) {
    s.items = strictify(s.items)
    return s
  }
  if (s.type !== 'object' || typeof s.properties !== 'object') return s

  const props = s.properties as Record<string, unknown>
  const required = new Set((s.required as string[]) ?? [])
  const out: Record<string, unknown> = {}

  for (const [k, v] of Object.entries(props)) {
    let p = strictify(v) as Record<string, unknown>
    if (!required.has(k) && typeof p.type === 'string') {
      p = { ...p, type: [p.type, 'null'] }
      // enum 也要允许 null，否则可选字段无法表达「没有」
      if (Array.isArray(p.enum) && !p.enum.includes(null)) p.enum = [...p.enum, null]
    }
    out[k] = p
  }
  return { ...s, properties: out, required: Object.keys(out), additionalProperties: false }
}

function responseFormat(mode: JsonMode, schema: Record<string, unknown>) {
  if (mode === 'json_schema') {
    return {
      response_format: {
        type: 'json_schema' as const,
        json_schema: {
          name: 'result', strict: true,
          schema: strictify(schema) as Record<string, unknown>,
        },
      },
    }
  }
  if (mode === 'json_object') {
    return { response_format: { type: 'json_object' as const } }
  }
  return {}
}

/** 端点不认这个 response_format 时才降级；额度、鉴权等错误必须原样抛出 */
function isFormatUnsupported(e: unknown): boolean {
  const err = e as { status?: number; message?: string }
  if (err?.status !== 400 && err?.status !== 422) return false
  const m = (err.message ?? '').toLowerCase()
  return /response_format|json_schema|json_object|schema|structured/.test(m)
}

export async function complete(opts: CallOptions): Promise<string> {
  const { client, model, baseURL, extra, forced, profileTemp, profileMaxTokens } =
    await resolve(opts.tenantId, opts.purpose)

  const parts = opts.content.map((p) =>
    p.type === 'text'
      ? { type: 'text' as const, text: p.text }
      : {
          type: 'image_url' as const,
          // OpenAI 协议里图片走 data URI，不是独立的 base64 字段
          image_url: { url: `data:${p.mediaType};base64,${p.base64}` },
        },
  )

  // json_object 模式服务端会要求提示词里出现 "json" 字样，
  // 缺了就直接 400；纯提示词模式更是全靠这句话约束输出。
  const needsHint = (mode: JsonMode) =>
    Boolean(opts.jsonSchema) && (mode === 'prompt' || mode === 'json_object')

  // 探测结果按 scope 分开记：不同用途的 schema 复杂度不同，
  // 一个复杂 schema 被拒不该把简单 schema 的调用也拖到低档
  const key = `${baseURL}|${model}|${opts.scope}`
  const start = opts.jsonSchema
    ? forced !== 'auto'
      ? LADDER.indexOf(forced)
      : LADDER.indexOf(supported.get(key) ?? 'json_schema')
    : LADDER.indexOf('prompt')

  let lastErr: unknown
  for (let i = Math.max(start, 0); i < LADDER.length; i++) {
    const mode = LADDER[i]
    const started = Date.now()
    try {
      const res = await client.chat.completions.create({
        model,
        // 后台配了就以后台为准，代码里的值只是缺省
        max_tokens: profileMaxTokens ?? opts.maxTokens ?? 4000,
        temperature: profileTemp ?? opts.temperature ?? 0.3,
        messages: [
          {
            role: 'system',
            content: needsHint(mode)
              ? `${opts.system}\n\n严格只输出一个 JSON 对象，不要加解释、不要用 \`\`\` 包裹。`
              : opts.system,
          },
          { role: 'user', content: parts },
        ],
        ...(opts.jsonSchema ? responseFormat(mode, opts.jsonSchema) : {}),
        ...extra,
      })

      if (opts.jsonSchema && forced === 'auto') supported.set(key, mode)

      const choice = res.choices?.[0]
      if (choice?.finish_reason === 'length') {
        throw new Error('输出被 max_tokens 截断，请调高上限')
      }
      if (choice?.finish_reason === 'content_filter') {
        throw new Error('内容被供应商的安全策略拦截')
      }

      void recordUsage({
        tenantId: opts.tenantId,
        userId: opts.userId ?? null,
        scope: opts.scope,
        model,
        mode,
        ms: Date.now() - started,
        usage: res.usage,
      }).catch(() => {})

      return choice?.message?.content ?? ''
    } catch (e) {
      lastErr = e
      if (!opts.jsonSchema || forced !== 'auto' || !isFormatUnsupported(e)) throw e
      // 端点不支持这一级，落到下一级重试。
      // 把服务端原话打出来 —— 降级往往是我们自己的 schema 不合法，
      // 只记「降级了」会让真正的原因永远查不到
      const why = (e as { message?: string })?.message ?? ''
      console.warn(`[ai] ${opts.scope}: ${mode} 被拒，降级重试。服务端原话：${why.slice(0, 300)}`)
    }
  }
  throw lastErr
}

interface OAIUsage {
  prompt_tokens?: number
  completion_tokens?: number
  total_tokens?: number
  prompt_tokens_details?: { cached_tokens?: number } | null
}

async function recordUsage(a: {
  tenantId: string
  userId: string | null
  scope: string
  model: string
  mode: JsonMode
  ms: number
  usage?: OAIUsage
}) {
  const u = a.usage ?? {}
  await createSupabaseAdmin().from('usage_record').insert({
    tenant_id: a.tenantId,
    user_id: a.userId,
    metric: 'llm_tokens',
    scope: a.scope,
    quantity: u.total_tokens ?? (u.prompt_tokens ?? 0) + (u.completion_tokens ?? 0),
    meta: {
      model: a.model,
      json_mode: a.mode,
      ms: a.ms,
      input: u.prompt_tokens,
      output: u.completion_tokens,
      // 部分供应商（通义、DeepSeek）自动命中缓存，这个数越高越省钱
      cached: u.prompt_tokens_details?.cached_tokens,
    },
  })
}

/** 从模型回复里稳妥地取出 JSON —— 降级到纯提示词时尤其需要这层兜底 */
export function parseJson<T>(raw: string): T {
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/)
  const text = (fenced?.[1] ?? raw).trim()
  const start = text.search(/[[{]/)
  if (start < 0) throw new Error(`模型未返回 JSON：${raw.slice(0, 200)}`)
  const end = Math.max(text.lastIndexOf('}'), text.lastIndexOf(']'))
  return JSON.parse(text.slice(start, end + 1)) as T
}
