// ============================================================
// 按文案推荐图库背景
//
// 版式流程那套选图逻辑（地区/季节硬筛 → 观感门槛 → 模型按主题挑）
// 这些照片会直接进入最终排版，不是外部作品灵感，也不会被偷偷当成
// img2img 输入。外部灵感走 content/[id]/inspiration 独立通道。
// ============================================================
import { createSupabaseAdmin } from '../supabase/server'
import { complete, parseJson } from '../ai/gateway'
import { loadR2Config, presignMany } from '../r2'
import { inferContext, listRegions } from './auto-pick'
import { distinctRegions } from './region'
import {REAL_PHOTO_SOURCES,eligibleRealPhoto,sourcePriority,type PhotoEvidence} from './real-photo'

export interface SuggestedRef {
  id: string
  title: string
  url: string | null
  why?: string
}

interface Cand { id: string; title: string; storage_key: string; score: number }

export interface PageBackgroundRequest {
  pageNo: number
  brief: string
  ratio?: string
}

/**
 * 最近别的内容已经用过的背景。
 *
 * 这是「七条内容里好几张图重复」的根因：
 *  ① 这里原先传 p_reuse_days: 0，而 pick_materials 里的冷却判断是
 *    `last_used_at > now() - interval '0 day'` —— 永远为假，
 *    等于把 -40 分的复用惩罚整条关掉；
 *  ② 图库背景走的是 content_page，从来没人调 bump_used，
 *    last_used_at 一直是 null，就算惩罚开着也无从生效。
 * 两条叠起来，评分完全确定，每条内容都挑到同一张分数最高的富士山。
 *
 * ② 已在出图侧补上（story-sweeper 落 bump_used）；这里再加一层硬排除，
 * 让存量数据也立刻生效，不用等 last_used_at 攒起来。
 */
const REUSE_DAYS = 30

async function recentlyUsed(tenantId: string): Promise<string[]> {
  const since = new Date(Date.now() - REUSE_DAYS * 86_400_000).toISOString()
  const { data } = await createSupabaseAdmin().from('content_page')
    .select('background_material_id')
    .eq('tenant_id', tenantId).gte('created_at', since)
    .not('background_material_id', 'is', null)
    .limit(500)
  return [...new Set((data ?? [])
    .map((r) => r.background_material_id as string).filter(Boolean))]
}

async function candidatesForBrief(
  tenantId: string, brief: string, exclude: string[], limit = 14, minCount = 1,
) {
  const admin = createSupabaseAdmin()
  const { region, season } = inferContext({ brief }, await listRegions(tenantId))
  // 阶梯：先卡地区+季节，再放季节，再放地区；最后一级才把
  // 「最近用过」放进来 —— 图库不够大时宁可重复，也不能一张都挑不出
  const ladder = [
    { p_require_region: true, p_require_season: true },
    { p_require_region: true, p_require_season: false },
    { p_require_region: false, p_require_season: false },
  ]
  let best: Cand[] = []
  for (const strict of ladder) {
    const { data, error } = await admin.rpc('pick_materials', {
      p_tenant: tenantId, p_region: region, p_season: season,
      p_exclude: exclude, p_limit: limit, p_min_appeal: 4,
      p_reuse_days: REUSE_DAYS, ...strict,
    })
    if (error) throw new Error(`选参考图失败：${error.message}`)
    const rows = (data ?? []) as Cand[]
    if (rows.length > best.length) best = rows
    if (rows.length >= minCount) return rows
  }
  return best
}

/** 新稿默认实拍池：来源、授权与构图先过筛，语义不匹配时允许整页不用图库。 */
async function realPhotoPool(tenantId:string){
  const rows:PhotoEvidence[]=[]
  for(let offset=0;;offset+=500){
    const part=await createSupabaseAdmin().from('asset_material').select('id,title,storage_key,source,usable,ai_status,ai_is_travel_asset,license_expire_at,portrait_consent,ai_has_face,width,height,ai_fit_ratios,gen_meta,region,season,subject,ai_keywords,ai_scene,ai_landmark,ai_appeal').eq('tenant_id',tenantId).eq('kind','image').eq('usable',true).eq('ai_status','done').in('source',REAL_PHOTO_SOURCES).order('created_at',{ascending:false}).range(offset,offset+499)
    if(part.error)throw new Error('读取实拍图库失败')
    rows.push(...(part.data||[]) as PhotoEvidence[])
    if((part.data||[]).length<500)break
  }
  return rows.filter(m=>eligibleRealPhoto(m)).sort((a,b)=>sourcePriority(a.source)-sourcePriority(b.source)||Number(b.ai_appeal||3)-Number(a.ai_appeal||3))
}
/**
 * 一次为整套页面挑背景。旧实现每页串行问一次模型，五页就多等五轮，
 * 而且模型看不到整套选择，很难主动避免题材重复。候选检索并行完成，
 * 最后只用一次模型调用做全局匹配和去重。
 */
