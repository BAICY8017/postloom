// ============================================================
// 选题建议
//
// 不是让模型凭空想 —— 那种「某某行业必看十大清单」谁都写得出来，
// 也没人看。这里喂三样它猜不到的东西：
//   ① 你们自己的定位和服务能力（copy_block）
//   ② 各个号各自面向谁（social_account.positioning）
//   ③ 图库里现在有哪些区域和季节的素材，以及最近写过什么
//
// 第三条最关键：能配上图的选题才写得出来，
// 已经写过的角度再写一遍只会掉量。
//
// 开源通用版：行业不写死。品牌名取自 tenant.name，行业、业务与受众
// 只从文案资料和账号定位里读；资料没填时用中性表述，不假设是哪一行。
// ============================================================
import { complete, parseJson } from './gateway'
import { createSupabaseAdmin } from '../supabase/server'

export interface TopicSuggestion {
  title: string
  note: string
  region?: string
  season?: string
  tags?: string[]
  priority?: number
}

const SCHEMA = {
  type: 'object',
  properties: {
    topics: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          title: { type: 'string' },
          note: { type: 'string' },
          region: { type: 'string' },
          season: { type: 'string' },
          tags: { type: 'array', items: { type: 'string' } },
          priority: { type: 'integer', minimum: 1, maximum: 5 },
        },
        required: ['title', 'note'],
      },
    },
  },
  required: ['topics'],
}

/**
 * 选题取向。
 *
 * travel   —— 常青内容：做法、经验、避坑、季节。取值沿用旧名是因为
 *             接口和选题页都在传这个字符串，改名会让旧请求落空；
 *             含义已不限于旅行
 * hotspot  —— 由「最近发生了什么」触发的话题：政策、价格、行业动态、
 *             社会现象、赛事展会、消费趋势。落点仍要回到我们能做什么
 * mix      —— 一半一半
 */
export type TopicFocus = 'travel' | 'hotspot' | 'mix'

/**
 * 时事切入口。模型不能上网，但这些是【结构性】话题 —— 变化慢、
 * 方向稳定，模型知道大盘；具体到「这周发生了什么」要靠运营在
 * news 里贴原文。两者结合才既及时又不瞎编。
 */
const HOTSPOT_ANGLES = `
· 政策与规则：与本行业相关的法规、标准、资质、平台规则的调整
· 价格与成本：原材料、汇率、运费、税费变化对客户预算的实际影响
· 供给与渠道：新品与新服务、供应与交付周期、购买或预约方式的变化
· 社会现象：与本行业受众相关的生活方式、消费观念和公共讨论
· 行业往来：展会、赛事、演出、影视与流行文化带来的关注点
· 消费方式变迁：从跟风到按需、从标准品到定制、不同年龄层与家庭结构、
  一个人与多人、线上与线下
· 季节性事件：换季、节假日、纪念日、年度促销节点与行业旺淡季`

