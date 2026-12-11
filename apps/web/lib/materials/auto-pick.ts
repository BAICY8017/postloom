// ============================================================
// 自动选图
//
// 打标不是为了好看的标签页，是为了这一步。
//
// 关键在于「每一页要的图不一样」：
//  · 封面要在图上压大标题 —— 必须有留白方位、必须 text_safe，
//    竖版压在下半部所以要 clear_zones 含「下」
//  · 图文页的图是独立区块，不压字 —— 只要够清晰、构图对得上，
//    反而应该挑画面丰富的
// 一律按「随便挑张高分图」来选，标签就白打了。
//
// 选中会记 picked_count；人把它换掉时记 rejected_count，
// 两个数回灌评分函数，越用越准。
// ============================================================
import { createSupabaseAdmin } from '../supabase/server'
import { complete, parseJson } from '../ai/gateway'
import { PHOTO_PAGES, type PageDef, type LayoutMode } from '../render/pages'
import { distinctRegions, matchRegion } from './region'

export interface Candidate {
  id: string
  title: string
  score: number
  ai_orientation: string | null
  ai_clear_zones: string[] | null
  ai_quality: number | null
  used_count: number
  picked_count: number
  rejected_count: number
}

interface SlotNeed {
  /** 这一页要在图上压字吗 */
  needText: boolean
  /** 压在哪个方位 —— 决定要哪块留白 */
  zone: string | null
  orientation: string | null
  /** 目标画布比例。能不能裁成这个比例，比原图是横是竖重要得多 */
  ratio: string | null
  /** 封面槽位。封面是门面，观感门槛比内页高一档 */
  isCover: boolean
}

/** 版面上每个吃图的位置各自要什么 */
function slotNeeds(defs: PageDef[], mode: LayoutMode, ratio: string | null): SlotNeed[] {
  const orientation =
    mode === 'horizontal' ? '横版' : mode === 'square' ? null : '竖版'

  return defs
    .filter((d) => PHOTO_PAGES.has(d.type))
    .map((d) => {
      if (d.type === 'cover') {
        return {
          needText: true,
          // 竖版封面文字压在下半部，横版压在左侧
          zone: mode === 'horizontal' ? '左' : '下',
          orientation, ratio, isCover: true,
        }
      }
      // 图文页的图独占一个区块，不压字
      return { needText: false, zone: null, orientation, ratio, isCover: false }
    })
}

/**
 * 本工作区图库里已经出现过的地区（去重，常用的在前）。
 *
 * 没有 distinct 接口，只能把 region 列翻出来自己去重；分页取是因为
 * 网关单次最多回一千行，只取第一页会漏掉后传的地区。上限两万行够用，
 * 再多也只是少几个冷门地区，不影响主流程。
 */
export async function listRegions(tenantId: string): Promise<string[]> {
  const admin = createSupabaseAdmin()
  const values: unknown[] = []
  for (let offset = 0; offset < 20_000; offset += 1000) {
    const { data, error } = await admin.from('asset_material')
      .select('region')
      .eq('tenant_id', tenantId)
      .not('region', 'is', null)
      .order('created_at', { ascending: false })
      .range(offset, offset + 999)
    if (error || !data?.length) break
    values.push(...data.map((r) => r.region))
    if (data.length < 1000) break
  }
  return distinctRegions(values)
}

/**
 * 从内容字段里猜区域和季节，猜不出就不加这两个条件。
 *
 * 地区只在「图库里已有的地区」中找：选图最终是拿这个值和素材的 region 做相等比较，
 * 猜出一个图库里不存在的写法等于白猜，还会白白触发「没有该地区素材」的提示。
 */
