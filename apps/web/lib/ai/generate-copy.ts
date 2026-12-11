// ============================================================
// 文案生成
//
// 两个用途，共用一套业务语境：
//  ① 起草版面字段 —— 运营给一句选题，直接产出整套多页文案
//  ② 平台正文     —— 同一条内容，按各平台的语气和字数各写一版
//
// 输出结构由模板的 field_schema 动态推导成 JSON Schema，
// 加新母题只改数据、不改这里。
// ============================================================
import { complete, parseJson } from './gateway'
import { fieldsFor } from './translate'
import { assertOutputLanguage, assertLocalizedFields } from './output-language'
import { brandForLanguage } from '../render/brand-language'
import { clipText } from '../render/typeset'
import { createSupabaseAdmin } from '../supabase/server'
import { normalizeHashtags } from '../hashtags'
import { contentLanguage, supportsContentLanguage } from '../content-language'
import { SOURCE_LED_COPY } from './editorial-copy'

/**
 * 业务语境从 copy_block 表拼出来，不再写死在代码里。
 * 运营在「文案资料」页改一句话即时生效，不用重新部署。
 *
 * use_for 为空的块所有任务都带；填了母题的只在对应任务里出现 ——
 * 这样「对比型」和「避坑型」可以走不同的编排。
 */
async function buildContext(tenantId: string, topicType?: string, language = 'zh-CN'): Promise<string> {
  const admin = createSupabaseAdmin()
  const [{ data }, { data: tenant }] = await Promise.all([
    admin.from('copy_block')
      .select('key, label, content, use_for')
      .eq('tenant_id', tenantId).eq('enabled', true)
      .order('sort_order'),
    admin.from('tenant').select('name, brand_config').eq('id', tenantId).maybeSingle(),
  ])

  const blocks = (data ?? []).filter((b) => {
    const uf = (b.use_for ?? []) as string[]
    return uf.length === 0 || (topicType ? uf.includes(topicType) : true)
  }).filter((b) => String(b.content ?? '').trim())

  // 开场这一句定基调，分量比后面补的任何规则都重。
  // 品牌帖写的是公司介绍，不是给读者看的内容帖 —— 这里说错了，
  // 后面再怎么补规则都掰不回来（踩过：正文写成了痛点钩子）
  // 开源通用版：行业不写死。行业、业务与受众只从下面的文案资料和运营输入里读；
  // 没有资料时宁可中性，也不替品牌假设行业。品牌名不放在这一句里 ——
  // 紧跟其后的 brandGuard 已按成品语言给出唯一官方品牌名，这里再塞租户名
  // 会让英文稿里冒出中文公司名。
  const industryNote = '行业、业务范围与受众以下面的公司资料和运营输入为准，不要自行假设行业。'
  const framing = topicType === 'brand'
    ? `你在为一个品牌撰写【公司品牌介绍】文案。${industryNote}`
    : `你在为一个品牌的官方账号写社媒内容。${industryNote}`
  const brandConfig = brandForLanguage((tenant?.brand_config ?? {}) as Record<string, string>, language)
  const name = String(tenant?.name || '')
  const officialBrand = String(brandConfig.badge || (/^en/i.test(language) && /\p{Script=Han}/u.test(name) ? '' : name)).trim()
  const brandGuard = officialBrand
    ? `\n当前唯一官方品牌名是【${officialBrand}】。运营输入或参考稿中可能残留旧品牌、来源账号或其他机构名称；不得把它们写成“我们”的名称、署名或话题标签。需要出现本公司品牌时，只能使用【${officialBrand}】。`
    : '\n运营输入或参考稿中若出现来源账号、旧品牌或其他机构名称，不得把它们写成“我们”的名称、署名或话题标签。'
  if (!blocks.length) return `${framing}${brandGuard}`

  const body = blocks.map((b) => {
    // 禁忌单独强调 —— 埋在段落里模型容易当成一般建议
    const head = b.key === 'taboo' ? `【${b.label} · 硬性红线，违反即作废】` : `【${b.label}】`
    return `${head}\n${String(b.content).trim()}`
  }).join('\n\n')

  return `${framing}${brandGuard}\n\n以下是这家公司的背景与写作要求：\n\n${body}`
}