export async function suggestPageBackgrounds(
  tenantId: string,
  pages: PageBackgroundRequest[],
  opts: { exclude?: string[]; userId?: string | null } = {},
): Promise<SuggestedRef[]> {
  if (!pages.length) return []
  const callerExcluded=opts.exclude??[]
  const [used30,pool]=await Promise.all([recentlyUsed(tenantId),realPhotoPool(tenantId)])

  // 这里只会从实拍池里挑，所以地区也只认池子里出现过的：认出池外的地区只会把候选筛成空
  const poolRegions=distinctRegions(pool.map(m=>m.region))
  const candidateSets=pages.map(page=>{
    const {region,season}=inferContext({brief:page.brief},poolRegions)
    const relevance=(m:PhotoEvidence)=>{const text=page.brief.toLowerCase();return [m.ai_landmark,m.ai_scene,...((m.ai_keywords||[]) as string[])].filter(v=>typeof v==='string'&&v.length>1&&text.includes(v.toLowerCase())).length}
    return pool.filter(m=>!callerExcluded.includes(m.id)&&eligibleRealPhoto(m,page.ratio)&&(!region||m.region===region)&&(!season||!m.season||m.season===season||m.season==='全季'))
      .sort((a,b)=>relevance(b)-relevance(a)||Number(used30.includes(a.id))-Number(used30.includes(b.id))||sourcePriority(a.source)-sourcePriority(b.source)).slice(0,24)
  })
  if(!candidateSets.some(rows=>rows.length))return pages.map(()=>({id:'',title:'没有匹配的已授权实拍，改用AI生成',url:null}))
  const options=pages.map((page,index)=>({page_no:page.pageNo,need:page.brief.slice(0,600),candidates:candidateSets[index].map(m=>({id:m.id,title:m.title,source:m.source,
    visual:[m.ai_scene,m.ai_landmark,...((m.subject??[]) as string[]),...((m.ai_keywords??[]) as string[])].filter(Boolean).join(' / ')}))}))
  let selected = new Map<number, { id: string; why?: string }>()
  try {
    const raw = await complete({
      tenantId, userId: opts.userId, purpose: 'copy_caption', scope: 'suggest_story_backgrounds',
      maxTokens: 1000, temperature: 0.1,
      system: `为一套品牌海报的每一页匹配可以直接发布的真实照片；没有合适的可以不选。
硬规则：同等匹配时优先source=own的公司自有实拍，其次其他已授权照片；主题、地点、季节和活动必须吻合，不能因为外观相似就把一个地点、门店或产品当成另一个，不能把同类的普通场景当成指定的那一个。某页没有准确匹配的候选，返回id空字符串，交给AI补足；严禁硬凑。主题和地点准确优先于装饰性；照片必须真实、清晰、适合叠加标题；整套不得重复使用同一张图，且相邻页的主体、景别和色调要有明显变化。非夜间主题不选压黑夜景、雨夜街头或疲惫低头人物。封面优先能一眼看出本篇主题的主体或开阔场景。只能从每页自己的 candidates 里选，恰好返回每个 page_no。`,
      content: [{ type: 'text', text: JSON.stringify({ pages: options }) }],
      jsonSchema: {
        type: 'object',
        properties: {
          pages: {
            type: 'array', items: {
              type: 'object',
              properties: { page_no: { type: 'integer' }, id: { type: 'string' }, why: { type: 'string' } },
              required: ['page_no', 'id', 'why'], additionalProperties: false,
            },
          },
        },
        required: ['pages'], additionalProperties: false,
      },
    })
    const parsed = parseJson<{ pages: { page_no: number; id: string; why?: string }[] }>(raw)
    selected = new Map((parsed.pages ?? []).map((row) => [row.page_no, row]))
  } catch {
    // 策划不能因推荐模型短暂不可用而失败，改用AI补图，不拿不匹配照片兜底。
  }

  const used = new Set(callerExcluded)
  return pages.map((page, index) => {
    const candidates = candidateSets[index]
    const chosen = selected.get(page.pageNo)
    let row = chosen && candidates.find((x) => x.id === chosen.id && !used.has(x.id))
    // 推荐失败或明确返回空值时，不以分数第一名冒充语义匹配。
    if (!row) return { id: '', title: '没有准确匹配的实拍，改用AI生成', url: null }
    used.add(row.id)
    return { id: row.id, title: row.title, url: null, why: row.id === chosen?.id ? chosen.why : undefined }
  })
}