export function inferContext(fields: Record<string, unknown>, knownRegions: string[] = []) {
  const text = JSON.stringify(fields)
  const region = matchRegion(text, knownRegions)
  // 只认明说的季节字样。原先还按「温泉、海」这类词猜季节，换了行业就会误判（「海报」「上海」都含「海」）。
  // 后缀：季 天 游 装 款；前缀：初 早 仲 晚 暮 深 盛。后缀不收「节」「日」：「春节」其实在冬季，「春日部」是地名，收了反而选错季节的图。
  // 写成转义是为了不被界面文案抽取当成待翻译文字。
  const SUFFIX = '\\u5b63\\u5929\\u6e38\\u88c5\\u6b3e', PREFIX = '\\u521d\\u65e9\\u4ef2\\u665a\\u66ae\\u6df1\\u76db'
  const season = ['春', '夏', '秋', '冬'].find((k) => new RegExp(k + '[' + SUFFIX + ']|[' + PREFIX + ']' + k).test(text)) ?? null
  return { region, season }
}

/**
 * 给一条内容自动挑图。
 * 返回按页序排好的素材 id —— 渲染器就是按这个顺序依次取用的。
 */
export interface PickReport {
  ids: string[]
  picks: (Candidate & { need: SlotNeed })[]
  /** 推断出的选题语境 */
  region: string | null
  season: string | null
  /** 为了凑够图放宽了哪些条件 —— 必须让人看见，不能闷着换 */
  compromises: string[]
}

