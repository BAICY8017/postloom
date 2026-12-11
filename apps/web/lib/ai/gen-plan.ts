import { SOURCE_LED_COPY } from './editorial-copy'
// ============================================================
// 生图提示词
//
// 运营给一段广告文案，这里把它转成一份【结构化的排版说明书】，
// 交给运营确认（可直接编辑），确认后原样送去生图。
//
// 为什么必须结构化：第一版让 AI 写成通顺的一段话，信息一多就糊成
// 一团 —— 实测出来「某套餐5天499954994元人元人」（两个价格被揉在
// 一起、单位重复），文字还溢出画面。运营原话：「这些要素要以结构化
// 的方式列出来，而不是堆一堆」。
//
// 三条铁律都是运营提的：
//  · 文案逐字保留 —— 「不要修改我给的文案，你只是理解文案」
//  · 主题就是他说的主题 —— 说的是哪个产品、哪个地方，就是它
//  · 品牌元素要长在画面里 —— 「不要自己在下面增加什么品牌条」
// ============================================================
import { complete, parseJson } from './gateway'
import { createSupabaseAdmin } from '../supabase/server'

/**
 * 底图压字模式的结构化内容。
 *
 * 结构是照着促销海报的经典范式定的（最初参考的是特价团海报，但这套骨架对
 * 任何带价格和卖点的促销都成立，所以通用版不再提行业）：
 * 眉标 → 巨标题 → 副标 → （大图）→ 巨价格 → 适用日期 → 四栏卖点 → 免责小字。
 *
 * 关键取舍：【海报正面是钩子，不是说明书】。
 * 编号、赠送清单、费用不含这些明细不上海报正面 —— 塞进去就变成
 * 密密麻麻的信息板，照片被挤成配角，一眼看过去没有吸引力。
 * 那些明细归发布正文。
 */
export interface PosterData {
  /** 顶部眉标，一句品牌定位或活动名 */
  eyebrow?: string
  /** 主标题，最大的那行 */
  title: string
  /** 标题第二行（可含英文） */
  titleSub?: string
  /** 副标题，一句话说清是什么 */
  subtitle?: string
  /** 促销角标，如「国庆促销」。没有就留空 */
  promo?: string
  /** 价格：prefix 是小角标（如「2人起订」），number 巨大，unit 竖排在右 */
  price?: { prefix?: string; number?: string; unit?: string }
  /** 适用日期，如「2026年8月-10月」 */
  validity?: string
  /** 底部横向卖点，3–4 条，每条尽量短（10 字内） */
  highlights?: string[]
  /** 底部免责小字 */
  footnote?: string
}

/** 参考图。base64 只在「精细提炼（看图）」时才带；平时用打标时已有的文字标签 */
export interface RefImage {
  base64?: string
  title?: string
  /** 打标阶段生成的描述，提炼基因时可以不看图直接用 */
  meta?: {
    scene?: string; landmark?: string; colors?: string[]; mood?: string[]
    time?: string; weather?: string; composition?: string
  }
}

/**
 * 画面基因 —— 从参考图里提取出来的、要延续到生成结果里的东西。
 *
 * 为什么不是直接把图发给生图模型：网关的 /images/edits 不通。
 * 但视觉模型能看图，所以先让它把「这几张图为什么好看」说清楚，
 * 再把这份描述写进生图提示词。传的是气质，不是像素。
 */
export interface CreativeDna {
  scene: string
  palette: string
  light: string
  composition: string
  mood: string
  subjects: string
  /** 参考图里不该带进新图的东西（无关人群、杂物、特定文字等） */
  avoid: string
}

export interface GenPlan {
  /** 结构化提示词。运营确认后原样送去生图 */
  prompt: string
  /** 从参考图提取的画面基因。没给参考图时为空 */
  dna?: CreativeDna
  /** 一句话说明思路，给运营看的 */
  note: string
  /**
   * 从运营文案里认出来的口号/服务理念。
   * 有就用它排进品牌区，没有才回落到后台配置的那句 ——
   * 否则两句口号会同时出现在一张图上（运营指出过）
   */
  slogan?: string
  /** 底图压字模式的结构化内容。draw 模式下为空 */
  poster?: PosterData
  mode?: 'draw' | 'plate'
  /** 风格档位。见 STYLE_TIERS */
  styleTier?: StyleTier
}