// ------------------------------------------------------------
// field_schema → JSON Schema
// ------------------------------------------------------------
interface FieldDef {
  key: string
  label: string
  type: 'text' | 'textarea' | 'lines' | 'group' | 'list'
  fields?: FieldDef[]
  item?: string
  max?: number
  min?: number
  hint?: string
  placeholder?: string
}

function toJsonSchema(fields: FieldDef[]): Record<string, unknown> {
  const props: Record<string, unknown> = {}
  for (const f of fields) {
    const desc = [f.label, f.hint].filter(Boolean).join(' — ')
    if (f.type === 'group') {
      props[f.key] = { ...toJsonSchema(f.fields ?? []), description: desc }
    } else if (f.type === 'list') {
      props[f.key] = {
        type: 'array',
        description: desc,
        items: f.fields ? toJsonSchema(f.fields) : { type: 'string' },
        ...(f.max ? { maxItems: f.max } : {}),
      }
    } else if (f.type === 'lines') {
      props[f.key] = {
        type: 'array', description: `${desc}（每个元素一行）`,
        items: { type: 'string' }, ...(f.max ? { maxItems: f.max } : {}),
      }
    } else {
      props[f.key] = { type: 'string', description: desc }
    }
  }
  return { type: 'object', properties: props, required: Object.keys(props) }
}

/** 把字段定义压成一段给模型看的说明，比纯 schema 更能传达意图 */
function describe(fields: FieldDef[], depth = 0): string {
  const pad = '  '.repeat(depth)
  return fields.map((f) => {
    const bits = [`${pad}· ${f.key}（${f.label}）`]
    if (f.hint) bits.push(`：${f.hint}`)
    if (f.placeholder) bits.push(`　示例：${f.placeholder.replace(/\n/g, ' / ')}`)
    if (f.max && (f.type === 'lines' || f.type === 'list')) bits.push(`　最多 ${f.max} 项`)
    if (f.max && (f.type === 'text' || f.type === 'textarea')) bits.push(`　约 ${f.max} 字以内`)
    const self = bits.join('')
    return f.fields?.length ? `${self}\n${describe(f.fields, depth + 1)}` : self
  }).join('\n')
}