export async function autoPick(
  tenantId: string, contentId: string,
  opts: { record?: boolean; exclude?: string[] } = {},
): Promise<PickReport> {
  const admin = createSupabaseAdmin()

  const { data: item } = await admin
    .from('content_item')
    .select('fields, template_id, max_pages, spec_ids')
    .eq('id', contentId).eq('tenant_id', tenantId).maybeSingle()
  if (!item) throw new Error('内容不存在')

  const [{ data: tpl }, { data: specs }] = await Promise.all([
    // 版式只认公共的或本工作区自建的：内容上的 template_id 万一指向别的工作区，也不能把对方的版式读出来。
    admin.from('layout_template').select('spec').eq('id', item.template_id)
      .or(`tenant_id.is.null,tenant_id.eq.${tenantId}`).maybeSingle(),
    admin.from('platform_spec').select('id, layout_mode, max_images, aspect_ratio').eq('enabled', true).order('sort_order'),
  ])

  // 以「需要图最多的那个规格」为准备图，其他规格按序取前几张
  const chosen = ((item.spec_ids ?? []) as string[]).length
    ? (specs ?? []).filter((s) => (item.spec_ids as string[]).includes(s.id as string))
    : (specs ?? [])

  const pages = (tpl?.spec as { pages?: Record<string, PageDef[]> })?.pages ?? {}
  let needs: SlotNeed[] = []
  for (const s of chosen) {
    const mode = s.layout_mode as LayoutMode
    let defs = pages[mode] ?? []
    if (item.max_pages) defs = defs.slice(0, item.max_pages as number)
    if (s.max_images) defs = defs.slice(0, s.max_images as number)
    const n = slotNeeds(defs, mode, (s.aspect_ratio as string) ?? null)
    if (n.length > needs.length) needs = n
  }
  if (!needs.length) return { ids: [], picks: [], region: null, season: null, compromises: [] }

  const { region, season } = inferContext(
    (item.fields ?? {}) as Record<string, unknown>, await listRegions(tenantId),
  )

  // 逐槽挑选，已选的排除掉，避免同一条内容里重复出现同一张。
  //
  // 三级放宽：先卡死区域+季节，不够再只卡区域，还不够才放开。
  // 地点错了比图一般更糟 —— 讲甲地的内容配一张乙地的图，
  // 砸的是「我们真的在当地」这个前提。
  // 「换一批」时把上一批排除掉，才可能换出不同的结果
  const used: string[] = [...(opts.exclude ?? [])]
  const banned = new Set(opts.exclude ?? [])
  const picks: (Candidate & { need: SlotNeed })[] = []
  const relaxed = { season: false, region: false }
  // 四级放宽。比例排在最后才放 —— 裁不了目标比例的图硬用上去，
  // 主体会被切掉，比季节不对更明显
  // 观感门槛：封面 4 分起，内页 3 分起 —— 封面是门面，内页可以宽一档。
  // 前几级先放宽地区季节比例，观感留到最后才让步，兜底也只到 2 分：
  // 1 分是「灰暗浑浊、没有主体」那一档，宁可这个槽位空着
  const relaxFor = (isCover: boolean) => {
    const base = isCover ? 4 : 3
    return [
      { p_require_region: true,  p_require_season: true,  p_require_ratio: true,  p_min_appeal: base },
      { p_require_region: true,  p_require_season: false, p_require_ratio: true,  p_min_appeal: base },
      { p_require_region: false, p_require_season: false, p_require_ratio: true,  p_min_appeal: base },
      { p_require_region: false, p_require_season: false, p_require_ratio: false, p_min_appeal: base },
      { p_require_region: false, p_require_season: false, p_require_ratio: false, p_min_appeal: base - 1 },
      { p_require_region: false, p_require_season: false, p_require_ratio: false, p_min_appeal: 2 },
    ]
  }

  // 每个槽位取一批满足硬约束的候选（不只取分数第一名）——
  // 分数只知道「图好不好用」，不知道「图和主题搭不搭」。
  // 讲商业定位的贴配出花卉特写和企鹅，就是只看分数的结果。
  // 语义相关性交给下面的模型从候选里挑。
  const slotCands: Candidate[][] = []
  for (const need of needs) {
    let cands: Candidate[] = []
    for (const strict of relaxFor(need.isCover)) {
      const { data, error } = await admin.rpc('pick_materials', {
        p_tenant: tenantId,
        p_orientation: need.orientation,
        p_need_zone: need.zone,
        p_need_text: need.needText,
        p_region: region,
        p_season: season,
        p_exclude: banned.size ? [...banned] : [],
        p_limit: 8,
        p_need_ratio: need.ratio,
        ...strict,
      })
      if (error) throw new Error(`选材失败：${error.message}`)
      cands = (data ?? []) as Candidate[]
      if (cands.length) {
        if (!strict.p_require_season && season) relaxed.season = true
        if (!strict.p_require_region && region) relaxed.region = true
        break
      }
    }
    slotCands.push(cands)
  }

  // 模型按主题从候选里挑；失败就退回分数第一名，不阻塞主流程
  const topicPick = await chooseByTopic(
    tenantId, contentId,
    (item.fields ?? {}) as Record<string, unknown>,
    needs, slotCands,
  )

  for (let i = 0; i < needs.length; i++) {
    const cands = slotCands[i]
    if (!cands.length) break
    const want = topicPick.get(i)
    const top =
      (want && !used.includes(want) ? cands.find((c) => c.id === want) : undefined)
      ?? cands.find((c) => !used.includes(c.id))
    if (!top) break
    used.push(top.id)
    picks.push({ ...top, need: needs[i] })
  }

  const chosenIds = used.filter((id) => !banned.has(id))

  // 妥协要说出来。图库里没有「某地 + 冬」时悄悄换成同地的夏景，
  // 人不看图就发出去了 —— 这种沉默的降级比报错更危险
  const compromises: string[] = []
  if (relaxed.season && season) {
    compromises.push(`图库里没有「${region ?? ''}${season}」的素材，用了同地区其他季节的图`)
  }
  if (relaxed.region && region) {
    compromises.push(`图库里没有「${region}」的素材，用了其他地区的图`)
  }
  if (chosenIds.length < needs.length) {
    compromises.push(`只凑够 ${chosenIds.length} 张（需要 ${needs.length} 张），不足的会循环复用`)
  }

  if (opts.record !== false && chosenIds.length) {
    // 计数用 rpc 走原子自增，避免读改写丢更新
    // 计数失败不该阻断主流程，包一层 Promise 才能 catch（rpc 返回的是 thenable 不是 Promise）
    await Promise.resolve(admin.rpc('bump_picked', { p_ids: chosenIds })).catch(() => {})
    await admin.from('content_item')
      .update({
        material_ids: chosenIds, auto_picked_ids: chosenIds,
        updated_at: new Date().toISOString(),
      })
      .eq('id', contentId).eq('tenant_id', tenantId)
  }

  return { ids: chosenIds, picks, region, season, compromises }
}

/**
 * 让模型按主题从候选里挑。
 *
 * 打标已经把每张图的场景和关键词提出来了，这一步不用看图 ——
 * 纯文字比对，用最便宜的文案模型就够，一次约一千 token。
 * 任何失败都静默退回分数排序：选图不该因为模型抖动而挂掉。
 */