export async function suggestTopics(
  tenantId: string,
  opts: {
    count?: number; hint?: string; userId?: string | null
    focus?: TopicFocus
    /** 运营粘贴的近期新闻/话题原文。模型不上网，及时性全靠这里 */
    news?: string
  } = {},
): Promise<TopicSuggestion[]> {
  const admin = createSupabaseAdmin()
  const n = Math.min(Math.max(opts.count ?? 8, 1), 20)

  const [{ data: blocks }, { data: accounts }, { data: mats }, { data: used }] = await Promise.all([
    admin.from('copy_block').select('label, content')
      .eq('tenant_id', tenantId).eq('enabled', true).order('sort_order'),
    admin.from('social_account').select('name, positioning')
      .eq('tenant_id', tenantId).eq('enabled', true),
    admin.from('asset_material').select('region, season')
      .eq('tenant_id', tenantId).eq('usable', true).limit(500),
    // 已写过和已在池子里的，都要避开
    admin.from('topic').select('title').eq('tenant_id', tenantId).limit(200),
  ])
  // 品牌名只用来开场定位；查不到就用中性说法，不能因此挡住出题
  const { data: tenant } = await admin.from('tenant').select('name').eq('id', tenantId).maybeSingle()
  const brandName = String(tenant?.name ?? '').trim()

  // 图库覆盖度：能配上图的选题才写得出来
  const cover = new Map<string, number>()
  for (const m of mats ?? []) {
    const k = `${m.region ?? '未标区域'} · ${m.season ?? '未标季节'}`
    cover.set(k, (cover.get(k) ?? 0) + 1)
  }
  const coverage = [...cover.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => `${k}：${v} 张`).join('\n')

  const ctx = (blocks ?? [])
    .filter((b) => String(b.content ?? '').trim())
    .map((b) => `【${b.label}】\n${b.content}`).join('\n\n')

  const accLines = (accounts ?? [])
    .map((a) => `· ${a.name}${a.positioning ? `：${a.positioning}` : '（未填定位）'}`).join('\n')

  const usedLines = (used ?? []).map((t) => t.title).join('\n') || '（还没有）'

  const focus: TopicFocus = opts.focus ?? 'travel'
  const news = opts.news?.trim().slice(0, 3000)
  const hotspotBlock = focus === 'travel' ? '' : `

【这一批要贴着时事来，不是常青内容】
${focus === 'hotspot'
  ? `全部 ${n} 个都必须由「最近发生了什么」触发。`
  : `其中一半由「最近发生了什么」触发，另一半是常青内容。`}

可以切入的角度（只选与本品牌行业确实相关的，不相关的跳过）：
${HOTSPOT_ANGLES}

铁律：
· 每个时事选题都要落回「所以我们能帮客人做什么」，不是新闻搬运，
  也不做政治评论、不站队、不预测政策走向
· 不确定的政策细节、数字、日期一律不写死，用「以官方公告为准」这类留白，
  宁可少说也不能编
· 避开敏感政治议题与国别情绪，只谈对我们的客户和读者的实际影响${
  news ? `

【运营刚贴进来的近期消息 —— 这是最新的事实来源，优先围绕它出题】
${news}` : `

注意：这次运营没有提供近期消息，你也没有联网能力。
所以只从上面那些【变化慢、方向稳定】的结构性角度出题，
不要假装知道这周发生了什么，不要编造具体新闻、日期和数字。`}`

  const raw = await complete({
    tenantId, userId: opts.userId, purpose: 'topic_suggest', scope: 'topic_suggest',
    maxTokens: 6000, temperature: 0.9,
    system: `你在为${brandName ? `品牌【${brandName}】` : '一个品牌'}想社媒选题。行业、业务范围与受众以下面的公司资料和账号定位为准，不要自行假设行业。

${ctx || '（还没有填公司资料：只围绕运营给的方向和账号定位出题，不编造公司业务）'}

我们运营的账号：
${accLines || '（还没有配置账号）'}

图库里现有素材的区域与季节分布（选题必须能配上图，没图的方向不要提）：
${coverage || '（图库还是空的）'}

已经想过或写过的选题，不要重复，角度也不要太接近：
${usedLines}

要求：
· 给 ${n} 个具体的选题，每个都要能撑起一整篇多页图文
· 标题写成运营看得懂的一句话，不是最终文案标题
· note 里说清楚：这条为什么值得写、面向哪个号、大概讲哪几点
· region / season 只在确实指向某个地区、某个季节时才填，否则留空
· priority：1–5，5 是现在最该写的（考虑季节临近程度和素材充足度）
· 不要写「必看十大清单」这类谁都能写、也没人看的
· 优先那些只有真正在这个行业一线做事的人才知道的角度${hotspotBlock}`,
    content: [{
      type: 'text',
      text: opts.hint?.trim()
        ? `这次特别想围绕这个方向：${opts.hint.trim()}`
        : '按现在的季节和素材情况给建议。',
    }],
    jsonSchema: SCHEMA,
  })

  const r = parseJson<{ topics: TopicSuggestion[] }>(raw)
  return (r.topics ?? []).slice(0, n)
}