/**
 * 风格档位。
 *
 * 做过一次 A/B：同一段文案、同一个模型，178 字符的「放手」提示词
 * 出来的是专业的爆款促销海报（书法标题、卖点拼贴、巨价格、促销块），
 * 442 字符的「我那套约束」出来的像房地产宣传单 —— 大留白、细线条、
 * 灰调子，六个玩法缩成一排小线框图标。
 *
 * 结论：约束多到一定程度，得到的是合规，不是设计。
 * 所以默认放手，让模型按它见过的真实海报去发挥；
 * 想要特定调性时才给一句方向，而不是一串禁令。
 */
export type StyleTier = 'free' | 'promo' | 'premium'

export const STYLE_TIERS: { id: StyleTier; name: string; note: string }[] = [
  { id: 'free', name: '放手发挥', note: '只给文案和硬约束，模型自己判断怎么设计最抓人' },
  { id: 'promo', name: '促销风', note: '爆款促销海报：大标题、醒目价格、信息丰富、有冲击力' },
  { id: 'premium', name: '高端风', note: '高端杂志/精品品牌调性：克制、留白、摄影质感为主' },
]

const TIER_LINE: Record<StyleTier, string> = {
  free: '不限定风格 —— 按这段文案的调性，你自己判断什么样最合适、最抓人。',
  promo: '这是促销海报：要有冲击力，大标题、醒目价格、促销氛围、'
    + '信息展示丰富。按这个行业市面上爆款促销海报的做法来。',
  premium: '走高端杂志 / 精品品牌的调性：克制、留白、以摄影质感为主，'
    + '装饰极少。',
}

const SCHEMA = {
  type: 'object',
  properties: {
    prompt: { type: 'string' },
    note: { type: 'string' },
    slogan: { type: 'string' },
  },
  required: ['prompt', 'note', 'slogan'],
  additionalProperties: false,
}

/** 底图压字模式：除了底图提示词，还要把文案解析成结构化字段 */
const PLATE_SCHEMA = {
  type: 'object',
  properties: {
    prompt: { type: 'string' },
    note: { type: 'string' },
    slogan: { type: 'string' },
    poster: {
      type: 'object',
      properties: {
        eyebrow: { type: 'string' },
        title: { type: 'string' },
        titleSub: { type: 'string' },
        subtitle: { type: 'string' },
        promo: { type: 'string' },
        price: {
          type: 'object',
          properties: {
            prefix: { type: 'string' },
            number: { type: 'string' },
            unit: { type: 'string' },
          },
          required: ['prefix', 'number', 'unit'],
          additionalProperties: false,
        },
        validity: { type: 'string' },
        highlights: { type: 'array', items: { type: 'string' } },
        footnote: { type: 'string' },
      },
      required: ['eyebrow', 'title', 'titleSub', 'subtitle', 'promo',
                 'price', 'validity', 'highlights', 'footnote'],
      additionalProperties: false,
    },
  },
  required: ['prompt', 'note', 'slogan', 'poster'],
  additionalProperties: false,
}

export interface BrandInfo {
  badge?: string
  slogan?: string
  hasLogo: boolean
  hasQr: boolean
}

/** 品牌信息 + 公司资料。生图要用的品牌要素由系统内置提供，不用运营每次重打 */
async function brandContext(tenantId: string): Promise<{ facts: string; brand: BrandInfo }> {
  const admin = createSupabaseAdmin()
  const [{ data: blocks }, { data: tenant }] = await Promise.all([
    admin.from('copy_block').select('label, content')
      .eq('tenant_id', tenantId).eq('enabled', true).order('sort_order'),
    admin.from('tenant').select('brand_config').eq('id', tenantId).maybeSingle(),
  ])
  const bc = (tenant?.brand_config ?? {}) as Record<string, string>
  const facts = (blocks ?? [])
    .filter((b) => String(b.content ?? '').trim())
    .map((b) => `【${b.label}】\n${String(b.content).trim()}`)
    .join('\n\n') || '（没有填公司资料）'
  return {
    facts,
    brand: {
      badge: bc.badge, slogan: bc.slogan,
      hasLogo: Boolean(bc.logoLight), hasQr: Boolean(bc.qrCode),
    },
  }
}