async function chooseByTopic(
  tenantId: string,
  contentId: string,
  fields: Record<string, unknown>,
  needs: SlotNeed[],
  slotCands: Candidate[][],
): Promise<Map<number, string>> {
  const out = new Map<number, string>()
  const summary = JSON.stringify(fields).slice(0, 1400)
  if (summary.length < 30) return out          // 文案还没写，没有主题可匹配

  const ids = [...new Set(slotCands.flat().map((c) => c.id))]
  if (!ids.length) return out
  const admin = createSupabaseAdmin()
  const { data: metas } = await admin.from('asset_material')
    .select('id, title, ai_scene, ai_keywords, subject, ai_landmark')
    .in('id', ids).eq('tenant_id',tenantId)
  const meta = new Map((metas ?? []).map((m) => [m.id as string, m]))

  const slotLines = needs.map((n, i) => {
    const cands = slotCands[i].map((c) => {
      const m = meta.get(c.id)
      const kw = [
        m?.ai_scene, m?.ai_landmark,
        ...(((m?.subject ?? []) as string[])),
        ...(((m?.ai_keywords ?? []) as string[]).slice(0, 5)),
      ].filter(Boolean).join('/')
      return `    ${c.id} ｜ ${m?.title ?? c.title} ｜ ${kw}`
    }).join('\n')
    const role = n.needText ? '封面（要在图上压大标题，画面要简洁大气）' : '内页配图'
    return `  槽位${i}（${role}）候选：\n${cands}`
  }).join('\n')

  try {
    const raw = await complete({
      tenantId, purpose: 'copy_caption', scope: 'material_match',
      maxTokens: 800, temperature: 0.1,
      system: `你在为一篇社媒图文挑配图。规则：
· 主题相关性最优先 —— 与主题无关的动物特写、花卉特写、微距一律不选，
  除非主题本身就是它们。讲商业和服务的贴，选有场景感的城市、庭园、
  街景、建筑，不选小猫小花
· 全篇风格要统一，别让一张画风突兀的混进去
· 每张图只能用一次
只输出 JSON。`,
      content: [{
        type: 'text',
        text: `这篇内容的文案（判断主题用）：\n${summary}\n\n${slotLines}`,
      }],
      jsonSchema: {
        type: 'object',
        properties: {
          selections: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                slot: { type: 'integer' },
                material_id: { type: 'string' },
              },
              required: ['slot', 'material_id'],
            },
          },
        },
        required: ['selections'],
      },
    })
    const r = parseJson<{ selections: { slot: number; material_id: string }[] }>(raw)
    const valid = new Set(ids)
    for (const sel of r.selections ?? []) {
      if (valid.has(sel.material_id)) out.set(sel.slot, sel.material_id)
    }
  } catch {
    // 静默退回分数排序
  }
  return out
}

/**
 * 人工改动选图后结算反馈。
 * 自动选中却被拿掉的，记一次否决 —— 这是训练评分最有价值的信号。
 */
export async function settleFeedback(
  tenantId: string, contentId: string, newIds: string[],
): Promise<number> {
  const admin = createSupabaseAdmin()
  const { data: item } = await admin
    .from('content_item').select('auto_picked_ids')
    .eq('id', contentId).eq('tenant_id', tenantId).maybeSingle()
  const auto = ((item?.auto_picked_ids ?? []) as string[])
  if (!auto.length) return 0

  const kept = new Set(newIds)
  const dropped = auto.filter((id) => !kept.has(id))
  if (dropped.length) {
    // 计数失败不该阻断主流程，包一层 Promise 才能 catch（rpc 返回的是 thenable 不是 Promise）
    await Promise.resolve(admin.rpc('bump_rejected', { p_ids: dropped })).catch(() => {})
  }
  // 已结算的从 auto 列表里去掉，避免下次保存重复计数
  await admin.from('content_item')
    .update({ auto_picked_ids: auto.filter((id) => kept.has(id)) })
    .eq('id', contentId).eq('tenant_id', tenantId)
  return dropped.length
}
