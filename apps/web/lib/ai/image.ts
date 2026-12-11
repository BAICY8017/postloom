// ============================================================
// 生图（gpt-image 系列，OpenAI 兼容的 /images/generations）
//
// 实测过的两个坑，这个文件基本是围着它们写的：
//
//  1. 网关不保证按 size 出比例：要 1024x1536 可能回 1254x1254 方图。
//     但把「竖构图 3:4」写进提示词就能拿到竖版。
//     所以比例要说两遍（提示词 + size 参数），拿回来还得由我们裁到
//     平台的精确尺寸 —— 模型的输出当素材，不当成品。
//
//  2. quality 参数这个中转网关会忽略（实测 low/high 出来一模一样）。
//     照样透传，但界面上不承诺效果。
// ============================================================
import sharp from 'sharp'
import { getSettings } from '../settings'
import { createSupabaseAdmin } from '../supabase/server'

/** 各网关与模型组合是否支持 /images/edits。探到一次就记住，进程内有效 */
const editsSupport = new Map<string, boolean>()
const TRANSIENT_IMAGE_STATUSES = new Set([429, 500, 502, 503, 504])

export interface ImageConfig {
  baseURL: string
  apiKey: string
  model: string
  quality: string
}

async function fetchImageApi(
  url: string,
  init: () => RequestInit,
  signal?: AbortSignal,
): Promise<Response> {
  const maxAttempts = 3
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const res = await fetch(url, {
      ...init(),
      signal: signal ?? AbortSignal.timeout(180_000),
    })
    if (!TRANSIENT_IMAGE_STATUSES.has(res.status) || attempt === maxAttempts) return res

    // 供应商前面的代理偶发 502/503，通常几秒内恢复。这里仅重试明确的
    // 短暂状态码；400 等确定性参数错误仍立即返回，避免重复请求和计费。
    await res.arrayBuffer().catch(() => undefined)
    console.warn(`[image] 生图节点暂时不可用（HTTP ${res.status}），正在进行第 ${attempt + 1}/${maxAttempts} 次尝试`)
    await new Promise((resolve) => setTimeout(resolve, attempt * 2_000))
  }
  throw new Error('生图请求重试流程异常')
}

function generationRequest(
  cfg: ImageConfig, prompt: string, size: string, signal?: AbortSignal,
) {
  return fetchImageApi(`${cfg.baseURL}/images/generations`, () => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({
      model: cfg.model, prompt, n: 1, size,
      ...(cfg.quality && cfg.quality !== 'auto' ? { quality: cfg.quality } : {}),
    }),
  }), signal)
}

/**
 * GRSAI 虽然另外提供了部分 OpenAI 兼容端点，但参考图参数并不兼容：
 * 它的 /images/edits 要的是 URL 字符串，OpenAI multipart 的 image[] 文件
 * 会直接报 Parameter data type error。只按明确的官方域名切换，避免影响
 * 后续配置的其它 OpenAI 兼容供应商。
 */
function isGrsai(baseURL: string): boolean {
  try {
    const host = new URL(baseURL).hostname.toLowerCase()
    return host === 'grsaiapi.com' || host === 'grsai.dakka.com.cn'
  } catch {
    return false
  }
}