const DNA_SCHEMA = {
  type: 'object',
  properties: {
    scene: { type: 'string' }, palette: { type: 'string' }, light: { type: 'string' },
    composition: { type: 'string' }, mood: { type: 'string' }, subjects: { type: 'string' },
    avoid: { type: 'string' },
  },
  required: ['scene', 'palette', 'light', 'composition', 'mood', 'subjects', 'avoid'],
  additionalProperties: false,
}

/** 看参考图，把「为什么好看」拆成可以写进提示词的几个维度 */
export async function extractDna(
  tenantId: string, refs: RefImage[], userId?: string | null,
): Promise<CreativeDna> {
  const raw = await complete({
    tenantId, userId, purpose: 'vision', scope: 'ref_dna',
    maxTokens: 900, temperature: 0.2,
    system: `这是运营挑出来的参考图，接下来要按它们的气质生成新的宣传图。
把这几张图共同的画面基因提炼出来，每一项用一到两句具体的话，
写成生图模型能直接照做的描述（写具体名词和状态，不写「唯美」「治愈」这类空话）：

scene：什么场景或地方、什么季节时段、画面里主要有什么
palette：主色、辅色、饱和度高低、冷暖倾向
light：光从哪来、软硬、有没有逆光/雾/霓虹这类特殊光效
composition：主体在哪、留白在哪、景深、镜头远近
mood：整体给人的感受，用两三个具体的词
subjects：反复出现、应该延续的视觉元素
avoid：参考图里不该带进新图的东西 —— 无关人群、杂物、特定招牌文字、水印等

只输出 JSON。`,
    content: [
      { type: 'text', text: `共 ${refs.length} 张参考图${refs.some((r) => r.title) ? '：' + refs.map((r) => r.title).filter(Boolean).join('、') : ''}` },
      ...refs.filter((r) => r.base64).map((r) => ({ type: 'image' as const, mediaType: 'image/jpeg' as const, base64: r.base64! })),
    ],
    jsonSchema: DNA_SCHEMA,
  })
  return parseJson<CreativeDna>(raw)
}

/**
 * 不看图、只用标签提炼基因 —— 图库里每张图打标时已经有场景描述、
 * 主色、氛围、光线时段、构图，够写提示词了。省一次视觉调用。
 * 「精细提炼」才走 extractDna 真看图。
 */
export async function extractDnaFromTags(
  tenantId: string, refs: RefImage[], userId?: string | null,
): Promise<CreativeDna> {
  const lines = refs.map((r, i) => {
    const m = r.meta ?? {}
    return `第 ${i + 1} 张${r.title ? `「${r.title}」` : ''}：场景=${m.scene ?? '—'}；地标=${m.landmark ?? '—'}；主色=${(m.colors ?? []).join('/') || '—'}；氛围=${(m.mood ?? []).join('/') || '—'}；时段=${m.time ?? '—'}；天气=${m.weather ?? '—'}；构图=${m.composition ?? '—'}`
  })
  const raw = await complete({
    tenantId, userId, purpose: 'copy_caption', scope: 'ref_dna_text',
    maxTokens: 700, temperature: 0.2,
    system: `下面是运营挑的几张参考图的打标信息（没有图，只有描述）。
把它们共同的画面基因提炼成生图模型能直接照做的描述，每项一到两句具体的话，
写具体名词和状态，不写「唯美」「治愈」这类空话：
scene / palette / light / composition / mood / subjects / avoid（参考图里不该带进新图的：人群、杂物、招牌文字、水印）。
只输出 JSON。`,
    content: [{ type: 'text', text: lines.join('\n') }],
    jsonSchema: DNA_SCHEMA,
  })
  return parseJson<CreativeDna>(raw)
}