// ------------------------------------------------------------
// ① 起草版面字段
// ------------------------------------------------------------
export async function draftFields(
  tenantId: string, templateId: string, brief: string, userId?: string | null, language = 'zh-CN',
): Promise<Record<string, unknown>> {
  const { data: tpl } = await createSupabaseAdmin()
    .from('layout_template').select('name, topic_type, field_schema')
    // templateId 来自请求；只认公共版式或本工作区自建的，别的工作区的版式不能拿来起草。
    .eq('id', templateId).or(`tenant_id.is.null,tenant_id.eq.${tenantId}`).maybeSingle()
  if (!tpl) throw new Error('模板不存在')

  const fields = (tpl.field_schema ?? []) as FieldDef[]
  if (!fields.length) throw new Error('该模板没有定义字段')

  const context = await buildContext(tenantId, tpl.topic_type as string, language)
  const { data: lang } = await createSupabaseAdmin().from('app_language').select('label, market')
    .eq('code', language).maybeSingle()
  if (!lang) throw new Error('原稿语言未配置')

  // 品牌门面型：内容是公司事实，要稳定复用。
  // 注意规则要放在提示词最前面 —— 放末尾时被前面那段「社媒内容 +
  // 面向的客人 + 像朋友提醒你」的框架压过去了（踩过一次）
  const isBrand = tpl.topic_type === 'brand'
  const brandRule = isBrand
    ? `

这是一套【公司品牌宣传】图文，不是选题内容。铁律：
· 只用上面「文案资料」里已有的事实（公司介绍、能力支柱、硬核数据等）。
  资料里没有的数字、地名、年限一律不许写 —— 缺就留空，绝不编造。
· 主张、能力支柱、数据请照资料里的说法转写，不要替运营重新发挥措辞。
· 运营给的那句话只是方向（比如「突出售后」），据此挑选和侧重，
  而不是拿它当选题去扩写。

口吻 —— 这是公司在做自我介绍，主语是「我们」：
· 不许描写客人的窘境来铺垫。以下这类一句都不许出现：
  「踩过的坑」「越用越糟心」「钱花了不少」「问了一圈没人管」
  「最怕的不是…而是…」—— 那是内容帖的痛点钩子，用在公司介绍上
  等于把客户的狼狈样贴在自家门面上。
· 资料里出现客户遇到麻烦的描述，是在说我们的处理能力，
  转写时讲我们做什么（谁负责、多久响应、怎么处理），
  而不是复述客人有多难。
· 不要用「你」去假设读者的处境和顾虑。

正文段落的写法 —— 这是公司门面，句子的分量全在这里：
· 每一段必须落在一个具体事实上：数字、地点、职责边界、或者一件
  具体做法，例如资料里写明的规模、网点、自营范围或交付方式。
· 严禁只写好处和感受。以下这类是废话，一句都不许出现：
  「更贴合你」「减少你的消耗」「让安排更合理」「沟通链路更短」
  「不让问题拖到事后」——它们看着通顺，其实什么都没说。
· 一句话讲清一件事就停，不要为了凑字数补一个抒情的尾巴。
· 判断标准：把公司名换成任何一家同行，这句话如果照样成立，
  就说明它没有信息量，重写。`
    : ''

  const raw = await complete({
    tenantId, userId, purpose: 'copy_draft', scope: 'copy_draft',
    maxTokens: 8000,
    system: `全部版面文字必须使用${lang.label}（${language}），中文示例仅供理解结构，不可照抄。目标市场：${lang.market || '按目标语言读者习惯表达'}。\n${isBrand ? `${brandRule.trim()}\n\n———\n\n` : ''}${context}

你现在要按【${tpl.name}】这个版式，把运营给的选题铺成一整套多页图文的文案。

${isBrand ? '' : SOURCE_LED_COPY}

每个字段的用途：
${describe(fields)}

注意：
· 数组类字段请填满，页面数量按它决定，缺项会导致版面空白
· 标题类字段是要排进版面的大字，短、有力、别写成句号结尾的句子
· 正文控制在给定字数内，超了会在图上溢出${isBrand ? '\n\n再强调一次：上面开头那一节的品牌铁律优先于这里的一切通用要求。' : ''}`,
    content: [{ type: 'text', text: `选题：${brief}` }],
    jsonSchema: toJsonSchema(fields),
    temperature: 0.7,
  })
  const result = parseJson<Record<string, unknown>>(raw)
  assertLocalizedFields(result, language)
  return result
}

// ------------------------------------------------------------
// ② 平台正文
// ------------------------------------------------------------
export interface CaptionResult {
  caption: string
  hashtags: string[]
}

const CAPTION_SCHEMA = {
  type: 'object',
  properties: {
    caption: { type: 'string' },
    hashtags: { type: 'array', items: { type: 'string' } },
  },
  required: ['caption', 'hashtags'],
}

const TONE: Record<string, string> = {
  xiaohongshu: `小红书。按当前易读、可收藏的笔记结构来写：
· 前 1–2 行是具体钩子：直接给结论、反常识、明确收益或真实场景，不用“家人们”“必看”“绝绝子”等空洞热词
· 中间拆成 3–5 个短信息块，每块只讲一件事，优先放具体对象、时间、步骤、动作、适合谁或避坑点；不要逐页复述图片
· 用 4–8 个与内容相关的小图标做视觉锚点，例如 📍地点、🕐时间、✅要点、💡建议、⚠️避坑，只用与本篇内容对应的；不要每行都放，不连续堆图标
· 结尾用一个具体问题邀请评论，或说明可以私信获得哪类帮助；自然、克制，不写硬广口号
· 话题只给 3–6 个精准词：兼顾大类词、主题/场景词和搜索意图长尾词，并与标题、开头的关键词一致。禁止拼接 howto、fyp 等无关英文，禁止虚构“热门话题”`,
  instagram: 'Instagram。语气自然、克制，适合手机阅读。全文使用指定的成品语言，不混入其他语言。',
  facebook: 'Facebook。读者偏成熟，段落可以长一点，重信息密度，少 emoji。',
  threads: 'Threads。像真实的人分享一个观察：开头直接、短段落、少量 emoji，500 字以内，不要堆话题。',
  x: 'X。正文控制在 140 字以内（含空格换行），优先写 80–110 字，为标签和程序追加的联系网址留空间；先给最值得转发的结论，句子紧凑，最多 2 个精准话题，不写长篇铺垫，不自行添加联系网址。',
  tiktok: 'TikTok 视频说明。第一行要能配合短视频抓住注意力，正文短、口语自然，话题精简且紧贴画面。',
  youtube: 'YouTube 视频说明。先概括视频能解决什么问题，再列具体看点；适合搜索，主题词和搜索意图关键词自然出现，不堆砌。',
  shared: '通用版本，语气中性，各平台都能直接用。',
  wechat_mp: '微信公众号长图文。读者是主动点进来看的，愿意读长文 ——'
    + '把话说透，分几个小标题，每段是完整的段落而不是短句堆叠。'
    + '不用 emoji，不写「家人们」这类社媒腔。结尾给一句明确的联系方式。',
}