function grsaiGenerationRequest(
  cfg: ImageConfig, prompt: string, size: string, refs: Buffer[], signal?: AbortSignal,
) {
  const endpoint = new URL('/v1/api/generate', cfg.baseURL).toString()
  // 官方文档中 gpt-image-2 / 2.5 只接受 auto；后台的 high 是给 OpenAI
  // 兼容接口准备的，不能原样混用到 GRSAI 的专用协议。
  const quality = /^gpt-image-2(?:\.5)?$/i.test(cfg.model) ? 'auto' : (cfg.quality || 'auto')
  return fetchImageApi(endpoint, () => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${cfg.apiKey}` },
    body: JSON.stringify({
      model: cfg.model,
      prompt,
      images: refs.map((b) => `data:image/jpeg;base64,${b.toString('base64')}`),
      aspectRatio: size,
      quality,
      replyType: 'json',
    }),
  }), signal)
}

/**
 * 生图配置。留空就复用文案那套 —— 实测同一个节点就支持出图，
 * 何必逼人把同一个 key 填两遍
 */
export async function loadImageConfig(tenantId: string): Promise<ImageConfig> {
  const s = await getSettings(tenantId, [
    'image_base_url', 'image_api_key', 'image_model', 'image_quality',
    'ai_base_url', 'ai_api_key',
  ])
  const baseURL = (s.image_base_url?.trim() || s.ai_base_url?.trim() || '').replace(/\/$/, '')
  const apiKey = s.image_api_key?.trim() || s.ai_api_key?.trim() || ''
  if (!baseURL || !apiKey) {
    throw new Error('生图 API 没配置：到「系统配置 → AI 模型」填生图地址和密钥，或先填好文案那套（会自动复用）')
  }
  return {
    baseURL,
    apiKey,
    model: s.image_model?.trim() || 'gpt-image-2',
    quality: s.image_quality?.trim() || 'high',
  }
}

/** 目标比例 → 给模型的 size 参数和提示词里的比例描述 */
function aspectHint(w: number, h: number): { size: string; words: string } {
  const r = w / h
  if (r > 1.25) return { size: '1536x1024', words: '横构图 landscape，宽高比约 3:2' }
  if (r < 0.8) return { size: '1024x1536', words: '竖构图 portrait，宽高比约 3:4' }
  return { size: '1024x1024', words: '方构图 square，宽高比 1:1' }
}

function posterCompositionHint(w: number, h: number): string {
  const ratio = w / h
  if (ratio < 0.8) return '这是竖版无字广告主视觉：上方约 38% 形成可承载标题的连续视觉舞台，可用天空、墙面、柔和渐变、光影或克制色块塑造层次；关键主体位于中下部，四边预留安全裁切余量'
  if (ratio > 1.25) return '这是横版无字广告主视觉：关键主体位于中间偏右，左侧约 42% 形成可承载标题的连续视觉舞台，可用景深、光影、渐变或克制色块加强视觉引导；上下预留安全裁切余量'
  return '这是方形无字广告主视觉：关键主体位于中央偏下或三分线附近，上方约 32% 形成可承载标题的连续视觉舞台；允许克制的光影分区、渐变、框景和色彩层次，四边预留安全裁切余量'
}

export interface GenOptions {
  /** 运营确认过的完整提示词；只兼容清理旧版中已废弃的过强限制 */
  prompt: string
  /**
   * 品牌标志。
   * 【不再作为参考图发给模型】—— 传了它就会自己也画一个，
   * 结果画面上出现两个标志（一个仿的、一个我们贴的真的）。
   * 标志由 compositeBrand 精确排入，这里保留字段只为兼容调用方。
   */
  logo?: Buffer | null
  /**
   * 参考图（真实照片）。网关支持 /images/edits 时原样发给模型；
   * 不支持就退回纯文生图 —— 参考图的气质那时已经由策划层写进
   * 提示词了（见 gen-plan 的画面基因），所以两条路都能出符合参考的图
   */
  refs?: Buffer[]
  /** 用户允许从参考图借鉴的维度；空数组表示不使用参考图。 */
  referenceFocus?: string[]
  /** 最终要的精确尺寸 */
  width: number
  height: number
  /** 记用量用 */
  tenantId?: string | null
  userId?: string | null
}



/**
 * 在运营确认过的提示词后面补两件系统级的事：
 *  · 画幅方向 —— 同一段提示词要出多种尺寸，方向不能写死在提示词里
 *  · 参考图怎么用 —— 仅在图片真的进入 edits 请求时追加
 * 新提示词除此之外不改运营确认过的内容；旧提示词会移除已经废弃的
 * 「不做海报／不加色块」限制，避免历史页面继续压制广告设计感。
 */
const DEFAULT_REFERENCE_FOCUS = ['composition', 'color', 'light', 'style']

function referenceFocusLabels(value?: string[]): string[] {
  const labels: Record<string, string> = {
    composition: '构图和空间关系', color: '色彩关系', light: '光线', style: '摄影质感',
  }
  return (value ?? DEFAULT_REFERENCE_FOCUS).map((x) => labels[x]).filter(Boolean)
}

export function buildImagePrompt(o: GenOptions, includeReferences: boolean): string {
  const a = aspectHint(o.width, o.height)
  const focus = referenceFocusLabels(o.referenceFocus)
  // 已保存的旧策划里有「不做海报／不加色块」等过强限制。只改后缀不够，
  // 同一次请求里互相冲突时模型仍会退回普通照片，因此在真正出图前兼容清理。
  const planned = o.prompt.trim()
    .replaceAll(
      '只生成一张完整实拍照片，不做海报、不做拼贴、不加边框',
      '只生成一张完整的无字广告主视觉，可使用单幅摄影或克制的编辑设计手法',
    )
    .replaceAll(
      '不画品牌卡、色块、标志或文字',
      '不画品牌名、logo、二维码或仿文字；允许与照片融合的克制色块、渐变、框景和材质层次',
    )
  const parts = [
    planned.replace(/[。.]+$/, ''),
    a.words,
    posterCompositionHint(o.width, o.height),
    includeReferences && focus.length
      ? `输入图片只作为视觉灵感，只借鉴${focus.join('、')}；重新创作与原图不同的新场景，不复刻原图的完整布局、人物身份、文字、标志、商标或其他独特元素`
      : '',
    // 模型参与广告美术指导，但所有可读信息仍由程序排。这样既不会出现
    // 中文错字和假二维码，也不会把主视觉压回一张没有设计意识的普通照片。
    '最终输出一张完整的无字广告主视觉底图，而不是普通随手照片。以商业广告美术指导的方式组织视觉焦点、负空间、色彩层次和视线动线；允许与摄影自然融合的克制色块、渐变、几何切面、框景、局部蒙版和纸张或胶片质感，但不要生成现成的信息卡空框、按钮或仿文字线条。主体、光影、材质、人体与物体结构必须符合物理规律。画面内不得出现任何可辨识文字、字母、数字、logo、水印、二维码或界面元素；无法避免的真实招牌只能远景、虚焦或背向镜头且不能出现乱码。标题、说明文案和品牌资产将由后期程序准确排入',
    '除非主题明确要求夜景，使用明亮通透、正确曝光的商业摄影色调；中间调清楚、阴影保留纹理、白色干净，避免低曝光、灰黑滤镜、阴郁青黑调和大面积死黑。文字区域必须有稳定、低细节且与文字形成清晰明暗反差的背景',
  ]
  return parts.filter(Boolean).join('。')
}

export interface GenResult {
  png: Buffer
  /** 模型的原始输出（没缩没垫边）。回流进素材库用它，不用垫了模糊边的 png */
  raw: Buffer
  width: number
  height: number
  prompt: string
  /** 海报版面在画布里的位置。品牌区要按它定位，不能按整张画布 */
  area: { left: number; top: number; width: number; height: number }
  /** 让界面和排障记录明确说明参考图是否真的进入了图片接口。 */
  referenceMode: 'direct' | 'description' | 'none'
}

/**
 * 把任意照片铺满目标画布。此前用 contain + 模糊延展保全整图，横图进入
 * 竖版后会让上下大半画面变成模糊色块，成品不像海报。生成提示词已经要求
 * 主体远离边缘，因此这里用 attention cover，优先保证最终版式完整、全出血。
 */
export async function fitImageToCanvas(
  raw: Buffer, width: number, height: number,
): Promise<{ png: Buffer; area: GenResult['area'] }> {
  return {
    png: await sharp(raw)
      .resize(width, height, { fit: 'cover', position: 'attention', withoutEnlargement: false })
      .png().toBuffer(),
    area: { left: 0, top: 0, width, height },
  }
}

/**
 * 出一张图，并裁到精确尺寸。
 *
 * 裁而不是拉伸：拉伸会把人脸和建筑压变形。用 attention 裁剪，
 * sharp 会自己找画面重心，比死板的居中裁好。
 */
/**
 * 记一笔生图用量。
 * 文案那条路走 gateway.recordUsage，生图是另写的一条，之前一直没记账 ——
 * 于是用量页看不到生图花了多少钱（生图按张计费，比文案贵得多）
 */
async function recordImageUsage(a: {
  tenantId?: string | null; userId?: string | null
  model: string; ms: number; width: number; height: number
  referenceMode: GenResult['referenceMode']
}) {
  if (!a.tenantId) return
  try {
    await createSupabaseAdmin().from('usage_record').insert({
      tenant_id: a.tenantId,
      user_id: a.userId ?? null,
      metric: 'render_count',
      scope: 'image_generate',
      quantity: 1,
      meta: { model: a.model, ms: a.ms, size: `${a.width}x${a.height}`, reference_mode: a.referenceMode },
    })
  } catch {
    // 记账失败不该让出图失败
  }
}

export async function generateImage(
  cfg: ImageConfig, o: GenOptions, signal?: AbortSignal,
): Promise<GenResult> {
  const startedAt = Date.now()
  const size = aspectHint(o.width, o.height).size
  const supportKey = `${cfg.baseURL}|${cfg.model}`

  // 参考图走 /images/edits。网关不支持（实测 2026-08 三种参数组合全 404）
  // 就记住这个地址不行，后面直接走纯文生图，不再每张都白试一次。
  // logo 不作为参考图 —— 模型会自己也画一个，画面上出现两个标志（踩过）
  const requestedRefs = referenceFocusLabels(o.referenceFocus).length
    ? (o.refs ?? []).filter((b) => b?.length) : []
  // 外部灵感图可能是 15MB 原片。先旋正并压到模型足够读取的尺寸，
  // 能显著减少上传等待和内存峰值，也不会把原作像素级细节误当成复刻目标。
  const refs = await Promise.all(requestedRefs.slice(0, 4).map((b) => sharp(b).rotate()
    .resize(1536, 1536, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 88, mozjpeg: true }).toBuffer()))
  const grsai = isGrsai(cfg.baseURL)
  const canEdit = !grsai && refs.length > 0 && editsSupport.get(supportKey) !== false
  let prompt = buildImagePrompt(o, grsai ? refs.length > 0 : canEdit)
  let referenceMode: GenResult['referenceMode'] = refs.length ? 'description' : 'none'
  let res: Response
  if (grsai) {
    // GRSAI 的统一接口用 JSON images 数组，同时完成文生图与参考图生图。
    // 这里传 data URL，参考图仍留在服务端请求内，不需要暴露 R2 私有对象。
    res = await grsaiGenerationRequest(cfg, prompt, size, refs, signal)
    if (refs.length) referenceMode = 'direct'
  } else if (canEdit) {
    res = await fetchImageApi(`${cfg.baseURL}/images/edits`, () => {
      // 每次重试都新建 FormData，避免复用已被 fetch 消费的 multipart 请求体。
      const fd = new FormData()
      fd.append('model', cfg.model)
      fd.append('prompt', prompt)
      fd.append('n', '1')
      fd.append('size', size)
      if (cfg.quality && cfg.quality !== 'auto') fd.append('quality', cfg.quality)
      refs.forEach((b, i) =>
        fd.append('image[]', new Blob([new Uint8Array(b)], { type: 'image/jpeg' }), `ref${i}.jpg`))
      return { method: 'POST', headers: { Authorization: `Bearer ${cfg.apiKey}` }, body: fd }
    }, signal)
    if (!res.ok) {
      const editError = await res.text()
      const unsupported = [404, 405, 501].includes(res.status)
        || (res.status === 400 && /not support|unsupported|unknown endpoint|no route|not found/i.test(editError))
      if (!unsupported) throw new Error(`参考图生图失败（HTTP ${res.status}）：${editError.slice(0, 200)}`)
      editsSupport.set(supportKey, false)
      console.warn(`[image] ${cfg.baseURL} 的 ${cfg.model} 不支持 /images/edits（HTTP ${res.status}），退回文字视觉描述`)
      prompt = buildImagePrompt(o, false)
      res = await generationRequest(cfg, prompt, size, signal)
    } else {
      editsSupport.set(supportKey, true)
      referenceMode = 'direct'
    }
  } else {
    res = await generationRequest(cfg, prompt, size, signal)
  }

  const text = await res.text()
  if (!res.ok) {
    throw new Error(`生图失败（HTTP ${res.status}）：${text.slice(0, 200)}`)
  }
  let j: {
    data?: { b64_json?: string; url?: string }[]
    results?: { b64_json?: string; url?: string }[]
    status?: string
    error?: string
  }
  try { j = JSON.parse(text) } catch { throw new Error('生图接口返回的不是 JSON') }

  if (grsai && j.status && j.status !== 'succeeded') {
    throw new Error(`GRSAI 生图失败（${j.status}）：${j.error || '接口没有返回具体原因'}`)
  }
  const d = j.data?.[0] ?? j.results?.[0]
  let raw: Buffer
  if (d?.b64_json) {
    raw = Buffer.from(d.b64_json, 'base64')
  } else if (d?.url) {
    // 有的供应商回 URL 不回 base64
    const img = await fetch(d.url, { signal: AbortSignal.timeout(60_000) })
    if (!img.ok) throw new Error('生图返回的图片地址取不回来')
    raw = Buffer.from(await img.arrayBuffer())
  } else {
    throw new Error('生图接口没返回图片数据')
  }

  // 模型输出只作为摄影底图，最终必须铺满平台画布；文字和品牌由程序叠加，
  // 不存在裁掉模型文字的问题。横图硬塞进竖版产生的模糊带比适度裁切更糟。
  const { png, area } = await fitImageToCanvas(raw, o.width, o.height)

  await recordImageUsage({
    tenantId: o.tenantId, userId: o.userId,
    model: cfg.model, ms: Date.now() - startedAt,
    width: o.width, height: o.height,
    referenceMode,
  })

  return { png, raw, width: o.width, height: o.height, prompt, area, referenceMode }
}