export async function draftGenPlan(
  tenantId: string, brief: string, mode: 'draw' | 'plate',
  userId?: string | null, styleTier: StyleTier = 'free',
  refs: RefImage[] = [],
  precise = false,
): Promise<GenPlan> {
  const { facts, brand } = await brandContext(tenantId)

  // 参考图先提炼画面基因再去写提示词：默认用标签（便宜），精细模式才看图
  const dna = !refs.length
    ? undefined
    : precise && refs.every((r) => r.base64)
      ? await extractDna(tenantId, refs, userId)
      : await extractDnaFromTags(tenantId, refs, userId)
  const dnaLine = dna
    ? `

【参考图基因 —— 这是运营挑的参考，新图要延续它们的气质，不是复制内容】
场景：${dna.scene}
配色：${dna.palette}
光线：${dna.light}
构图：${dna.composition}
氛围：${dna.mood}
延续的元素：${dna.subjects}
不要带进来：${dna.avoid}
把这些具体地写进 prompt 里，让生图模型照着这个方向出画面。`
    : ''

  // 底部留给品牌信息的那条带子。这是硬约束里唯一跟版面有关的一条 ——
  // 因为 logo 和二维码必须由系统精确排入（模型画的 logo 是仿的、
  // 画的二维码扫不出来）
  const brandLine = brand.hasLogo || brand.hasQr || brand.badge
    ? '画面最底部约 11% 留一条干净的横带，不要放任何内容 —— '
      + '系统要在那里精确排入 logo、品牌名和二维码。'
      + '整张画面里也不要画 logo、二维码、公司名。'
    : ''

  const plateRule = mode === 'plate'
    ? `

【这次只出底图】画面里一个字都不要画：不许有文字、数字、字母、
标点、招牌、路牌、票据。所有文字由排版层精确压上去。
prompt 里也不要写要显示的文字内容，只描述画面。

另外把文案解析进 poster 字段（这是这个模式的核心，不能空着）：
eyebrow（顶部小字）、title（主标题，越短越有力）、
titleSub（第二行，20 字符内）、subtitle（一句话说清是什么，18 字符内）、
promo（促销角标，6 字内，原文没有就留空）、
price{prefix,number,unit}、validity（适用日期，20 字符内）、
highlights（底部横向卖点 3–4 条，每条 10 字内）、footnote（免责小字）。
海报正面是钩子不是说明书 —— 编号、赠送清单、费用不含这些明细
不要放进 poster，它们归发布正文。
poster 里的价格数字、日期、专有名词一个字符都不许改。`
    : ''

  const raw = await complete({
    tenantId, userId, purpose: 'copy_draft', scope: 'gen_plan',
    maxTokens: 3000,
    system: `把运营给的广告文案，转成一段生图提示词。

【硬约束 —— 只有这几条，其余全部你自己判断】
1. 数字、编号、日期、价格、专有名词（品牌、产品、地点、机构名）和明确要求逐字保留的句子一个字符都不许改。
   其余叙述${mode === 'plate' ? '要从原文提炼为图上标题与短句，可润色、重组，不能只截取原句' : '忠实保留原意'}；运营没提供的事实不要加
2. 主题就是运营说的那个主题，不许换成别的产品、地点或公司主营的方向
3. ${brandLine || '（无品牌素材，无需留带）'}
4. 不承诺价格、不写「最低」「保证」这类绝对化用语

${mode === 'plate' ? SOURCE_LED_COPY : ''}

【风格】${TIER_LINE[styleTier]}${dnaLine}

【其余全部交给你】版式结构、配色、字体气质、图形语言、信息怎么分组、
视觉重点放哪、要不要拼贴或角标 —— 你见过大量这个行业真实的广告海报，
按你的判断设计，不要拘谨，也不用刻意回避常见做法。

下面是这家公司的资料，仅在运营明确要求带公司信息、
或需要判断品牌调性时参考（不要往图上堆）：

${facts}

【口号】运营文案里如果有一句总结性的服务理念或品牌口号
（通常在末尾、不含价格日期），把它原样填进 slogan 字段，
并且不要排进画面 —— 它会由系统排进底部品牌区。没有就留空字符串。${plateRule}

输出 JSON：prompt（完整生图提示词）、note（一句话说明思路）、slogan${
      mode === 'plate' ? '、poster' : ''
    }。`,
    content: [{ type: 'text', text: `运营给的广告文案：\n${brief}` }],
    jsonSchema: mode === 'plate' ? PLATE_SCHEMA : SCHEMA,
    temperature: 0.8,
  })
  const r = parseJson<GenPlan>(raw)
  return { ...r, mode, styleTier, dna }
}