export async function writeCaption(
  tenantId: string, contentId: string, accountId: string, userId?: string | null,
): Promise<CaptionResult> {
  const admin = createSupabaseAdmin()
  const { data: account } = await admin.from('social_account')
    .select('name, positioning, tone, spec_id, language')
    .eq('id', accountId).eq('tenant_id', tenantId).maybeSingle()
  if (!account) throw new Error('账号不存在')

  const [{ data: item }, { data: spec }] = await Promise.all([
    admin.from('content_item')
      .select('title, brief, fields, translations, source_language, topic_type, gen_mode, gen_plan, master_caption, master_hashtags')
      .eq('id', contentId).eq('tenant_id', tenantId).maybeSingle(),
    admin.from('platform_spec').select('platform, label, caption_limit, hashtag_limit')
      .eq('id', account.spec_id).maybeSingle(),
  ])
  if (!item) throw new Error('内容不存在')
  if (!spec) throw new Error('平台规格不存在')
  const language = contentLanguage(item, account.language)
  if (['aigc', 'video'].includes(item.gen_mode) && !supportsContentLanguage(spec.platform, language, account.language)) throw new Error('账号不支持本次成品语言')
  const { data: lang } = await admin.from('app_language').select('code, label, market')
    .eq('code', language).eq('enabled', true).maybeSingle()
  if (!lang) throw new Error('账号语言未配置，请先配置语言')
  if (item.gen_mode === 'aigc' && !String(item.master_caption ?? '').trim()) throw new Error('请先生成并确认统一文案，再改写账号正文')

  const limit = spec.platform === 'x' ? Math.min(spec.caption_limit || 140, 140) : spec.caption_limit || 1000
  // 用 ?? 不能用 ||：公众号的 hashtag_limit 是 0，
  // 用 || 会被当成「没设置」变成 10，给公众号硬塞一堆话题标签
  const tags = spec.hashtag_limit ?? 10
  const isXiaohongshu = spec.platform === 'xiaohongshu'
  const requestedTagCount = isXiaohongshu ? Math.min(tags, 6) : spec.platform === 'x' ? Math.min(tags, 2) : tags

  const context = await buildContext(tenantId, item.topic_type as string, language)

  // 品牌帖的正文规则同样要前置 —— 放末尾会被前面的通用框架压过去
  const capBrand = item.topic_type === 'brand'
    ? `这是【公司品牌宣传】帖的正文，不是选题内容帖。以下铁律优先于后面的一切通用要求，包括平台语气和账号定位：
· 这是公司自述：我们是谁、能做什么、凭什么可信。不是写给读者的攻略
· 严禁痛点钩子开头，以下写法一句都不许出现：
  「最怕的不是…而是…」「越用越糟心」「问了一圈没人管」
  「钱花了不少」「踩过的坑」「后悔没早知道」
· 不要用「你」去假设读者的处境和顾虑，不要列给读者的建议清单
· 资料里那些客人窘境的描述，是用来说明我们的处理能力的，
  转写时讲我们做什么，不要复述客人有多难
· 账号定位里写的读者顾虑（例如「最担心买错、售后没人管」）是给
  内容帖用的。品牌帖不许拿它铺垫开头 —— 定位只用来决定侧重讲哪块
  能力（面向哪类读者，就多讲与他们相关的那块），不是用来渲染读者的焦虑
· 只用文案资料里的公司事实，一个数字一个地名都不许编
· 结尾克制地留一句怎么联系，不要煽动

———

`
    : ''

  const raw = await complete({
    tenantId, userId, purpose: 'copy_caption', scope: 'copy_caption',
    maxTokens: 4000,
    system: `${capBrand}${context}

${item.topic_type === 'brand' ? '' : SOURCE_LED_COPY}

你要为【${account.name}】这个账号写这条内容的正文。
用${lang?.label ?? '简体中文'}写。${lang?.market ? `\n目标市场：${lang.market}` : ''}
平台特性：${TONE[spec.platform as string] ?? TONE.shared}
${account.positioning ? `\n这个号的定位：${account.positioning}` : ''}${account.tone ? `\n这个号的语气：${account.tone}（与通用写作风格冲突时以这条为准）` : ''}

硬性限制：
· 正文不超过 ${limit} 字（含空格换行），宁可短也不要超${
      limit >= 3000
        ? '\n· 这是长图文平台，正文写足 1200 字以上再收尾。'
          + '分 3–5 个小标题，每段讲透一件事，不要写成社媒短文'
        : ''
    }
· ${requestedTagCount === 0
      ? '这个平台没有话题标签，hashtags 一律返回空数组'
      : isXiaohongshu
        ? `${requestedTagCount >= 3 ? `hashtags 给 3–${requestedTagCount} 个` : `hashtags 最多给 ${requestedTagCount} 个`}，不带 # 号，只给完整词；不得包含空格、emoji、标点或无关英文后缀`
        : `话题标签最多 ${requestedTagCount} 个，不带 # 号，只给词`}
· 图上已经有完整信息了，正文不要逐页复述，补充图上没说的、或者说一句让人想私信的话
· 同一条内容分发到多个账号时，按平台读者调整开头、信息层次与角度，避免机械复述；不编造平台限流结论${
    item.topic_type === 'brand'
      ? '\n\n再强调一次：开头那一节的品牌铁律优先于以上通用要求。'
      : ''
  }`,
    content: [{
      type: 'text',
      // AIGC 那条线没有版面字段（fields 是空的），内容在 gen_plan 里 ——
      // 不给它就只能瞎猜，实测写出了跟主题无关的公司自述
      text: (() => {
        const head = item.brief ? `这条内容的选题方向：${String(item.brief)}\n\n` : ''
        if (item.gen_mode === 'aigc') {
          if (String(item.master_caption ?? '').trim()) {
            return `${head}这是已经人工确认过的统一母文案。保留全部事实和意思，只按当前账号的平台、语言、定位与语气改写；不得另起主题：\n${String(item.master_caption)}\n\n母文案标签：${((item.master_hashtags ?? []) as string[]).join('、')}`
          }
          const gp = (item.gen_plan ?? {}) as { poster?: unknown }
          const src = gp.poster ?? gp
          return `${head}这张图上的内容：\n${JSON.stringify(src, null, 1).slice(0, 6000)}`
        }
        return `${head}这条内容的版面数据：\n${JSON.stringify(
          fieldsFor(
            { fields: item.fields, translations: item.translations,
              source_language: item.source_language as string },
            (account.language as string) ?? 'zh-CN',
          ), null, 1,
        ).slice(0, 6000)}`
      })(),
    }],
    jsonSchema: CAPTION_SCHEMA,
    temperature: 0.7,
  })

  const r = parseJson<CaptionResult>(raw)
  assertOutputLanguage(r.caption ?? '', language)
  assertLocalizedFields(r.hashtags, language)
  const caption = clipText(r.caption ?? '', limit)
  return {
    // 模型偶尔会超，这里兜底截断，避免发布时被平台拒
    caption: spec.platform === 'x' ? caption.slice(0, limit).replace(/[\uD800-\uDBFF]$/, '') : caption,
    hashtags: normalizeHashtags(r.hashtags, requestedTagCount),
  }
}