export async function suggestRefs(
  tenantId: string, brief: string,
  opts: { n?: number; exclude?: string[]; userId?: string | null } = {},
): Promise<SuggestedRef[]> {
  const n = Math.min(Math.max(opts.n ?? 3, 1), 3)
  const exclude = opts.exclude ?? []
  const admin = createSupabaseAdmin()
  const cands = await candidatesForBrief(tenantId, brief, exclude, 14, n)
  if (!cands.length) return []

  // 候选带上打标信息，让模型按主题挑，而不是只看分数
  const { data: metas } = await admin.from('asset_material')
    .select('id, title, ai_scene, ai_landmark, subject, ai_keywords, ai_mood')
    .eq('tenant_id', tenantId).in('id', cands.map((c) => c.id))
  const meta = new Map((metas ?? []).map((m) => [m.id as string, m]))
  const lines = cands.map((c) => {
    const m = meta.get(c.id)
    const kw = [m?.ai_scene, m?.ai_landmark,
      ...((m?.subject ?? []) as string[]).slice(0, 3),
      ...((m?.ai_mood ?? []) as string[]).slice(0, 2)].filter(Boolean).join(' / ')
    return `${c.id} ｜ ${m?.title ?? c.title} ｜ ${kw}`
  })

  let picked: string[] = []
  try {
    const raw = await complete({
      tenantId, userId: opts.userId, purpose: 'copy_caption', scope: 'suggest_refs',
      maxTokens: 400, temperature: 0.1,
      system: `从候选里挑 ${n} 张最适合直接做这条内容「发布背景」的实拍照片。
它会直接进入最终排版，不是生图参考，所以优先：主题和地点准确 > 照片本身好看可信 > 有可读文字区 > 多张之间不重复。
品牌宣传优先通透自然光、干净明亮的场景和从容的状态；非夜间主题不选压黑夜景、雨夜街头或孤立疲惫的低头人物。优先上方有天空或干净远景、主体在中下方的照片。
第一张最重要，按重要程度排序。只输出 JSON：{"ids":["..."],"why":"不超过 20 字"}`,
      content: [{ type: 'text', text: `文案：${brief.slice(0, 600)}\n\n候选：\n${lines.join('\n')}` }],
      jsonSchema: {
        type: 'object',
        properties: { ids: { type: 'array', items: { type: 'string' } }, why: { type: 'string' } },
        required: ['ids', 'why'], additionalProperties: false,
      },
    })
    const r = parseJson<{ ids: string[]; why?: string }>(raw)
    const valid = new Set(cands.map((c) => c.id))
    picked = (r.ids ?? []).filter((x) => valid.has(x)).slice(0, n)
    if (picked.length) {
      const first = picked.map((id) => cands.find((c) => c.id === id)!)
      return withUrls(tenantId, first, r.why)
    }
  } catch {
    // 模型不可用就按分数取，别让推荐功能整个失效
  }
  return withUrls(tenantId, cands.slice(0, n))
}

async function withUrls(tenantId: string, rows: Cand[], why?: string): Promise<SuggestedRef[]> {
  const cfg = await loadR2Config(tenantId)
  const urls = await presignMany(cfg, rows.map((r) => r.storage_key))
  return rows.map((r) => ({ id: r.id, title: r.title, url: urls[r.storage_key] ?? null, why }))
}
